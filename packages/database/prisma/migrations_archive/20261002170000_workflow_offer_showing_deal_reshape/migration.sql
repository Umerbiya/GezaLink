-- Workflow rewrite, Phase 1.5: Offer / showing / agreement / deal reshape (additive)
-- (docs/new/implementation_plan/stage-1.md §Phase 1.5).
--
-- Adds the target-model columns and constraints to SIX existing tables, every new
-- column NULLABLE, so today's code paths keep working unchanged until Stage 2
-- rewrites them. Tightening to NOT NULL, and dropping the legacy columns, is
-- Stage 5.3.
--
--   offers                    + customer_id, requirement_id, status_v2, close_reason
--   showing_requests          + customer_id, requirement_id, requested_by_id,
--                               status_v2, outcome_v2, cancel_reason, executed_by_id
--   agreements                + offer_id            (D10: keyed by the offer ONLY)
--   agreement_codes           + bound_at, bound_by_id, ck_code_bound   (D10 binding step)
--   listing_transactions      + fk_deal_offer_listing (the deal's offer is ON its listing)
--   property_requirements     + fk_req_fulfilled_deal (deferred from Phase 1.3)
--   lister_verification_tasks + requirement_id
--
-- Nothing here writes data. status_v2 / outcome_v2 / *_reason are backfilled by
-- Phase 1.8 (mapping tables in stage-1.md §1.5) and maintained by the Stage 2 RPCs;
-- their transition guards are Phase 1.6.
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02,
-- server 17.6):
--   - none of the added column names exists on its table;
--   - none of the constraint/index names below exists;
--   - customers, property_requirements (uq_requirement_id_customer), profiles,
--     offers, listing_transactions have uuid `id` primary keys;
--   - "OfferStatusV2", "OfferCloseReason", "ShowingStatusV2", "ShowingOutcomeV2",
--     "ShowingCancelReason" come from 20261002130000_workflow_enums, as do the
--     AgreementCodeStatus labels 'bound_to_agreement' (committed there, so usable
--     in a CHECK here) and 'consumed_on_deal' (pre-existing).
--
-- Checked against production DATA (read-only, 2026-10-02), so every constraint
-- validates on apply:
--   - listing_transactions: 1 row, offer_id NULL  -> fk_deal_offer_listing skips it;
--   - agreement_codes: 0 rows                     -> ck_code_bound holds;
--   - offers (3), showing_requests (3), agreements (0), lister_verification_tasks (1):
--     the new columns start NULL, so every new FK/CHECK/partial index holds.
--
-- Old code paths stay unconstrained (stage-1.md §1.5 acceptance):
--   - ck_code_bound: both live consume paths (SQL close_broker_deal and
--     packages/api agreements.ts) set status='consumed_on_deal' and agreement_id in
--     the same UPDATE; voidCode never sets agreement_id and refuses consumed codes;
--     allocation never touches agreement_id. Nothing writes 'bound_to_agreement'
--     until Phase 1.7's _bind_agreement_code. NOTE for Stage 2: voiding a BOUND
--     code must clear agreement_id in the same UPDATE, or ck_code_bound rejects it.
--   - fk_deal_offer_listing: SQL close_broker_deal takes offer_id from an accepted
--     offer `WHERE listing_id = <the deal's listing>`. Portal closeListingDeal
--     either does the same, or takes the lead-linked offer — and it first rejects
--     a lead whose listing_id differs from the deal's, while every writer of
--     offers.lead_id (the SQL offer→lead bridge, Path-A creation) links only a lead
--     on the offer's own listing. So the deal's offer is always on its listing.
--   - Everything else is a new nullable column no current writer sets.
--
-- Deviation from stage-1.md, deliberate (the same hole Phase 1.4 closed on
-- inquiries): offers.customer_id and showing_requests.customer_id are NULLABLE
-- during expand. With the default MATCH SIMPLE, a composite FK is not checked when
-- any of its columns is NULL, so (requirement_id = X, customer_id = NULL) would
-- skip fk_offer_requirement / fk_showing_requirement and could reference another
-- customer's requirement, or a nonexistent one. ck_offer_requirement_has_customer
-- and ck_showing_requirement_has_customer close it. Without them this phase's
-- acceptance criterion ("an offer whose requirement_id belongs to another customer
-- is rejected") only holds when the writer happens to set customer_id.
--
-- ON UPDATE actions. FKs to existing parents are ON UPDATE CASCADE like the rest
-- of the live schema and Phases 1.2–1.4, with one exception: fk_deal_offer_listing
-- is ON UPDATE NO ACTION. A cascade there would silently rewrite a closed deal's
-- listing_id if an offer's listing_id ever changed; trg_lock_txn_financials guards
-- closing_price and commission_rule_id, not listing_id. Rejecting is correct.
-- (offers.listing_id is already NO ACTION towards listings.)
--
-- Exposure. offers is the only one of these tables with a client-role policy
-- (offers_participant_select, SELECT to authenticated). Table-level SELECT means
-- its participants can read the new columns too: two opaque uuids into deny-all
-- tables, plus status_v2/close_reason. No CRM content is reachable through them.
--
-- Constraint names are explicit and mirrored in schema.prisma's `map:` arguments.
-- CHECK constraints and partial indexes are not expressible in Prisma; Prisma
-- neither models nor drops them.

-- ---------------------------------------------------------------------------
-- offers
-- ---------------------------------------------------------------------------

ALTER TABLE "public"."offers"
    ADD COLUMN "customer_id"    UUID,
    ADD COLUMN "requirement_id" UUID,
    ADD COLUMN "status_v2"      "public"."OfferStatusV2",
    ADD COLUMN "close_reason"   "public"."OfferCloseReason";

ALTER TABLE "public"."offers"
    ADD CONSTRAINT "fk_offer_customer" FOREIGN KEY ("customer_id")
    REFERENCES "public"."customers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The offer's requirement must belong to the offer's customer.
ALTER TABLE "public"."offers"
    ADD CONSTRAINT "fk_offer_requirement" FOREIGN KEY ("requirement_id", "customer_id")
    REFERENCES "public"."property_requirements" ("id", "customer_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- See header: MATCH SIMPLE would skip fk_offer_requirement when customer_id is NULL.
ALTER TABLE "public"."offers"
    ADD CONSTRAINT "ck_offer_requirement_has_customer"
    CHECK ("requirement_id" IS NULL OR "customer_id" IS NOT NULL);

-- Target of fk_deal_offer_listing below. id is already the PK, so this is
-- trivially unique; it exists only so a composite FK can reference it.
ALTER TABLE "public"."offers"
    ADD CONSTRAINT "uq_offer_id_listing" UNIQUE ("id", "listing_id");

-- At most one OPEN offer per customer per listing (the v2 counterpart of
-- offers_one_active_per_tenant_listing_idx, keyed by customer instead of tenant
-- profile so it also covers offers made on a customer's behalf).
CREATE UNIQUE INDEX "uq_offer_one_open_per_customer_listing"
    ON "public"."offers" ("customer_id", "listing_id")
    WHERE "status_v2" IN ('draft', 'submitted', 'countered');

CREATE INDEX "ix_offers_requirement" ON "public"."offers" ("requirement_id", "status_v2");

-- ---------------------------------------------------------------------------
-- showing_requests
-- ---------------------------------------------------------------------------
-- assigned_rep_id is already the uniform executor field (any profile: advisor,
-- broker, subcity/city admin); it is renamed to executor_id in Stage 5.3.
-- executed_by_id is who ACTUALLY ran the visit (D6), stamped by start_broker_showing
-- on the transition into in_progress; trg_showing_executor_rules (Phase 1.6)
-- enforces that it equals the executor at that moment and never changes after.

ALTER TABLE "public"."showing_requests"
    ADD COLUMN "customer_id"     UUID,
    ADD COLUMN "requirement_id"  UUID,
    ADD COLUMN "requested_by_id" UUID,
    ADD COLUMN "status_v2"       "public"."ShowingStatusV2",
    ADD COLUMN "outcome_v2"      "public"."ShowingOutcomeV2",
    ADD COLUMN "cancel_reason"   "public"."ShowingCancelReason",
    ADD COLUMN "executed_by_id"  UUID;

ALTER TABLE "public"."showing_requests"
    ADD CONSTRAINT "fk_showing_customer" FOREIGN KEY ("customer_id")
    REFERENCES "public"."customers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."showing_requests"
    ADD CONSTRAINT "fk_showing_requirement" FOREIGN KEY ("requirement_id", "customer_id")
    REFERENCES "public"."property_requirements" ("id", "customer_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- See header: MATCH SIMPLE would skip fk_showing_requirement when customer_id is NULL.
ALTER TABLE "public"."showing_requests"
    ADD CONSTRAINT "ck_showing_requirement_has_customer"
    CHECK ("requirement_id" IS NULL OR "customer_id" IS NOT NULL);

ALTER TABLE "public"."showing_requests"
    ADD CONSTRAINT "fk_showing_requested_by" FOREIGN KEY ("requested_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."showing_requests"
    ADD CONSTRAINT "fk_showing_executed_by" FOREIGN KEY ("executed_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "ix_showings_requirement" ON "public"."showing_requests" ("requirement_id", "status_v2");
CREATE INDEX "ix_showings_executed_by" ON "public"."showing_requests" ("executed_by_id");

-- ---------------------------------------------------------------------------
-- agreements (D10)
-- ---------------------------------------------------------------------------
-- Keyed by the offer ONLY. Requirement and customer are derived through the offer,
-- so no second link can disagree with it (diagnosis §9). NOT NULL for new rows is
-- enforced by save_agreement_draft in Stage 2 and tightened in Stage 5.3;
-- trg_agreement_rules (Phase 1.6) freezes it once set.

ALTER TABLE "public"."agreements"
    ADD COLUMN "offer_id" UUID;

ALTER TABLE "public"."agreements"
    ADD CONSTRAINT "fk_agreement_offer" FOREIGN KEY ("offer_id")
    REFERENCES "public"."offers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "ix_agreements_offer" ON "public"."agreements" ("offer_id");

-- ---------------------------------------------------------------------------
-- agreement_codes (D10): the binding step between capture and close
-- ---------------------------------------------------------------------------
-- Today agreement_id is set only at consumption (status consumed_on_deal). From
-- Stage 2 it is set at BINDING (the photo step, status bound_to_agreement) by
-- _bind_agreement_code, and consumption only flips the status. Either way: a code
-- carries an agreement exactly when it is bound or consumed.

ALTER TABLE "public"."agreement_codes"
    ADD COLUMN "bound_at"    TIMESTAMPTZ(6),
    ADD COLUMN "bound_by_id" UUID;

ALTER TABLE "public"."agreement_codes"
    ADD CONSTRAINT "fk_agreement_code_bound_by" FOREIGN KEY ("bound_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."agreement_codes"
    ADD CONSTRAINT "ck_code_bound" CHECK (
        ("status" IN ('bound_to_agreement', 'consumed_on_deal')) = ("agreement_id" IS NOT NULL));

-- ---------------------------------------------------------------------------
-- listing_transactions (the Deal) and property_requirements.fulfilled_deal_id
-- ---------------------------------------------------------------------------
-- fk_deal_offer_listing sits beside the existing single-column
-- fk_listing_transaction_offer (kept): that one says the offer exists, this one
-- says it is an offer ON THE DEAL'S LISTING. offer_id is nullable (legacy and
-- offer-less closes), and MATCH SIMPLE skips those rows, which is intended.
-- ON UPDATE NO ACTION, not CASCADE: see header.
--
-- The listing_id UNIQUE (listing_transactions_listing_id_key) is NOT dropped here:
-- close_broker_deal / closeListingDeal rely on it for duplicate detection. Phase
-- 2.8 drops it together with their rewrite.

ALTER TABLE "public"."listing_transactions"
    ADD CONSTRAINT "fk_deal_offer_listing" FOREIGN KEY ("offer_id", "listing_id")
    REFERENCES "public"."offers" ("id", "listing_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Deferred from Phase 1.3 (listing_transactions had no counterpart yet in that
-- migration's ordering). uq_req_fulfilled_deal already makes it one-to-one.
ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_fulfilled_deal" FOREIGN KEY ("fulfilled_deal_id")
    REFERENCES "public"."listing_transactions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- lister_verification_tasks
-- ---------------------------------------------------------------------------

ALTER TABLE "public"."lister_verification_tasks"
    ADD COLUMN "requirement_id" UUID;

ALTER TABLE "public"."lister_verification_tasks"
    ADD CONSTRAINT "fk_lister_verification_requirement" FOREIGN KEY ("requirement_id")
    REFERENCES "public"."property_requirements" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Column comments: the expand-phase meaning of each *_v2 column
-- ---------------------------------------------------------------------------

COMMENT ON COLUMN public.offers.status_v2 IS
  'Workflow rewrite (Phase 1.5): target offer status. Expand-phase twin of status; '
  'backfilled by Phase 1.8, maintained by Stage 2 RPCs, renamed to status in Stage 5.3. '
  'submitted = property side''s turn, countered = customer''s turn; ghost is ghost_at IS NOT NULL.';
COMMENT ON COLUMN public.showing_requests.status_v2 IS
  'Workflow rewrite (Phase 1.5): target showing status. Expand-phase twin of status; '
  'renamed to status in Stage 5.3.';
COMMENT ON COLUMN public.showing_requests.executed_by_id IS
  'Workflow rewrite (Phase 1.5, D6): who actually ran the visit. Set once, on the '
  'transition into in_progress, to the executor (assigned_rep_id) at that moment.';
COMMENT ON COLUMN public.agreements.offer_id IS
  'Workflow rewrite (Phase 1.5, D10): the accepted offer this agreement captures. The '
  'only link; requirement and customer are derived through it. Frozen once set (1.6).';
