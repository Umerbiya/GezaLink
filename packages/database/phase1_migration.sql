-- AlterEnum
BEGIN;
CREATE TYPE "AuditAction_new" AS ENUM ('status_change', 'payout_edit', 'listing_edit', 'admin_override', 'bypass_flagged', 'verification_approved', 'verification_rejected', 'lead_generated', 'lead_premium_unlocked', 'listing_closeout_committed', 'payout_requested', 'payout_settled', 'dispute_initiated', 'dispute_resolved', 'broker_tier_changed', 'identity_verified');
ALTER TABLE "audit_logs" ALTER COLUMN "action" TYPE "AuditAction_new" USING ("action"::text::"AuditAction_new");
ALTER TYPE "AuditAction" RENAME TO "AuditAction_old";
ALTER TYPE "AuditAction_new" RENAME TO "AuditAction";
DROP TYPE "public"."AuditAction_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "LedgerEntryType_new" AS ENUM ('commission_credit', 'payout_debit', 'adjustment', 'dispute_hold', 'dispute_release');
ALTER TABLE "transaction_ledger_entries" ALTER COLUMN "entry_type" TYPE "LedgerEntryType_new" USING ("entry_type"::text::"LedgerEntryType_new");
ALTER TYPE "LedgerEntryType" RENAME TO "LedgerEntryType_old";
ALTER TYPE "LedgerEntryType_new" RENAME TO "LedgerEntryType";
DROP TYPE "public"."LedgerEntryType_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "LegalDocumentType_new" AS ENUM ('owner_authorization', 'lease_agreement', 'title_deed');
ALTER TABLE "legal_documents" ALTER COLUMN "doc_type" TYPE "LegalDocumentType_new" USING ("doc_type"::text::"LegalDocumentType_new");
ALTER TYPE "LegalDocumentType" RENAME TO "LegalDocumentType_old";
ALTER TYPE "LegalDocumentType_new" RENAME TO "LegalDocumentType";
DROP TYPE "public"."LegalDocumentType_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "ListingSource_new" AS ENUM ('owner_self_listed', 'subcity_admin_sourced', 'standard_broker_sourced', 'premium_broker_sourced');
ALTER TABLE "listings" ALTER COLUMN "listing_source" TYPE "ListingSource_new" USING ("listing_source"::text::"ListingSource_new");
ALTER TABLE "listing_transactions" ALTER COLUMN "listing_source" TYPE "ListingSource_new" USING ("listing_source"::text::"ListingSource_new");
ALTER TABLE "commission_settings" ALTER COLUMN "listing_source" TYPE "ListingSource_new" USING ("listing_source"::text::"ListingSource_new");
ALTER TYPE "ListingSource" RENAME TO "ListingSource_old";
ALTER TYPE "ListingSource_new" RENAME TO "ListingSource";
DROP TYPE "public"."ListingSource_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "MediaUploadSource_new" AS ENUM ('company_photographer', 'owner_upload');
ALTER TABLE "listing_media" ALTER COLUMN "upload_source" TYPE "MediaUploadSource_new" USING ("upload_source"::text::"MediaUploadSource_new");
ALTER TYPE "MediaUploadSource" RENAME TO "MediaUploadSource_old";
ALTER TYPE "MediaUploadSource_new" RENAME TO "MediaUploadSource";
DROP TYPE "public"."MediaUploadSource_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "PaymentChannel_new" AS ENUM ('bank_transfer', 'cash');
ALTER TABLE "payments" ALTER COLUMN "channel" TYPE "PaymentChannel_new" USING ("channel"::text::"PaymentChannel_new");
ALTER TYPE "PaymentChannel" RENAME TO "PaymentChannel_old";
ALTER TYPE "PaymentChannel_new" RENAME TO "PaymentChannel";
DROP TYPE "public"."PaymentChannel_old";
COMMIT;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "allow_direct_call" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "prospect_email" TEXT;

