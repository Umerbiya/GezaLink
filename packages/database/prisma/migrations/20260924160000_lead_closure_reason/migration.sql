-- Lead closure reasons (Phase 5 — doc/crm_domain_architecture_third_order_review_sep23.md
-- §17 Phase 5; second-order audit §11 Phase 5; first audit stage C4).
--
-- `leads.status = 'archived'` records that a case is dead and nothing about why.
-- "We lost them on price" and "we never managed to reach them" are opposite
-- operational problems that today look identical in every report, and the three
-- code paths that archive a lead each threw their reason away into either an
-- audit note or nothing at all.
--
-- ADDITIVE ONLY, and deliberately NOT backfilled. Every lead archived before this
-- migration keeps closure_reason NULL: a guessed reason is indistinguishable from
-- a recorded one once written, and the reports this column exists to feed must be
-- able to separate "closed before we started asking" from "other". Readers treat
-- NULL as "no reason on file", never as a bucket.
--
-- Enforcement of "a reason is required when archiving" lives at the action layer,
-- not in a CHECK constraint: the column must stay writable-as-NULL for the legacy
-- rows above, and `archived` is reachable from several code paths that each
-- supply their own reason (see the enum comment below).

-- Postgres forbids USING an enum value in the same transaction that adds it.
-- Nothing below uses 'lead_closed' — it is only added — so this may share the
-- migration, the same rule 20260924120000_property_request followed.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'lead_closed';

-- The first six are CUSTOMER-side reasons, picked by an operator closing a case.
-- The last two are SYSTEM-stamped by the paths that already archive a lead on the
-- operator's behalf, and are NOT offered in the close form:
--   • property_unavailable — Stage 5 availability verification found the property
--     gone (markAvailabilityUnavailable). The specific UnavailableReason
--     (already_rented / already_sold / owner_changed_mind / …) is kept in
--     closure_note; the lead died with the listing, not with the customer.
--   • not_interested — the showing happened and the tenant said no
--     (completeFieldShowing in the portal, complete_broker_showing in partner-app).
-- 'other' requires a note at the action layer so it cannot silently become the
-- bucket that hides a missing enum value.
CREATE TYPE "public"."LeadClosureReason" AS ENUM (
    'found_elsewhere',
    'budget_too_low',
    'no_longer_looking',
    'requirements_changed',
    'could_not_contact',
    'customer_cancelled',
    'property_unavailable',
    'not_interested',
    'other'
);

ALTER TABLE "public"."leads"
    ADD COLUMN "closure_reason" "public"."LeadClosureReason",
    -- Free text: required for 'other', and where the system paths keep the detail
    -- the enum flattens.
    ADD COLUMN "closure_note" TEXT,
    ADD COLUMN "closed_at" TIMESTAMPTZ(6),
    ADD COLUMN "closed_by_id" UUID;

-- A real FK (and a Prisma relation), unlike contact_attempts.converted_by_id's
-- SQL-only FK: that pattern leaves permanent drift between the migrations and the
-- datamodel, and this phase's acceptance is `migrate diff` reporting no difference.
ALTER TABLE "public"."leads"
    ADD CONSTRAINT "fk_lead_closed_by" FOREIGN KEY ("closed_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The only reason a structured reason exists is to be aggregated ("how did we lose
-- the cases we lost this month"). Partial-index semantics come free from the
-- leading column — every non-archived lead has a NULL reason.
CREATE INDEX "leads_closure_reason_closed_at_idx" ON "public"."leads" ("closure_reason", "closed_at");
