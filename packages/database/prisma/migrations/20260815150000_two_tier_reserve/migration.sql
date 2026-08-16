-- Phase 3 — two-tier reserve (§6). Replaces the deprecated single-tier hard-lock
-- (a single-unit listing went straight to `reserved` at offer acceptance, killing
-- all rival offers) with:
--   Tier 1 `under_offer` (soft) — set at accept; listing stays discoverable, rivals
--     keep negotiating in parallel, new offers still allowed.
--   Tier 2 `reserved` (hard) — triggered later, when the first tenant signs their
--     Agreement (Agreement.status → tenant_signed). 72h TTL, one call-center
--     extension. Other offers get backup_queued_at (SLA suspended, not terminal).
-- A second same-day signature on an already-reserved listing records a
-- ReservationConflict for admin tie-break rather than silently failing.
--
-- The RPC/action logic lives in packages/api (agreements.ts, transactions.ts,
-- cron/reserve-expiry.ts) and the mobile db/*.sql files; this migration is the
-- schema half.

-- `under_offer` is only USED at runtime (RPC/action bodies), never in this
-- migration's DDL, so adding it here is safe (same pattern as `reserved`).
ALTER TYPE "public"."ListingStatus" ADD VALUE IF NOT EXISTS 'under_offer';

CREATE TYPE "public"."ReservationConflictStatus" AS ENUM ('pending', 'resolved_first_wins', 'resolved_overridden');

ALTER TABLE "public"."listings"
  ADD COLUMN "reserved_at" TIMESTAMPTZ(6),
  ADD COLUMN "reserved_deadline_at" TIMESTAMPTZ(6),
  ADD COLUMN "reservation_extension_used" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "public"."offers"
  ADD COLUMN "backup_queued_at" TIMESTAMPTZ(6);

-- Tier 1 now allows MULTIPLE accepted offers to coexist on a single-unit listing
-- (rivals stay live until one tenant signs). The old "at most one accepted per
-- single-unit listing" partial unique index is therefore incompatible and dropped.
-- Exactly-one-winner is enforced at Tier 2 instead (status → reserved is guarded
-- by a listing-row lock in mark_agreement_tenant_signed), not by this index.
DROP INDEX IF EXISTS "public"."offers_one_accepted_per_single_unit_idx";

CREATE TABLE "public"."reservation_conflicts" (
  "id"                   UUID NOT NULL DEFAULT gen_random_uuid(),
  "listing_id"           UUID NOT NULL,
  "winning_agreement_id" UUID NOT NULL,
  "losing_agreement_id"  UUID NOT NULL,
  "status"               "public"."ReservationConflictStatus" NOT NULL DEFAULT 'pending',
  "resolution_note"      TEXT,
  "resolved_by_id"       UUID,
  "resolved_at"          TIMESTAMPTZ(6),
  "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "reservation_conflicts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "reservation_conflicts_listing_id_idx" ON "public"."reservation_conflicts" ("listing_id");
CREATE INDEX "reservation_conflicts_status_idx" ON "public"."reservation_conflicts" ("status");

ALTER TABLE "public"."reservation_conflicts"
  ADD CONSTRAINT "fk_reservation_conflict_listing" FOREIGN KEY ("listing_id") REFERENCES "public"."listings" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."reservation_conflicts"
  ADD CONSTRAINT "fk_reservation_conflict_winner" FOREIGN KEY ("winning_agreement_id") REFERENCES "public"."agreements" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."reservation_conflicts"
  ADD CONSTRAINT "fk_reservation_conflict_loser" FOREIGN KEY ("losing_agreement_id") REFERENCES "public"."agreements" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."reservation_conflicts"
  ADD CONSTRAINT "fk_reservation_conflict_resolver" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."reservation_conflicts" ENABLE ROW LEVEL SECURITY;