-- AlterTable
ALTER TABLE "payout_requests" DROP COLUMN "broker_id",
ADD COLUMN     "payee_id" UUID NOT NULL,
ADD COLUMN     "payout_type" "PayoutType" NOT NULL,
ADD COLUMN     "transaction_id" UUID NOT NULL;

-- AlterTable
ALTER TABLE "profiles" ALTER COLUMN "role" SET DEFAULT 'tenant';

-- AlterTable
ALTER TABLE "showing_requests" DROP COLUMN "assigned_salesperson_id",
DROP COLUMN "details_unlock_at",
DROP COLUMN "details_unlocked",
DROP COLUMN "gps_verified",
DROP COLUMN "gps_verified_at",
DROP COLUMN "listingTransactionId",
DROP COLUMN "meeting_point",
DROP COLUMN "verification_code",
ADD COLUMN     "assigned_subcity_admin_id" UUID,
ADD COLUMN     "lead_id" UUID,
ADD COLUMN     "listing_transaction_id" UUID,
ADD COLUMN     "tenant_note" TEXT;

-- AlterTable
ALTER TABLE "subcity_admin_profiles" ADD COLUMN     "bank_account_name" TEXT,
ADD COLUMN     "bank_account_number" TEXT,
ADD COLUMN     "bank_name" TEXT;

-- AlterTable
ALTER TABLE "system_configuration" ALTER COLUMN "company_commission_percentage" SET NOT NULL,
ALTER COLUMN "anti_leakage_threshold_etb" SET NOT NULL,
ALTER COLUMN "updated_at" SET NOT NULL;

-- AlterTable
ALTER TABLE "transaction_ledger_entries" ADD COLUMN     "note" TEXT;

-- DropTable
DROP TABLE "payment_intents";

-- DropTable
DROP TABLE "salesperson_profiles";

-- DropTable
DROP TABLE "vehicle_metadata";

-- DropEnum
DROP TYPE "AssetCategory";

-- DropEnum
DROP TYPE "LedgerParty";

-- DropEnum
DROP TYPE "SourcingType";

-- DropEnum
DROP TYPE "SubCityEthiopia";

-- DropEnum
DROP TYPE "TransactionStatus";

-- DropEnum
DROP TYPE "WaasStatus";

-- CreateTable
CREATE TABLE "identity_verifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'pending',
    "document_url" TEXT NOT NULL,
    "document_hash" TEXT,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "identity_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_searches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "last_notified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_favorites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "identity_verifications_profile_id_status_idx" ON "identity_verifications"("profile_id", "status");

-- CreateIndex
CREATE INDEX "identity_verifications_status_idx" ON "identity_verifications"("status");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_profile_id_idx" ON "push_subscriptions"("profile_id");

-- CreateIndex
CREATE INDEX "saved_searches_profile_id_idx" ON "saved_searches"("profile_id");

-- CreateIndex
CREATE INDEX "user_favorites_profile_id_idx" ON "user_favorites"("profile_id");

