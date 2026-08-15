-- Phase 1 (offer/showing/closing remediation) — link a closed deal to its
-- accepted Offer and co-locate both money figures on the transaction.
--
-- §1: every close should terminate with an Offer. §8: the accepted-offer amount
-- and the closing amount are DISTINCT numbers, neither overwriting the other.
-- This migration is purely additive (columns nullable) — the runtime close paths
-- populate them and flag closes that had no resolvable offer. Legacy rows are
-- flagged for manual review by the follow-on migration 20260815120100 (which is
-- separate because Postgres forbids USING a new enum value in the same
-- transaction that ADDs it).
--
-- Column adds are IF NOT EXISTS so this no-ops cleanly if the shared mobile DB
-- already received them via partner-app/db/2026-08-15-close-broker-deal-defer-commission.sql.

-- New audit action used only to flag pre-Phase-1 rows for offer backfill/review.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'deal_offer_backfill_required';

ALTER TABLE "public"."listing_transactions"
  ADD COLUMN IF NOT EXISTS "offer_id" UUID,
  ADD COLUMN IF NOT EXISTS "accepted_offer_amount" DECIMAL(15,2);

DO $$ BEGIN
  ALTER TABLE "public"."listing_transactions"
    ADD CONSTRAINT "fk_listing_transaction_offer"
    FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Unique (not plain) index: at most one closed deal per offer. Postgres treats
-- NULLs as distinct, so the many legacy/unbridged NULL rows are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS "listing_transactions_offer_id_key"
  ON "public"."listing_transactions"("offer_id");
