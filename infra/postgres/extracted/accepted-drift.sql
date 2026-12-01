-- ---------------------------------------------------------------------------
-- ACCEPTED DRIFT BASELINE — the database vs. prisma/schema.prisma.
--
-- Re-baselined 2026-12-01 (v2 S2.5) on a database built from the new baseline (roles.sql + migrate deploy),
-- after the 27 stale v1 enums were removed from schema.prisma. Generated from:
--   cd packages/database && pnpm exec prisma migrate diff \
--     --from-config-datasource --to-schema prisma/schema.prisma --script
-- (minus Prisma's "Loaded Prisma config" banner, which it prints on stdout).
--
-- What is left, and why it is accepted rather than applied:
--   * listing_reports: its three foreign keys, its created_at index and the `reasons` default are written in SQL
--     in a form Prisma's datamodel cannot express;
--   * listings.category: a generated column (`@default(dbgenerated())` in the datamodel);
--   * workflow_guard_mode, workflow_transition_violations: the transition-guard bookkeeping, SQL-only on purpose
--     (no Prisma model may write a status or a guard mode);
--   * two index names Prisma would shorten.
--
-- NOTHING HERE SHOULD EVER BE RUN. It is a fingerprint, not a migration.
--
-- Its job is to let verify-schema-drift.sh tell "the drift we already
-- reviewed" apart from "something changed since". If the gate reports a
-- difference against this file, someone altered the database or the
-- datamodel. Review the delta, then either fix it or re-baseline deliberately.
-- ---------------------------------------------------------------------------

-- DropForeignKey
ALTER TABLE "listing_reports" DROP CONSTRAINT "listing_reports_listing_id_fkey";

-- DropForeignKey
ALTER TABLE "listing_reports" DROP CONSTRAINT "listing_reports_reporter_id_fkey";

-- DropForeignKey
ALTER TABLE "listing_reports" DROP CONSTRAINT "listing_reports_reviewed_by_id_fkey";

-- DropIndex
DROP INDEX "listing_reports_created_at_idx";

-- AlterTable
ALTER TABLE "listing_reports" ALTER COLUMN "reasons" DROP DEFAULT;

-- AlterTable
ALTER TABLE "listings" ALTER COLUMN "category" DROP DEFAULT;

-- DropTable
DROP TABLE "workflow_guard_mode";

-- DropTable
DROP TABLE "workflow_transition_violations";

-- CreateIndex
CREATE INDEX "listing_reports_created_at_idx" ON "listing_reports"("created_at");

-- AddForeignKey
ALTER TABLE "listing_reports" ADD CONSTRAINT "listing_reports_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "listing_price_history_listing_idx" RENAME TO "listing_price_history_listing_id_changed_at_idx";

-- RenameIndex
ALTER INDEX "verifications_profile_kind_status_idx" RENAME TO "verifications_profile_id_kind_status_idx";

