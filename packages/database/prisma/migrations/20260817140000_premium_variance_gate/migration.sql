-- Phase 5 (Objective 4) — §10 premium-broker commission integrity. Schema half of
-- the tenant-confirmation + variance gate wired into verifyDeal:
--   • tenant_confirmation_status — the tenant's answer to "Confirm the agreed
--     monthly rent is X ETB" (mandatory for premium-broker closes, not_required
--     when a sub-city admin witnessed the close or there's no broker).
--   • variance_approved_* — a city_admin+ supervisor clearing the integrity hold
--     when closing_price is >~10% below accepted_offer_amount, or a premium-broker
--     tenant confirmation is unresolved. Recorded like verified_via — never silent.
--
-- Gate/action logic lives in packages/api (finance.ts verifyDeal +
-- approveVarianceException, transactions.ts close, broker-integrity.ts metrics)
-- and the mobile close/confirm RPCs. This is schema-only.
--
-- New enum created before the column that references it (single-migration safe).
-- AuditAction ADD VALUEs are only used at runtime, never in this DDL.

CREATE TYPE "public"."TenantConfirmationStatus" AS ENUM ('not_required', 'pending', 'confirmed', 'mismatch');

ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'tenant_confirmation_recorded';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'variance_exception_approved';

ALTER TABLE "public"."listing_transactions"
  ADD COLUMN "tenant_confirmation_status" "public"."TenantConfirmationStatus" NOT NULL DEFAULT 'not_required',
  ADD COLUMN "tenant_confirmed_at" TIMESTAMPTZ(6),
  ADD COLUMN "variance_approved_by_id" UUID,
  ADD COLUMN "variance_approved_at" TIMESTAMPTZ(6),
  ADD COLUMN "variance_approval_reason" TEXT;

ALTER TABLE "public"."listing_transactions"
  ADD CONSTRAINT "fk_listing_transaction_variance_approver"
  FOREIGN KEY ("variance_approved_by_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
