-- Phase 3, Objective 0 — fix a gap Phase 2 introduced. The Agreement-evidence
-- gate on verifyDeal (finance.ts) has no escape hatch: a transaction that
-- closed before the Agreement Code system existed (or otherwise legitimately
-- never gets one — disputed/lost paperwork) can never reach `verified`. This
-- adds a narrow, audited super_admin-only manual override — NOT a bypass of
-- the normal Agreement.photo_uploaded precondition, a separate action for the
-- cases where the normal path is structurally unreachable.

CREATE TYPE "public"."VerifiedVia" AS ENUM ('agreement', 'manual_override');

ALTER TABLE "public"."listing_transactions"
  ADD COLUMN "verified_via" "public"."VerifiedVia",
  ADD COLUMN "manual_override_reason" TEXT;

ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'deal_verified_manual_override';
