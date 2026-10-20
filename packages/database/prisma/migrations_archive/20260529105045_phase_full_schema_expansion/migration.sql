/*
  Warnings:

  - You are about to drop the column `sub_city` on the `property_metadata` table. All the data in the column will be lost.
  - Added the required column `listing_source` to the `listings` table without a default value. This is not possible if the table is not empty.
  - Added the required column `sub_city` to the `listings` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "WaasStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "ShowingStatus" AS ENUM ('requested', 'dispatched', 'confirmed', 'completed', 'cancelled', 'bypassed');

-- CreateEnum
CREATE TYPE "TransactionStatus" AS ENUM ('pending', 'commission_claimed', 'paid_out', 'disputed');

-- CreateEnum
CREATE TYPE "SourcingType" AS ENUM ('local_broker', 'salesperson', 'owner_direct');

-- CreateEnum
CREATE TYPE "MediaUploadSource" AS ENUM ('salesperson_mobile', 'company_photographer');

-- CreateEnum
CREATE TYPE "WatermarkStatus" AS ENUM ('pending', 'applied', 'failed');

-- CreateEnum
CREATE TYPE "RenewalStatus" AS ENUM ('upcoming', 'notified', 'renewed', 'lapsed');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('commission_credit', 'payout_debit', 'adjustment', 'dispute_hold', 'dispute_release', 'refund');

-- CreateEnum
CREATE TYPE "LedgerParty" AS ENUM ('platform', 'salesperson', 'local_broker');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('status_change', 'payout_edit', 'listing_edit', 'showing_unlock', 'admin_override', 'waas_approval', 'bypass_flagged', 'verification_approved', 'verification_rejected');

-- CreateEnum
CREATE TYPE "PaymentChannel" AS ENUM ('telebirr', 'bank_transfer', 'cbe_birr', 'chapa', 'santimpay', 'cash');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'confirmed', 'failed', 'refunded');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('sms', 'telegram', 'whatsapp');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('queued', 'sent', 'delivered', 'failed');

-- CreateEnum
CREATE TYPE "LegalDocumentType" AS ENUM ('exclusivity_agreement', 'owner_authorization', 'lease_agreement', 'vehicle_transfer_auth');

-- CreateEnum
CREATE TYPE "ListingSource" AS ENUM ('owner_self_listed', 'salesperson_sourced', 'local_broker_sourced');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('unverified', 'pending', 'verified', 'rejected');

-- DropIndex
DROP INDEX "idx_listings_local_broker_id";

-- DropIndex
DROP INDEX "idx_listings_owner_id";

-- DropIndex
DROP INDEX "idx_listings_sourcing_agent_id";

-- DropIndex
DROP INDEX "idx_listings_title_trgm";

-- DropIndex
DROP INDEX "idx_property_metadata_sub_city";

-- DropIndex
DROP INDEX "idx_vehicle_metadata_plate_code";

-- AlterTable (rename constraint separately — PG cannot mix RENAME CONSTRAINT with ADD COLUMN)
ALTER TABLE "listings" RENAME CONSTRAINT "pk_listings" TO "listings_pkey";
ALTER TABLE "listings"
ADD COLUMN     "archived_at" TIMESTAMPTZ(6),
ADD COLUMN     "deleted_at" TIMESTAMPTZ(6),
ADD COLUMN     "exclusive_agreement_signed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "exclusive_agreement_signed_at" TIMESTAMPTZ(6),
ADD COLUMN     "expires_at" TIMESTAMPTZ(6),
ADD COLUMN     "last_owner_contact_at" TIMESTAMPTZ(6),
ADD COLUMN     "last_verified_at" TIMESTAMPTZ(6),
ADD COLUMN     "lat" DECIMAL(10,7),
ADD COLUMN     "listing_source" "ListingSource" NOT NULL,
ADD COLUMN     "lng" DECIMAL(10,7),
ADD COLUMN     "ownership_verification_status" "VerificationStatus" NOT NULL DEFAULT 'unverified',
ADD COLUMN     "ownership_verified_at" TIMESTAMPTZ(6),
ADD COLUMN     "sub_city" "SubCityEthiopia" NOT NULL;

-- AlterTable
ALTER TABLE "profiles" ADD COLUMN     "deleted_at" TIMESTAMPTZ(6),
ADD COLUMN     "identity_verification_status" "VerificationStatus" NOT NULL DEFAULT 'unverified',
ADD COLUMN     "identity_verified_at" TIMESTAMPTZ(6);

-- AlterTable (rename constraint separately)
ALTER TABLE "property_metadata" RENAME CONSTRAINT "pk_property_metadata" TO "property_metadata_pkey";
ALTER TABLE "property_metadata" DROP COLUMN "sub_city";

-- AlterTable
ALTER TABLE "salesperson_profiles" ADD COLUMN     "waas_status" "WaasStatus" NOT NULL DEFAULT 'pending',
ADD COLUMN     "waas_verified_at" TIMESTAMPTZ(6);

-- AlterTable (rename constraint separately)
ALTER TABLE "vehicle_metadata" RENAME CONSTRAINT "pk_vehicle_metadata" TO "vehicle_metadata_pkey";
ALTER TABLE "vehicle_metadata" ADD COLUMN "libre_verified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ownership_verifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'pending',
    "document_url" TEXT NOT NULL,
    "document_hash" TEXT,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ownership_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_media" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "storage_url" TEXT NOT NULL,
    "watermark_status" "WatermarkStatus" NOT NULL DEFAULT 'pending',
    "watermarked_url" TEXT,
    "upload_source" "MediaUploadSource" NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "showing_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "assigned_salesperson_id" UUID,
    "status" "ShowingStatus" NOT NULL DEFAULT 'requested',
    "meeting_point" TEXT,
    "details_unlock_at" TIMESTAMPTZ(6),
    "details_unlocked" BOOLEAN NOT NULL DEFAULT false,
    "gps_verified" BOOLEAN NOT NULL DEFAULT false,
    "gps_verified_at" TIMESTAMPTZ(6),
    "verification_code" TEXT,
    "owner_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "client_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "is_suspicious_bypass" BOOLEAN NOT NULL DEFAULT false,
    "bypass_note" TEXT,
    "last_client_interaction_at" TIMESTAMPTZ(6),
    "commission_claim_sent_at" TIMESTAMPTZ(6),
    "scheduled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "showing_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "showing_request_id" UUID,
    "closing_agent_id" UUID,
    "local_broker_id" UUID,
    "sourcing_type" "SourcingType" NOT NULL,
    "status" "TransactionStatus" NOT NULL DEFAULT 'pending',
    "gross_commission" DECIMAL(15,2) NOT NULL,
    "platform_share" DECIMAL(15,2) NOT NULL,
    "salesperson_share" DECIMAL(15,2) NOT NULL,
    "local_broker_share" DECIMAL(15,2) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_ledger_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "transaction_id" UUID NOT NULL,
    "entry_type" "LedgerEntryType" NOT NULL,
    "party" "LedgerParty" NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "transaction_id" UUID NOT NULL,
    "channel" "PaymentChannel" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "amount" DECIMAL(15,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'ETB',
    "idempotency_key" TEXT,
    "provider_reference" TEXT,
    "provider_payload" JSONB,
    "paid_by_id" UUID,
    "confirmed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lease_contracts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "closing_agent_id" UUID,
    "lease_start" TIMESTAMPTZ(6) NOT NULL,
    "lease_end" TIMESTAMPTZ(6) NOT NULL,
    "renewal_due_at" TIMESTAMPTZ(6),
    "renewal_notified_at" TIMESTAMPTZ(6),
    "renewal_status" "RenewalStatus" NOT NULL DEFAULT 'upcoming',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lease_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "action" "AuditAction" NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "actor_id" UUID,
    "old_value" JSONB,
    "new_value" JSONB,
    "ip_address" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "channel" "NotificationChannel" NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'queued',
    "recipient" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "entity_type" TEXT,
    "entity_id" UUID,
    "provider_message_id" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "failed_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "doc_type" "LegalDocumentType" NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "storage_url" TEXT NOT NULL,
    "file_hash" TEXT,
    "signed_by_id" UUID,
    "signed_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ownership_verifications_listing_id_status_idx" ON "ownership_verifications"("listing_id", "status");

-- CreateIndex
CREATE INDEX "ownership_verifications_status_idx" ON "ownership_verifications"("status");

-- CreateIndex
CREATE INDEX "listing_media_listing_id_idx" ON "listing_media"("listing_id");

-- CreateIndex
CREATE INDEX "showing_requests_listing_id_status_idx" ON "showing_requests"("listing_id", "status");

-- CreateIndex
CREATE INDEX "showing_requests_assigned_salesperson_id_status_idx" ON "showing_requests"("assigned_salesperson_id", "status");

-- CreateIndex
CREATE INDEX "showing_requests_last_client_interaction_at_idx" ON "showing_requests"("last_client_interaction_at");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_listing_id_key" ON "transactions"("listing_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_showing_request_id_key" ON "transactions"("showing_request_id");

-- CreateIndex
CREATE INDEX "transactions_status_idx" ON "transactions"("status");

-- CreateIndex
CREATE INDEX "transactions_closing_agent_id_idx" ON "transactions"("closing_agent_id");

-- CreateIndex
CREATE INDEX "transaction_ledger_entries_transaction_id_idx" ON "transaction_ledger_entries"("transaction_id");

-- CreateIndex
CREATE INDEX "transaction_ledger_entries_party_entry_type_idx" ON "transaction_ledger_entries"("party", "entry_type");

-- CreateIndex
CREATE UNIQUE INDEX "uq_payments_idempotency_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "payments_transaction_id_idx" ON "payments"("transaction_id");

-- CreateIndex
CREATE INDEX "payments_status_idx" ON "payments"("status");

-- CreateIndex
CREATE INDEX "payments_provider_reference_idx" ON "payments"("provider_reference");

-- CreateIndex
CREATE UNIQUE INDEX "lease_contracts_listing_id_key" ON "lease_contracts"("listing_id");

-- CreateIndex
CREATE INDEX "lease_contracts_renewal_due_at_renewal_status_idx" ON "lease_contracts"("renewal_due_at", "renewal_status");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_idx" ON "audit_logs"("actor_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "notification_logs_entity_type_entity_id_idx" ON "notification_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "notification_logs_status_channel_idx" ON "notification_logs"("status", "channel");

-- CreateIndex
CREATE INDEX "notification_logs_recipient_idx" ON "notification_logs"("recipient");

-- CreateIndex
CREATE INDEX "legal_documents_entity_type_entity_id_idx" ON "legal_documents"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "legal_documents_doc_type_idx" ON "legal_documents"("doc_type");

-- CreateIndex
CREATE INDEX "legal_documents_expires_at_idx" ON "legal_documents"("expires_at");

-- CreateIndex
CREATE INDEX "listings_status_listing_tier_idx" ON "listings"("status", "listing_tier");

-- CreateIndex
CREATE INDEX "listings_sub_city_status_idx" ON "listings"("sub_city", "status");

-- CreateIndex
CREATE INDEX "listings_expires_at_idx" ON "listings"("expires_at");

-- CreateIndex
CREATE INDEX "listings_listing_source_idx" ON "listings"("listing_source");

-- CreateIndex
CREATE INDEX "listings_ownership_verification_status_idx" ON "listings"("ownership_verification_status");

-- CreateIndex
CREATE INDEX "listings_deleted_at_idx" ON "listings"("deleted_at");

-- CreateIndex
CREATE INDEX "listings_archived_at_idx" ON "listings"("archived_at");

-- CreateIndex
CREATE INDEX "listings_lat_lng_idx" ON "listings"("lat", "lng");

-- CreateIndex
CREATE INDEX "profiles_deleted_at_idx" ON "profiles"("deleted_at");

-- RenameForeignKey
ALTER TABLE "local_broker_profiles" RENAME CONSTRAINT "fk_local_broker_profiles_salesperson_id" TO "fk_local_broker_salesperson_id";

-- RenameForeignKey
ALTER TABLE "salesperson_profiles" RENAME CONSTRAINT "fk_salesperson_profiles_profile_id" TO "fk_salesperson_profile_id";

-- AddForeignKey
ALTER TABLE "ownership_verifications" ADD CONSTRAINT "fk_ownership_verification_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_media" ADD CONSTRAINT "fk_listing_media_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "showing_requests" ADD CONSTRAINT "fk_showing_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "showing_requests" ADD CONSTRAINT "fk_showing_client" FOREIGN KEY ("client_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "showing_requests" ADD CONSTRAINT "fk_showing_salesperson" FOREIGN KEY ("assigned_salesperson_id") REFERENCES "salesperson_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "fk_transaction_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "fk_transaction_showing" FOREIGN KEY ("showing_request_id") REFERENCES "showing_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "fk_transaction_closing_agent" FOREIGN KEY ("closing_agent_id") REFERENCES "salesperson_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "fk_transaction_local_broker" FOREIGN KEY ("local_broker_id") REFERENCES "local_broker_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_ledger_entries" ADD CONSTRAINT "fk_ledger_transaction" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "fk_payment_transaction" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lease_contracts" ADD CONSTRAINT "fk_lease_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lease_contracts" ADD CONSTRAINT "fk_lease_closing_agent" FOREIGN KEY ("closing_agent_id") REFERENCES "salesperson_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ==============================================================================
-- PHASE 1.1.3 (UPDATED): updated_at TRIGGERS FOR NEW TABLES
-- The base trigger function already exists from the init migration.
-- ==============================================================================
CREATE TRIGGER tr_showing_requests_set_updated_at BEFORE UPDATE ON public.showing_requests FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_transactions_set_updated_at BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_payments_set_updated_at BEFORE UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_lease_contracts_set_updated_at BEFORE UPDATE ON public.lease_contracts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ==============================================================================
-- PHASE 1.1.4 (RESTORE): RE-CREATE INDEXES THAT PRISMA DROPPED
-- Prisma dropped our custom indexes because they weren't in schema.prisma.
-- ==============================================================================
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_listings_title_trgm ON public.listings USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_listings_owner_id ON public.listings (owner_id);
CREATE INDEX IF NOT EXISTS idx_listings_sourcing_agent_id ON public.listings (sourcing_agent_id);
CREATE INDEX IF NOT EXISTS idx_listings_local_broker_id ON public.listings (local_broker_id);
CREATE INDEX IF NOT EXISTS idx_listings_active_category_price ON public.listings (category, price DESC) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_vehicle_metadata_plate_code ON public.vehicle_metadata (plate_code);

-- ==============================================================================
-- MIGRATION NOTES: CHECK CONSTRAINTS
-- ==============================================================================
-- Listing source integrity
ALTER TABLE public.listings ADD CONSTRAINT chk_local_broker_sourced_has_broker CHECK (listing_source != 'local_broker_sourced' OR local_broker_id IS NOT NULL);
ALTER TABLE public.listings ADD CONSTRAINT chk_owner_self_listed_no_broker CHECK (listing_source != 'owner_self_listed' OR local_broker_id IS NULL);

-- Ledger sign constraint
ALTER TABLE public.transaction_ledger_entries ADD CONSTRAINT chk_ledger_amount_sign CHECK (amount > 0 OR entry_type IN ('payout_debit', 'refund', 'adjustment'));

-- Payment amount positive
ALTER TABLE public.payments ADD CONSTRAINT chk_payment_amount_positive CHECK (amount > 0);

-- ==============================================================================
-- MIGRATION NOTES: MANUAL FOREIGN KEYS (not managed by Prisma)
-- ==============================================================================
ALTER TABLE public.transaction_ledger_entries ADD CONSTRAINT fk_ledger_created_by FOREIGN KEY (created_by) REFERENCES public.profiles(id);
ALTER TABLE public.payments ADD CONSTRAINT fk_payment_paid_by FOREIGN KEY (paid_by_id) REFERENCES public.profiles(id);
ALTER TABLE public.legal_documents ADD CONSTRAINT fk_legal_doc_signed_by FOREIGN KEY (signed_by_id) REFERENCES public.profiles(id);
ALTER TABLE public.legal_documents ADD CONSTRAINT fk_legal_doc_uploaded_by FOREIGN KEY (uploaded_by_id) REFERENCES public.profiles(id);
ALTER TABLE public.ownership_verifications ADD CONSTRAINT fk_ownership_reviewed_by FOREIGN KEY (reviewed_by_id) REFERENCES public.profiles(id);
ALTER TABLE public.listing_media ADD CONSTRAINT fk_media_uploaded_by FOREIGN KEY (uploaded_by_id) REFERENCES public.profiles(id);

-- Auth FK (profiles → auth.users) — MOVED to supabase_only.sql
-- Cannot run in Prisma migration because shadow DB has no auth schema.

-- ==============================================================================
-- PHASE 1.1.5: COMPLIANCE AUDIT TRIGGER
-- ==============================================================================
DROP FUNCTION IF EXISTS public.fn_log_system_mutation() CASCADE;

CREATE OR REPLACE FUNCTION public.fn_log_system_mutation()
RETURNS TRIGGER AS $$
DECLARE
    v_actor_id uuid := NULL;
    v_claims jsonb;
    v_sub text;
    v_action text;
BEGIN
    -- Actor extraction from Supabase JWT
    BEGIN
        v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
        IF v_claims IS NOT NULL THEN
            v_sub := v_claims->>'sub';
            IF v_sub IS NOT NULL THEN
                v_actor_id := v_sub::uuid;
            END IF;
        END IF;
    EXCEPTION WHEN OTHERS THEN
        v_actor_id := NULL;
    END;

    -- Action mapping
    IF TG_TABLE_NAME = 'listings' THEN
        IF OLD.status IS DISTINCT FROM NEW.status THEN
            v_action := 'status_change';
        ELSE
            v_action := 'listing_edit';
        END IF;
    ELSIF TG_TABLE_NAME = 'transactions' THEN
        v_action := 'payout_edit';
    ELSIF TG_TABLE_NAME = 'showing_requests' THEN
        IF OLD.status IS DISTINCT FROM NEW.status THEN
            v_action := 'status_change';
        ELSIF OLD.details_unlocked IS DISTINCT FROM NEW.details_unlocked THEN
            v_action := 'showing_unlock';
        ELSE
            v_action := 'status_change';
        END IF;
    ELSE
        v_action := 'admin_override';
    END IF;

    INSERT INTO public.audit_logs (id, action, entity_type, entity_id, actor_id, old_value, new_value, created_at)
    VALUES (gen_random_uuid(), v_action::public."AuditAction", TG_TABLE_NAME, NEW.id, v_actor_id, to_jsonb(OLD), to_jsonb(NEW), now());

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Audit trigger bindings
DROP TRIGGER IF EXISTS trg_audit_listings_update ON public.listings;
CREATE TRIGGER trg_audit_listings_update AFTER UPDATE ON public.listings FOR EACH ROW EXECUTE FUNCTION public.fn_log_system_mutation();

DROP TRIGGER IF EXISTS trg_audit_showings_update ON public.showing_requests;
CREATE TRIGGER trg_audit_showings_update AFTER UPDATE ON public.showing_requests FOR EACH ROW EXECUTE FUNCTION public.fn_log_system_mutation();

DROP TRIGGER IF EXISTS trg_audit_transactions_update ON public.transactions;
CREATE TRIGGER trg_audit_transactions_update AFTER UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.fn_log_system_mutation();

-- ==============================================================================
-- PHASE 1.2.1: SECURITY CONTEXT HELPERS & ROW LEVEL SECURITY
-- MOVED to prisma/supabase_only.sql — must be run directly against
-- the Supabase database because these reference auth.uid() which does
-- not exist in Prisma's shadow database.
-- ==============================================================================
