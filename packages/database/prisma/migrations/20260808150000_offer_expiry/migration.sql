-- P2: offer expiry / owner-non-response TTL (schema half).
--
-- The reaping logic (a portal cron: reminders for offers idle past a soft
-- threshold, terminal expiry past a hard one) ships in
-- packages/api/src/cron/offer-expiry.ts and the matching Supabase-side notes live
-- in marketplace-app/db/2026-08-08-offer-expiry.sql. This migration mirrors only
-- the schema-level bits so the Prisma schema stays a faithful description of the DB.
--
-- Kept free of any statement that USES the new enum value: Postgres forbids using
-- an enum value in the same transaction that adds it.

-- Terminal offer state: an `awaiting_*` offer aged out with no response. Distinct
-- from `declined`/`withdrawn` — the TTL elapsed, no terms were rejected.
ALTER TYPE "public"."OfferStatus" ADD VALUE IF NOT EXISTS 'expired';

-- One-shot idempotency marker for the pre-expiry reminder; re-armed when it predates
-- the offer's last activity. Written by the cron via raw SQL to avoid bumping updated_at.
ALTER TABLE "public"."offers" ADD COLUMN IF NOT EXISTS "reminder_sent_at" TIMESTAMPTZ(6);
