/*
  Warnings:

  - You are about to drop the column `created_by` on the `transaction_ledger_entries` table. All the data in the column will be lost.
  - You are about to drop the column `note` on the `transaction_ledger_entries` table. All the data in the column will be lost.
  - You are about to drop the column `party` on the `transaction_ledger_entries` table. All the data in the column will be lost.
  - You are about to drop the `transactions` table. If the table is not empty, all the data it contains will be lost.
  - Added the required column `recipient_id` to the `transaction_ledger_entries` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('new', 'unlocked', 'contacted', 'converted', 'archived');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('pending', 'approved', 'rejected', 'settled');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'lead_generated';
ALTER TYPE "AuditAction" ADD VALUE 'lead_premium_unlocked';
ALTER TYPE "AuditAction" ADD VALUE 'listing_closeout_committed';
ALTER TYPE "AuditAction" ADD VALUE 'payout_requested';
ALTER TYPE "AuditAction" ADD VALUE 'payout_settled';

-- AlterEnum
ALTER TYPE "MediaUploadSource" ADD VALUE 'owner_upload';

-- DropForeignKey
ALTER TABLE "listings" DROP CONSTRAINT "fk_listings_owner";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "fk_payment_transaction";

-- DropForeignKey
ALTER TABLE "transaction_ledger_entries" DROP CONSTRAINT "fk_ledger_transaction";

-- DropForeignKey
ALTER TABLE "transactions" DROP CONSTRAINT "fk_transaction_closing_agent";

-- DropForeignKey
ALTER TABLE "transactions" DROP CONSTRAINT "fk_transaction_listing";

-- DropForeignKey
ALTER TABLE "transactions" DROP CONSTRAINT "fk_transaction_local_broker";

-- DropForeignKey
ALTER TABLE "transactions" DROP CONSTRAINT "fk_transaction_showing";

-- DropIndex
DROP INDEX "transaction_ledger_entries_party_entry_type_idx";

-- AlterTable
ALTER TABLE "listings" ADD COLUMN     "activated_at" TIMESTAMPTZ(6),
ADD COLUMN     "is_public" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "search_vector_tokens" TEXT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "local_broker_profiles" ADD COLUMN     "compliance_flag" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "property_metadata" ADD COLUMN     "woreda" TEXT;

-- AlterTable
ALTER TABLE "showing_requests" ADD COLUMN     "listingTransactionId" UUID;

-- AlterTable
ALTER TABLE "transaction_ledger_entries" DROP COLUMN "created_by",
DROP COLUMN "note",
DROP COLUMN "party",
ADD COLUMN     "recipient_id" UUID NOT NULL,
ALTER COLUMN "transaction_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "vehicle_metadata" ADD COLUMN     "chassis_number" TEXT;

-- DropTable
DROP TABLE "transactions";

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "prospect_name" TEXT NOT NULL,
    "prospect_contact" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "authenticated_prospect_id" UUID,
    "recipient_id" UUID NOT NULL,
    "status" "LeadStatus" NOT NULL DEFAULT 'new',
    "unlocked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "closing_price" DECIMAL(15,2) NOT NULL,
    "closed_at" TIMESTAMPTZ(6) NOT NULL,
    "executed_by_id" UUID NOT NULL,

    CONSTRAINT "listing_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "broker_id" UUID NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'pending',
    "bank_reference_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "resolved_by_id" UUID,

    CONSTRAINT "payout_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "in_app_notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "recipient_id" UUID NOT NULL,
    "template_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "in_app_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sourcing_type" "SourcingType" NOT NULL,
    "broker_share_percentage" DECIMAL(5,2) NOT NULL,
    "agent_share_percentage" DECIMAL(5,2) NOT NULL,
    "platform_share_percentage" DECIMAL(5,2) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID NOT NULL,

    CONSTRAINT "commission_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_intents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tx_ref" TEXT NOT NULL,
    "listing_id" UUID NOT NULL,
    "provider" "PaymentChannel" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "amount" DECIMAL(15,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_intents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leads_listing_id_created_at_idx" ON "leads"("listing_id", "created_at");

-- CreateIndex
CREATE INDEX "leads_recipient_id_idx" ON "leads"("recipient_id");

-- CreateIndex
CREATE INDEX "leads_prospect_contact_idx" ON "leads"("prospect_contact");

-- CreateIndex
CREATE UNIQUE INDEX "listing_transactions_listing_id_key" ON "listing_transactions"("listing_id");

-- CreateIndex
CREATE INDEX "payout_requests_broker_id_idx" ON "payout_requests"("broker_id");

-- CreateIndex
CREATE INDEX "payout_requests_status_idx" ON "payout_requests"("status");

-- CreateIndex
CREATE INDEX "in_app_notifications_recipient_id_idx" ON "in_app_notifications"("recipient_id");

-- CreateIndex
CREATE INDEX "in_app_notifications_is_read_idx" ON "in_app_notifications"("is_read");

-- CreateIndex
CREATE UNIQUE INDEX "commission_settings_sourcing_type_key" ON "commission_settings"("sourcing_type");

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_tx_ref_key" ON "payment_intents"("tx_ref");

-- CreateIndex
CREATE INDEX "payment_intents_tx_ref_idx" ON "payment_intents"("tx_ref");

-- CreateIndex
CREATE INDEX "payment_intents_listing_id_idx" ON "payment_intents"("listing_id");

-- CreateIndex
CREATE INDEX "listings_is_public_status_idx" ON "listings"("is_public", "status");

-- CreateIndex
CREATE INDEX "listings_activated_at_idx" ON "listings"("activated_at");

-- CreateIndex
CREATE INDEX "listings_last_owner_contact_at_idx" ON "listings"("last_owner_contact_at");

-- CreateIndex
CREATE INDEX "transaction_ledger_entries_recipient_id_idx" ON "transaction_ledger_entries"("recipient_id");

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "fk_listings_owner" FOREIGN KEY ("owner_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "fk_lead_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "showing_requests" ADD CONSTRAINT "showing_requests_listingTransactionId_fkey" FOREIGN KEY ("listingTransactionId") REFERENCES "listing_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_transactions" ADD CONSTRAINT "fk_listing_transaction_listing" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_transactions" ADD CONSTRAINT "fk_listing_transaction_executor" FOREIGN KEY ("executed_by_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_ledger_entries" ADD CONSTRAINT "fk_ledger_transaction" FOREIGN KEY ("transaction_id") REFERENCES "listing_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_ledger_entries" ADD CONSTRAINT "fk_ledger_recipient" FOREIGN KEY ("recipient_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "fk_payment_transaction" FOREIGN KEY ("transaction_id") REFERENCES "listing_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_requests" ADD CONSTRAINT "fk_payout_broker" FOREIGN KEY ("broker_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_requests" ADD CONSTRAINT "fk_payout_resolver" FOREIGN KEY ("resolved_by_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_settings" ADD CONSTRAINT "commission_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
