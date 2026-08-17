-- Schema-level catch-up for "Deals": deal_price / deal_expires_at / deal_started_at
-- on listings. These columns (and the check constraint below) were already added
-- directly to the shared DB by marketplace-app/db/2026-08-06-listing-deals.sql
-- ahead of this migration, so every statement here is IF NOT EXISTS / exception-
-- guarded and no-ops cleanly against a database that already has them. This
-- migration exists so the Prisma schema stays a faithful description of the DB
-- and so the admin portal (packages/api/src/listings.ts) can read/write the same
-- columns the mobile owner-listing RPCs already do.

ALTER TABLE "public"."listings"
  ADD COLUMN IF NOT EXISTS "deal_price" DECIMAL(15,2),
  ADD COLUMN IF NOT EXISTS "deal_expires_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "deal_started_at" TIMESTAMPTZ(6);

DO $$ BEGIN
  ALTER TABLE "public"."listings"
    ADD CONSTRAINT "listings_deal_price_below_asking"
    CHECK ("deal_price" IS NULL OR "deal_price" < "price");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
