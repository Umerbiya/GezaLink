-- P1: post-acceptance fall-through (enum half).
--
-- The RPC logic (report_fall_through: accepted -> fell_through, listing
-- reserved -> active reopen, "not a terms rejection" notifications with call-center
-- routing for high-value listings) ships in
-- marketplace-app/db/2026-08-08-offer-fall-through.sql; this migration mirrors only
-- the schema-level bits so the Prisma schema stays a faithful description of the DB:
-- the two new enum values.
--
-- Kept free of any statement that USES the new values: Postgres forbids using an
-- enum value in the same transaction that adds it, so the RPC (which does use them)
-- lives only in the Supabase-side SQL file, not here.

-- Terminal offer state: an accepted arrangement collapsed before lease. Distinct
-- from `declined` — no terms were rejected.
ALTER TYPE "public"."OfferStatus" ADD VALUE IF NOT EXISTS 'fell_through';

-- Matching append-only event logged when a fall-through is reported.
ALTER TYPE "public"."OfferEventType" ADD VALUE IF NOT EXISTS 'fell_through';
