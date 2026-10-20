-- Phase 1 follow-on — flag pre-existing transactions that predate offer_id.
--
-- These rows closed before the offer link existed, so their offer_id is NULL and
-- we deliberately do NOT fabricate one. Instead we emit one append-only audit_logs
-- row per legacy transaction so ops has a queryable manual-backfill worklist:
--
--   SELECT entity_id FROM audit_logs WHERE action = 'deal_offer_backfill_required';
--
-- Separate migration from 20260815120000 because Postgres cannot USE a freshly
-- ADDed enum value in the same transaction that added it. Idempotent: re-running
-- skips transactions already flagged. actor_id is NULL (system action).
--
-- At the moment this runs, EVERY existing transaction has a NULL offer_id (the
-- column was just added and no runtime has populated it yet), so this flags the
-- full set of pre-Phase-1 deals.

INSERT INTO "public"."audit_logs" ("action", "entity_type", "entity_id", "actor_id", "new_value", "note")
SELECT
  'deal_offer_backfill_required'::"public"."AuditAction",
  'listing_transaction',
  t."id",
  NULL,
  jsonb_build_object('offer_id', NULL, 'reason', 'predates_offer_link'),
  'Legacy transaction predates listing_transactions.offer_id; needs manual offer backfill/review (Phase 1). offer_id intentionally left NULL — do not fabricate.'
FROM "public"."listing_transactions" t
WHERE t."offer_id" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "public"."audit_logs" a
    WHERE a."entity_id" = t."id"
      AND a."action" = 'deal_offer_backfill_required'
  );
