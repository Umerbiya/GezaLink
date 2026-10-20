-- Phase 6 (Objective 1/1b) — the offer→lead bridge. Schema half of "acceptance
-- auto-creates a Lead" and the exact Agreement→winner resolution that replaces
-- Phase 3's best-effort tenant-phone match.
--
--   • Lead.source (contact | offer) — §3 entry path. Every existing row is a
--     Path-A `contact` lead (the enum default), so no backfill is needed.
--   • Offer.lead_id — the FK carrying the whole bridge. Set on acceptance (mobile
--     respond_offer / respond_offer_on_behalf, Objective 1) and on Path-A
--     post-showing offer creation (Objective 3). Agreement.lead_id → this offer is
--     now the exact winner lookup (agreements.ts / transactions.ts).
--
-- The Lead-creation and winner-resolution LOGIC lives in the mobile db/*.sql and
-- packages/api; this migration is schema-only. `LeadSource` values are only USED
-- at runtime, never in this migration's DDL, so no split-transaction concern.

CREATE TYPE "public"."LeadSource" AS ENUM ('contact', 'offer');

ALTER TABLE "public"."leads"
  ADD COLUMN "source" "public"."LeadSource" NOT NULL DEFAULT 'contact';

ALTER TABLE "public"."offers"
  ADD COLUMN "lead_id" UUID;

ALTER TABLE "public"."offers"
  ADD CONSTRAINT "fk_offer_lead" FOREIGN KEY ("lead_id")
  REFERENCES "public"."leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Winner lookup at Tier-2 reserve / close (Offer.findFirst by lead_id + status).
CREATE INDEX "offers_lead_id_status_idx" ON "public"."offers"("lead_id", "status");

-- §3 dedup lookup: existing active lead for a (listing, authenticated tenant) pair.
CREATE INDEX "leads_listing_id_authenticated_prospect_id_idx"
  ON "public"."leads"("listing_id", "authenticated_prospect_id");
