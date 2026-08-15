-- Phase 2 (offer/showing/closing remediation) — Agreement Code control system (§9).
--
-- Two new stateful entities, distinct from the existing generic legal_documents
-- table and the printable (non-persisted) AgreementDocument.tsx view:
--
--   AgreementCodeBatch / AgreementCode — pre-issued serial inventory. issued →
--   allocated_to_actor → consumed_on_deal | voided. Consumption is validated
--   and performed by the close-flow RPC/action (both partner-app and portal),
--   never by hand-editing the row.
--
--   Agreement / AgreementEvent — the signed-paper record. draft → filled →
--   tenant_signed → owner_signed → photo_uploaded → verified. `verified` is
--   set by the retargeted finance.ts verifyDeal, atomically with
--   listing_transactions.verification_status → 'verified' (see that file for
--   the merged-gate rationale) — this migration does not touch that table.
--
-- Written exclusively via server actions / SECURITY DEFINER RPCs (mirrors the
-- offers/offer_events pattern) — RLS enabled, no policies.

CREATE TYPE "public"."AgreementCodeStatus" AS ENUM ('issued', 'allocated_to_actor', 'consumed_on_deal', 'voided');
CREATE TYPE "public"."AgreementStatus" AS ENUM ('draft', 'filled', 'tenant_signed', 'owner_signed', 'photo_uploaded', 'verified');
CREATE TYPE "public"."AgreementEventType" AS ENUM ('drafted', 'filled', 'contact_exchanged', 'tenant_signed', 'owner_signed', 'photo_uploaded', 'code_consumed', 'verified');

-- Evidentiary photo of the signed paper (showing the code). Added, not consumed,
-- by this migration — safe in the same transaction as the CREATE TYPE above.
ALTER TYPE "public"."LegalDocumentType" ADD VALUE 'signed_agreement_photo';

