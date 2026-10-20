-- Customer identity + qualification carry-forward (Phase 2 of
-- doc/crm_domain_architecture_third_order_review_sep23.md §17).
--
-- WHAT THIS IS FOR, precisely: cross-LISTING continuity. Same-listing dedup is
-- already solved in three independent places, all of which stay untouched —
-- convertContactAttemptToLead's dedupIdentity, getContactAttemptDetail's
-- live_offer check, and _attach_or_create_offer_lead's dedup query. What none of
-- them can do is recognise the customer who contacted Listing A last week and
-- Listing B today, or link a guest's pre-signup rows to the Profile they create
-- afterwards (§19 Scenarios 3 and 9).
--
-- WHAT IT IS NOT: a verified "this is definitely one human" constraint. It is a
-- best-effort MATCHING SIGNAL — phone numbers are shared (families, a broker's
-- handset, a mistyped digit). Nothing here rejects or hard-merges anything:
-- resolveCustomerIdentity() refuses to merge when the supplied signals point at
-- two existing identities and files a `customer_identity_merge_review` audit row
-- for a human instead. Merge/split UI stays deferred.
--
-- ADDITIVE, NO BACKFILL. Every historical lead and contact attempt keeps
-- customer_identity_id = NULL, and every reader must treat NULL as "not linked",
-- never as "new customer". Linking history is an opt-in, dry-run-by-default
-- script (packages/database/prisma/scripts/backfill-customer-identity.ts), never
-- this migration: a blind group-by-phone would silently merge a household's
-- shared line into one "customer" and corrupt the record.

-- ─────────────────────────────────────────────────────────────────────────────
-- How a contact detail was reached. `phone` and `whatsapp` share ONE normalized
-- key space — a WhatsApp number IS a phone number, so the same digits must
-- resolve to the same customer regardless of which channel captured them — while
-- this column preserves the provenance. `telegram` is a separate space holding
-- handles only; a Telegram account given as a phone number is normalized to
-- +251… and stored under a phone-shaped channel instead (see
-- normalizeTelegramIdentifier in @Gezalink/core-sdk).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TYPE "public"."CustomerContactChannel" AS ENUM ('phone', 'whatsapp', 'telegram');

-- The ambiguity audit action. Its ABSENCE on a resolution is the assertion that
-- no automatic merge happened.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'customer_identity_merge_review';

CREATE TABLE "public"."customer_identities" (
    "id"         UUID NOT NULL DEFAULT gen_random_uuid(),
    -- The guest→authenticated bridge. Nullable because a guest has no Profile
    -- yet; UNIQUE because a Profile is one person. Setting this ONE field links
    -- every row that already points at the identity — no per-row backfill.
    "profile_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "customer_identities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_customer_identity_profile" ON "public"."customer_identities" ("profile_id");

ALTER TABLE "public"."customer_identities"
    ADD CONSTRAINT "fk_customer_identity_profile" FOREIGN KEY ("profile_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One reachable contact detail belonging to an identity. The identity itself
-- holds no phone column: a customer reaches the managed call center by phone,
-- WhatsApp or Telegram, so the keys are a SET, not a field.
--
-- NOTE the invariant "an identity has a profile_id OR at least one contact
-- point" is NOT a CHECK — it spans two tables, which CHECK cannot express
-- without a subquery. resolveCustomerIdentity() is the sole writer and enforces
-- it there; an identity with neither is unreachable by every lookup, so it is
-- inert rather than corrupting.
CREATE TABLE "public"."customer_contact_points" (
    "id"                   UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_identity_id" UUID NOT NULL,
    "channel"              "public"."CustomerContactChannel" NOT NULL,
    -- NORMALIZED key only (+251XXXXXXXXX, or a lowercased telegram handle).
    -- Storing raw operator input forks one customer into several identities and
    -- silently disables the whole mechanism.
    "value"                TEXT NOT NULL,
    "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "customer_contact_points_pkey" PRIMARY KEY ("id")
);

-- One contact detail resolves to at most one identity. A second identity
-- claiming the same (channel, value) is exactly the ambiguity that must reach a
-- human, so the database refuses it rather than letting the resolver guess.
CREATE UNIQUE INDEX "uq_contact_point_channel_value"
    ON "public"."customer_contact_points" ("channel", "value");
-- Cross-channel lookup: match a phone-shaped value without knowing the channel.
CREATE INDEX "customer_contact_points_value_idx"
    ON "public"."customer_contact_points" ("value");
CREATE INDEX "customer_contact_points_customer_identity_id_idx"
    ON "public"."customer_contact_points" ("customer_identity_id");

ALTER TABLE "public"."customer_contact_points"
    ADD CONSTRAINT "fk_contact_point_identity" FOREIGN KEY ("customer_identity_id")
    REFERENCES "public"."customer_identities" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────────────
-- Link columns. All nullable, no defaults, no backfill.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE "public"."leads" ADD COLUMN "customer_identity_id" UUID;
ALTER TABLE "public"."leads"
    ADD CONSTRAINT "fk_lead_customer_identity" FOREIGN KEY ("customer_identity_id")
    REFERENCES "public"."customer_identities" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Cross-listing reads: "this customer's other live cases" (continuity, the
-- carry-forward source lookup, returning-customer counts). Status is in the key
-- because every one of those readers filters on it.
CREATE INDEX "leads_customer_identity_id_status_idx"
    ON "public"."leads" ("customer_identity_id", "status");

-- Qualification carry-forward provenance. The predicate
-- `qualification_source_lead_id IS NOT NULL AND qualified_at IS NULL` means
-- exactly "these values were carried over and are NOT yet confirmed" — that is
-- what the call-center UI renders, and why the carry-forward write deliberately
-- leaves qualified_at/qualified_by_id null (status stays `new`, so funnel
-- reporting is unaffected). budget_confirmed is never carried either: it is an
-- assertion against one specific listing's price.
ALTER TABLE "public"."leads" ADD COLUMN "qualification_source_lead_id" UUID;
ALTER TABLE "public"."leads"
    ADD CONSTRAINT "fk_lead_qualification_source" FOREIGN KEY ("qualification_source_lead_id")
    REFERENCES "public"."leads" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."contact_attempts" ADD COLUMN "customer_identity_id" UUID;
ALTER TABLE "public"."contact_attempts"
    ADD CONSTRAINT "fk_contact_attempt_customer_identity" FOREIGN KEY ("customer_identity_id")
    REFERENCES "public"."customer_identities" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "contact_attempts_customer_identity_id_idx"
    ON "public"."contact_attempts" ("customer_identity_id");

-- Deny-by-default, like every other portal-written table: the pooler role
-- bypasses RLS, and mobile (which talks to Supabase directly) is denied. Mobile
-- never writes identities — all normalization lives in TypeScript.
ALTER TABLE "public"."customer_identities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."customer_contact_points" ENABLE ROW LEVEL SECURITY;
