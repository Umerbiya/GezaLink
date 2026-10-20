-- P0-A: offer accept concurrency hardening (schema half).
--
-- The RPC logic (respond_offer / submit_offer row locks, status guards, the
-- listing -> reserved flip) ships in marketplace-app/db/2026-08-08-offer-accept-locking.sql;
-- this migration mirrors only the schema-level bits so the Prisma schema stays a
-- faithful description of the database: the denormalized is_single_unit column and
-- the two partial unique indexes that Prisma's schema syntax cannot express.

-- Denormalized snapshot of listings.is_single_unit. Populated at submit and
-- refreshed on accept by the RPC; exists to make the "1 accepted per single-unit
-- listing" index expressible (a filtered index on offers cannot join to listings).
ALTER TABLE "public"."offers"
  ADD COLUMN IF NOT EXISTS "is_single_unit" BOOLEAN NOT NULL DEFAULT true;

-- Belt to the FOR UPDATE suspenders: at most one accepted offer per single-unit
-- listing. Multi-unit listings (is_single_unit = false) are intentionally excluded
-- so they may legitimately have several accepted offers.
CREATE UNIQUE INDEX IF NOT EXISTS "offers_one_accepted_per_single_unit_idx"
  ON "public"."offers" ("listing_id")
  WHERE "status" = 'accepted' AND "is_single_unit";

-- One active negotiation per tenant x listing, enforced by the DB rather than the
-- pre-existing racy IF EXISTS check in submit_offer.
CREATE UNIQUE INDEX IF NOT EXISTS "offers_one_active_per_tenant_listing_idx"
  ON "public"."offers" ("listing_id", "tenant_id")
  WHERE "status" IN ('awaiting_owner', 'awaiting_tenant');