CREATE TABLE "public"."agreement_code_batches" (
  "id"           UUID NOT NULL DEFAULT gen_random_uuid(),
  "city_id"      UUID NOT NULL,
  "prefix"       TEXT NOT NULL,
  "quantity"     INTEGER NOT NULL,
  "issued_by_id" UUID NOT NULL,
  "issued_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "note"         TEXT,
  CONSTRAINT "agreement_code_batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."agreement_codes" (
  "id"              UUID NOT NULL DEFAULT gen_random_uuid(),
  "batch_id"        UUID NOT NULL,
  "serial_number"   TEXT NOT NULL,
  "status"          "public"."AgreementCodeStatus" NOT NULL DEFAULT 'issued',
  "allocated_to_id" UUID,
  "allocated_at"    TIMESTAMPTZ(6),
  "agreement_id"    UUID,
  "consumed_at"     TIMESTAMPTZ(6),
  "voided_at"       TIMESTAMPTZ(6),
  "voided_by_id"    UUID,
  "void_reason"     TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "agreement_codes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."agreements" (
  "id"                  UUID NOT NULL DEFAULT gen_random_uuid(),
  "listing_id"          UUID NOT NULL,
  "showing_request_id"  UUID,
  "lead_id"             UUID,
  "status"              "public"."AgreementStatus" NOT NULL DEFAULT 'draft',
  "filled_by_id"        UUID,
  "owner_name"          TEXT,
  "owner_phone"         TEXT,
  "tenant_name"         TEXT,
  "tenant_phone"        TEXT,
  "agreed_amount"       DECIMAL(15,2),
  "lease_period_months" INTEGER,
  "other_terms"         TEXT,
  "tenant_signed_at"    TIMESTAMPTZ(6),
  "owner_signed_at"     TIMESTAMPTZ(6),
  "photo_document_id"   UUID,
  "device_filled_at"    TIMESTAMPTZ(6),
  "fill_lat"            DECIMAL(10,7),
  "fill_lng"            DECIMAL(10,7),
  "client_draft_id"     TEXT,
  "transaction_id"      UUID,
  "verified_at"         TIMESTAMPTZ(6),
  "verified_by_id"      UUID,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"          TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "agreements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."agreement_events" (
  "id"           UUID NOT NULL DEFAULT gen_random_uuid(),
  "agreement_id" UUID NOT NULL,
  "actor_id"     UUID NOT NULL,
  "actor_role"   "public"."UserRole" NOT NULL,
  "type"         "public"."AgreementEventType" NOT NULL,
  "occurred_at"  TIMESTAMPTZ(6) NOT NULL,
  "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "agreement_events_pkey" PRIMARY KEY ("id")
);

-- Unique constraints
CREATE UNIQUE INDEX "agreement_codes_serial_number_key" ON "public"."agreement_codes" ("serial_number");
CREATE UNIQUE INDEX "agreement_codes_agreement_id_key" ON "public"."agreement_codes" ("agreement_id");
CREATE UNIQUE INDEX "agreements_photo_document_id_key" ON "public"."agreements" ("photo_document_id");
CREATE UNIQUE INDEX "agreements_client_draft_id_key" ON "public"."agreements" ("client_draft_id");
CREATE UNIQUE INDEX "agreements_transaction_id_key" ON "public"."agreements" ("transaction_id");

-- Indexes
CREATE INDEX "agreement_code_batches_city_id_idx" ON "public"."agreement_code_batches" ("city_id");
CREATE INDEX "agreement_codes_batch_id_idx" ON "public"."agreement_codes" ("batch_id");
CREATE INDEX "agreement_codes_status_idx" ON "public"."agreement_codes" ("status");
CREATE INDEX "agreement_codes_allocated_to_id_status_idx" ON "public"."agreement_codes" ("allocated_to_id", "status");
CREATE INDEX "agreements_listing_id_status_idx" ON "public"."agreements" ("listing_id", "status");
CREATE INDEX "agreements_showing_request_id_idx" ON "public"."agreements" ("showing_request_id");
CREATE INDEX "agreements_status_idx" ON "public"."agreements" ("status");
CREATE INDEX "agreement_events_agreement_id_idx" ON "public"."agreement_events" ("agreement_id");

-- Foreign keys
ALTER TABLE "public"."agreement_code_batches"
  ADD CONSTRAINT "fk_agreement_code_batch_city" FOREIGN KEY ("city_id") REFERENCES "public"."cities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."agreement_code_batches"
  ADD CONSTRAINT "fk_agreement_code_batch_issuer" FOREIGN KEY ("issued_by_id") REFERENCES "public"."profiles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."agreement_codes"
  ADD CONSTRAINT "fk_agreement_code_batch" FOREIGN KEY ("batch_id") REFERENCES "public"."agreement_code_batches" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."agreement_codes"
  ADD CONSTRAINT "fk_agreement_code_allocatee" FOREIGN KEY ("allocated_to_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."agreement_codes"
  ADD CONSTRAINT "fk_agreement_code_agreement" FOREIGN KEY ("agreement_id") REFERENCES "public"."agreements" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."agreement_codes"
  ADD CONSTRAINT "fk_agreement_code_voider" FOREIGN KEY ("voided_by_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."agreements"
  ADD CONSTRAINT "fk_agreement_listing" FOREIGN KEY ("listing_id") REFERENCES "public"."listings" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."agreements"
  ADD CONSTRAINT "fk_agreement_showing" FOREIGN KEY ("showing_request_id") REFERENCES "public"."showing_requests" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."agreements"
  ADD CONSTRAINT "fk_agreement_lead" FOREIGN KEY ("lead_id") REFERENCES "public"."leads" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."agreements"
  ADD CONSTRAINT "fk_agreement_filled_by" FOREIGN KEY ("filled_by_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."agreements"
  ADD CONSTRAINT "fk_agreement_photo_document" FOREIGN KEY ("photo_document_id") REFERENCES "public"."legal_documents" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."agreements"
  ADD CONSTRAINT "fk_agreement_transaction" FOREIGN KEY ("transaction_id") REFERENCES "public"."listing_transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."agreements"
  ADD CONSTRAINT "fk_agreement_verified_by" FOREIGN KEY ("verified_by_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."agreement_events"
  ADD CONSTRAINT "fk_agreement_event_agreement" FOREIGN KEY ("agreement_id") REFERENCES "public"."agreements" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."agreement_events"
  ADD CONSTRAINT "fk_agreement_event_actor" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."agreement_code_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."agreement_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."agreements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."agreement_events" ENABLE ROW LEVEL SECURITY;
