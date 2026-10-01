-- ---------------------------------------------------------------------------
-- ACCEPTED DRIFT BASELINE — live database vs. prisma/schema.prisma.
--
-- Generated 2026-09-28 from:
--   cd packages/database && pnpm exec prisma migrate diff \
--     --from-config-datasource --to-schema prisma/schema.prisma --script
-- (minus Prisma's "Loaded Prisma config" banner, which it prints on stdout).
--
-- Every statement below was reviewed in docs/api/phase-0-findings.md §2.2-2.3
-- and ACCEPTED rather than applied.
--
-- NOTHING HERE SHOULD EVER BE RUN. It is a fingerprint, not a migration.
-- Applying it would rename foreign keys on a live database for no benefit, and
-- would DROP six constraints that exist in production but are not modelled in
-- Prisma — real referential integrity, silently deleted.
--
-- Its job is to let verify-schema-drift.sh tell "the drift we already
-- reviewed" apart from "something changed since". If the gate reports a
-- difference against this file, someone altered the live schema or the
-- datamodel. Review the delta, then either fix it or re-baseline deliberately
-- with infra/scripts/verify-schema-drift.sh --rebaseline.
--
-- The right permanent fix is to align schema.prisma TO production during
-- Phase 1, which empties this file.
-- ---------------------------------------------------------------------------

-- DropForeignKey
ALTER TABLE "advisor_profiles" DROP CONSTRAINT "advisor_profiles_assigned_sub_city_id_fkey";

-- DropForeignKey
ALTER TABLE "advisor_profiles" DROP CONSTRAINT "fk_advisor_profile_blocked_by";

-- DropForeignKey
ALTER TABLE "advisor_profiles" DROP CONSTRAINT "fk_advisor_profile_id";

-- DropForeignKey
ALTER TABLE "lister_verification_tasks" DROP CONSTRAINT "fk_lister_verification_lead";

-- DropForeignKey
ALTER TABLE "lister_verification_tasks" DROP CONSTRAINT "fk_lister_verification_offer";

-- DropForeignKey
ALTER TABLE "lister_verification_tasks" DROP CONSTRAINT "fk_lister_verification_resolved_by";

-- DropForeignKey
ALTER TABLE "listing_reports" DROP CONSTRAINT "listing_reports_listing_id_fkey";

-- DropForeignKey
ALTER TABLE "listing_reports" DROP CONSTRAINT "listing_reports_reporter_id_fkey";

-- DropForeignKey
ALTER TABLE "listing_reports" DROP CONSTRAINT "listing_reports_reviewed_by_id_fkey";

-- DropForeignKey
ALTER TABLE "offer_advisor_actions" DROP CONSTRAINT "offer_advisor_actions_advisor_id_fkey";

-- DropForeignKey
ALTER TABLE "offer_advisor_actions" DROP CONSTRAINT "offer_advisor_actions_offer_id_fkey";

-- DropForeignKey
ALTER TABLE "offer_events" DROP CONSTRAINT "offer_events_offer_id_fkey";

-- DropForeignKey
ALTER TABLE "offers" DROP CONSTRAINT "fk_offer_advisor";

-- DropForeignKey
ALTER TABLE "offers" DROP CONSTRAINT "offers_listing_id_fkey";

-- DropForeignKey
ALTER TABLE "offers" DROP CONSTRAINT "offers_tenant_id_fkey";

-- DropIndex
DROP INDEX "listing_reports_created_at_idx";

-- AlterTable
ALTER TABLE "listing_reports" ALTER COLUMN "reasons" DROP DEFAULT;

-- AlterTable
ALTER TABLE "listings" ALTER COLUMN "deal_price" SET DATA TYPE DECIMAL(15,2);

-- AlterTable
ALTER TABLE "offers" ALTER COLUMN "updated_at" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "listing_reports_created_at_idx" ON "listing_reports"("created_at");

-- AddForeignKey
ALTER TABLE "advisor_profiles" ADD CONSTRAINT "fk_advisor_profile_id" FOREIGN KEY ("id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisor_profiles" ADD CONSTRAINT "advisor_profiles_assigned_sub_city_id_fkey" FOREIGN KEY ("assigned_sub_city_id") REFERENCES "sub_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "fk_offer_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "fk_offer_tenant" FOREIGN KEY ("tenant_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "fk_offer_advisor" FOREIGN KEY ("assigned_advisor_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_events" ADD CONSTRAINT "fk_offer_event_offer" FOREIGN KEY ("offer_id") REFERENCES "offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_advisor_actions" ADD CONSTRAINT "fk_offer_advisor_action_offer" FOREIGN KEY ("offer_id") REFERENCES "offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_advisor_actions" ADD CONSTRAINT "fk_offer_advisor_action_advisor" FOREIGN KEY ("advisor_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_reports" ADD CONSTRAINT "listing_reports_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
