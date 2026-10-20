-- DropForeignKey
ALTER TABLE "legal_documents" DROP CONSTRAINT "fk_legal_doc_signed_by";

-- DropForeignKey
ALTER TABLE "legal_documents" DROP CONSTRAINT "fk_legal_doc_uploaded_by";

-- DropForeignKey
ALTER TABLE "listing_media" DROP CONSTRAINT "fk_media_uploaded_by";

-- DropForeignKey
ALTER TABLE "ownership_verifications" DROP CONSTRAINT "fk_ownership_reviewed_by";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "fk_payment_paid_by";

-- DropForeignKey
ALTER TABLE "transaction_ledger_entries" DROP CONSTRAINT "fk_ledger_created_by";

-- DropIndex
DROP INDEX "idx_listings_local_broker_id";

-- DropIndex
DROP INDEX "idx_listings_owner_id";

-- DropIndex
DROP INDEX "idx_listings_sourcing_agent_id";

-- DropIndex
DROP INDEX "idx_listings_title_trgm";

-- DropIndex
DROP INDEX "idx_vehicle_metadata_plate_code";