-- CreateIndex
CREATE INDEX "user_favorites_listing_id_idx" ON "user_favorites"("listing_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_favorites_profile_id_listing_id_key" ON "user_favorites"("profile_id", "listing_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_settings_listing_source_key" ON "commission_settings"("listing_source");

-- CreateIndex
CREATE INDEX "in_app_notifications_created_at_idx" ON "in_app_notifications"("created_at");

-- CreateIndex
CREATE INDEX "leads_assigned_subcity_admin_id_idx" ON "leads"("assigned_subcity_admin_id");

-- CreateIndex
CREATE INDEX "lease_contracts_listing_id_is_active_idx" ON "lease_contracts"("listing_id", "is_active");

-- CreateIndex
CREATE INDEX "legal_documents_listing_id_idx" ON "legal_documents"("listing_id");

-- CreateIndex
CREATE INDEX "legal_documents_lease_contract_id_idx" ON "legal_documents"("lease_contract_id");

-- CreateIndex
CREATE INDEX "listings_sub_city_id_status_idx" ON "listings"("sub_city_id", "status");

-- CreateIndex
CREATE INDEX "listings_property_type_purpose_idx" ON "listings"("property_type", "purpose");

-- CreateIndex
CREATE INDEX "listings_last_renewed_at_idx" ON "listings"("last_renewed_at");

-- CreateIndex
CREATE INDEX "listings_is_boosted_status_idx" ON "listings"("is_boosted", "status");

-- CreateIndex
CREATE INDEX "listings_is_demoted_idx" ON "listings"("is_demoted");

-- CreateIndex
CREATE INDEX "payout_requests_payee_id_idx" ON "payout_requests"("payee_id");

-- CreateIndex
CREATE INDEX "payout_requests_transaction_id_idx" ON "payout_requests"("transaction_id");

-- CreateIndex
CREATE INDEX "property_metadata_bedrooms_bathrooms_idx" ON "property_metadata"("bedrooms", "bathrooms");

-- CreateIndex
CREATE INDEX "property_metadata_area_sqm_idx" ON "property_metadata"("area_sqm");

-- CreateIndex
CREATE INDEX "showing_requests_assigned_subcity_admin_id_status_idx" ON "showing_requests"("assigned_subcity_admin_id", "status");

-- RenameForeignKey
ALTER TABLE "city_admin_profiles" RENAME CONSTRAINT "city_admin_profiles_id_fkey" TO "fk_city_admin_profile_id";

-- AddForeignKey
ALTER TABLE "sub_cities" ADD CONSTRAINT "sub_cities_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subcity_admin_profiles" ADD CONSTRAINT "fk_subcity_admin_profile_id" FOREIGN KEY ("id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subcity_admin_profiles" ADD CONSTRAINT "subcity_admin_profiles_assigned_sub_city_id_fkey" FOREIGN KEY ("assigned_sub_city_id") REFERENCES "sub_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_broker_profiles" ADD CONSTRAINT "fk_local_broker_profile_id" FOREIGN KEY ("id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_broker_profiles" ADD CONSTRAINT "local_broker_profiles_primary_sub_city_id_fkey" FOREIGN KEY ("primary_sub_city_id") REFERENCES "sub_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_broker_profiles" ADD CONSTRAINT "fk_local_broker_subcity_admin_id" FOREIGN KEY ("managed_by_subcity_admin_id") REFERENCES "subcity_admin_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_sub_city_id_fkey" FOREIGN KEY ("sub_city_id") REFERENCES "sub_cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "fk_listings_sourcing_admin" FOREIGN KEY ("sourcing_admin_id") REFERENCES "subcity_admin_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity_verifications" ADD CONSTRAINT "identity_verifications_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "fk_lead_assigned_subcity_admin" FOREIGN KEY ("assigned_subcity_admin_id") REFERENCES "subcity_admin_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "showing_requests" ADD CONSTRAINT "fk_showing_subcity_admin" FOREIGN KEY ("assigned_subcity_admin_id") REFERENCES "subcity_admin_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "showing_requests" ADD CONSTRAINT "fk_showing_lead" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "showing_requests" ADD CONSTRAINT "showing_requests_listing_transaction_id_fkey" FOREIGN KEY ("listing_transaction_id") REFERENCES "listing_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_showing_request_id_fkey" FOREIGN KEY ("showing_request_id") REFERENCES "showing_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_requests" ADD CONSTRAINT "fk_payout_payee" FOREIGN KEY ("payee_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_requests" ADD CONSTRAINT "fk_payout_transaction" FOREIGN KEY ("transaction_id") REFERENCES "listing_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lease_contracts" ADD CONSTRAINT "fk_lease_closing_subcity_admin" FOREIGN KEY ("closing_subcity_admin_id") REFERENCES "subcity_admin_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_documents" ADD CONSTRAINT "legal_documents_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_documents" ADD CONSTRAINT "legal_documents_lease_contract_id_fkey" FOREIGN KEY ("lease_contract_id") REFERENCES "lease_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "idx_in_app_notifs_recipient_unread" RENAME TO "in_app_notifications_recipient_id_is_read_idx";

-- RenameIndex
ALTER INDEX "idx_notification_logs_retry" RENAME TO "notification_logs_status_retry_count_idx";

