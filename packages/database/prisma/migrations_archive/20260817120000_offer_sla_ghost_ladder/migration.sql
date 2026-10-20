-- Phase 5 (Objectives 1–3) — §4 SLA ghost ladder. Schema half of the single
-- reconciled offer timer:
--   0h   push + in-app (already exists via submit/respond)
--   12h  auto-SMS to the awaiting party (offer-SLA cron; SMS infra already exists)
--   48h  turn → `ghost` (non-terminal queue state), waiting party sees
--        "we're following up", call center works it from a ghost queue
--   exit ≥3 call attempts OR ≥5 days in ghost → terminal `expired`
--
-- Replaces the retired 3d/7d idle-expiry windows and re-thresholds the advisor
-- queue buckets to 12h/48h (logic-only, no schema). Ghost applies platform-wide
-- (owner-direct offers included), so ghost/off-platform resolution is not
-- advisor-scoped. Cron/queue/resolution logic lives in packages/api
-- (cron/offer-expiry.ts, ghost-offers.ts) + the mobile db/*.sql; this is
-- schema-only.
--
-- `ghost` and `ghost_call_attempt` are only USED at runtime (cron/RPC bodies),
-- never in this migration's DDL, so ADD VALUE here is safe (same pattern as
-- `under_offer`).
ALTER TYPE "public"."OfferStatus" ADD VALUE IF NOT EXISTS 'ghost';
ALTER TYPE "public"."CallCenterActionType" ADD VALUE IF NOT EXISTS 'ghost_call_attempt';

ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'offer_ghosted';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'offer_ghost_expired';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'offer_closed_off_platform_organic';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'offer_closed_off_platform_matched';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'listing_flagged_reverification';

ALTER TABLE "public"."offers"
  ADD COLUMN "ghost_at" TIMESTAMPTZ(6);

ALTER TABLE "public"."listings"
  ADD COLUMN "reverification_flagged_at" TIMESTAMPTZ(6);
