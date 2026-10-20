-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('admin', 'salesperson', 'local_broker', 'client');

-- CreateEnum
CREATE TYPE "AssetCategory" AS ENUM ('real_estate', 'vehicle');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('draft', 'active', 'pending_verification', 'expired', 'closed');

-- CreateEnum
CREATE TYPE "ListingTier" AS ENUM ('tier_1_free', 'tier_2_premium');

-- CreateEnum
CREATE TYPE "SubCityEthiopia" AS ENUM ('bole', 'yeka', 'kirkos', 'lideta', 'nifas_silk_lafto', 'kolfe_keranio', 'gullele', 'arada', 'akaki_kality', 'lemi_kura');

-- CreateTable
CREATE TABLE "profiles" (
    "id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone_number" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'client',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salesperson_profiles" (
    "id" UUID NOT NULL,
    "assigned_sub_city" "SubCityEthiopia" NOT NULL,
    "guarantor_name" TEXT NOT NULL,
    "guarantor_id_url" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salesperson_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "local_broker_profiles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "full_name" TEXT NOT NULL,
    "phone_number" TEXT NOT NULL,
    "primary_sub_city" "SubCityEthiopia" NOT NULL,
    "managed_by_salesperson_id" UUID NOT NULL,
    "performance_rating" DECIMAL(3,2) NOT NULL DEFAULT 5.00,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "local_broker_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" TEXT NOT NULL,
    "description" TEXT,
    "price" DECIMAL(15,2) NOT NULL,
    "category" "AssetCategory" NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'draft',
    "listing_tier" "ListingTier" NOT NULL DEFAULT 'tier_1_free',
    "owner_id" UUID NOT NULL,
    "sourcing_agent_id" UUID,
    "local_broker_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "property_metadata" (
    "id" UUID NOT NULL,
    "sub_city" "SubCityEthiopia" NOT NULL,
    "karta_id" TEXT,
    "floor_count" INTEGER NOT NULL DEFAULT 0,
    "is_furnished" BOOLEAN NOT NULL DEFAULT false,
    "utilities_status" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_metadata_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_metadata" (
    "id" UUID NOT NULL,
    "libre_id" TEXT,
    "engine_cc" INTEGER NOT NULL,
    "transmission" TEXT NOT NULL,
    "plate_code" TEXT NOT NULL,
    "manufacture_year" INTEGER NOT NULL,
    "mileage" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_metadata_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_profiles_phone_number" ON "profiles"("phone_number");

-- CreateIndex
CREATE UNIQUE INDEX "uq_local_broker_profiles_phone_number" ON "local_broker_profiles"("phone_number");

-- AddForeignKey
ALTER TABLE "salesperson_profiles" ADD CONSTRAINT "fk_salesperson_profiles_profile_id" FOREIGN KEY ("id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_broker_profiles" ADD CONSTRAINT "fk_local_broker_profiles_salesperson_id" FOREIGN KEY ("managed_by_salesperson_id") REFERENCES "salesperson_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "fk_listings_owner" FOREIGN KEY ("owner_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "fk_listings_sourcing_agent" FOREIGN KEY ("sourcing_agent_id") REFERENCES "salesperson_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "fk_listings_local_broker" FOREIGN KEY ("local_broker_id") REFERENCES "local_broker_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_metadata" ADD CONSTRAINT "fk_property_metadata_listing" FOREIGN KEY ("id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_metadata" ADD CONSTRAINT "fk_vehicle_metadata_listing" FOREIGN KEY ("id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ==============================================================================
-- PHASE 1.1.1 & 1.1.2: UPDATED_AT TRIGGERS
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER tr_profiles_set_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_salesperson_profiles_set_updated_at BEFORE UPDATE ON public.salesperson_profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_local_broker_profiles_set_updated_at BEFORE UPDATE ON public.local_broker_profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_listings_set_updated_at BEFORE UPDATE ON public.listings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_property_metadata_set_updated_at BEFORE UPDATE ON public.property_metadata FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER tr_vehicle_metadata_set_updated_at BEFORE UPDATE ON public.vehicle_metadata FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ==============================================================================
-- PHASE 1.1.2: DOMAIN CONSTRAINTS & PK RENAMING
-- ==============================================================================
ALTER INDEX IF EXISTS listings_pkey RENAME TO pk_listings;
ALTER INDEX IF EXISTS property_metadata_pkey RENAME TO pk_property_metadata;
ALTER INDEX IF EXISTS vehicle_metadata_pkey RENAME TO pk_vehicle_metadata;

ALTER TABLE public.listings ADD CONSTRAINT chk_listings_price CHECK (price > 0.00);
ALTER TABLE public.property_metadata ADD CONSTRAINT chk_property_floor_count CHECK (floor_count >= 0);
ALTER TABLE public.vehicle_metadata ADD CONSTRAINT chk_vehicle_engine_cc CHECK (engine_cc > 0);
ALTER TABLE public.vehicle_metadata ADD CONSTRAINT chk_vehicle_transmission CHECK (transmission IN ('manual', 'automatic'));
ALTER TABLE public.vehicle_metadata ADD CONSTRAINT chk_vehicle_manufacture_year CHECK (manufacture_year BETWEEN 1950 AND 2030);
ALTER TABLE public.vehicle_metadata ADD CONSTRAINT chk_vehicle_mileage CHECK (mileage >= 0);

-- ==============================================================================
-- PHASE 1.1.3: AUTOMATED PRICING GATE & STATUS SAFEGUARD
-- ==============================================================================
DROP TRIGGER IF EXISTS trg_listings_tier_evaluation ON public.listings;
DROP FUNCTION IF EXISTS public.fn_evaluate_listing_tier();

CREATE OR REPLACE FUNCTION public.fn_evaluate_listing_tier()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.category = 'real_estate' THEN
        IF NEW.price > 50000.00 THEN NEW.listing_tier := 'tier_2_premium'; ELSE NEW.listing_tier := 'tier_1_free'; END IF;
    ELSIF NEW.category = 'vehicle' THEN
        IF NEW.price > 800000.00 THEN NEW.listing_tier := 'tier_2_premium'; ELSE NEW.listing_tier := 'tier_1_free'; END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_listings_tier_evaluation BEFORE INSERT OR UPDATE ON public.listings FOR EACH ROW EXECUTE FUNCTION public.fn_evaluate_listing_tier();

DROP TRIGGER IF EXISTS trg_listings_status_activation_guard ON public.listings;
DROP FUNCTION IF EXISTS public.fn_enforce_listing_metadata_guard();

CREATE OR REPLACE FUNCTION public.fn_enforce_listing_metadata_guard()
RETURNS TRIGGER AS $$
DECLARE
    metadata_exists BOOLEAN;
BEGIN
    IF NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active' THEN
        IF NEW.category = 'real_estate' THEN
            SELECT EXISTS (SELECT 1 FROM public.property_metadata WHERE id = NEW.id) INTO metadata_exists;
            IF NOT metadata_exists THEN RAISE EXCEPTION 'Cannot activate listing: Real Estate metadata is missing.'; END IF;
        ELSIF NEW.category = 'vehicle' THEN
            SELECT EXISTS (SELECT 1 FROM public.vehicle_metadata WHERE id = NEW.id) INTO metadata_exists;
            IF NOT metadata_exists THEN RAISE EXCEPTION 'Cannot activate listing: Vehicle metadata is missing.'; END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_listings_status_activation_guard BEFORE UPDATE ON public.listings FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_listing_metadata_guard();

-- ==============================================================================
-- PHASE 1.1.4: PERFORMANCE OPTIMIZATION LAYER
-- ==============================================================================
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_listings_title_trgm ON public.listings USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_listings_owner_id ON public.listings (owner_id);
CREATE INDEX IF NOT EXISTS idx_listings_sourcing_agent_id ON public.listings (sourcing_agent_id);
CREATE INDEX IF NOT EXISTS idx_listings_local_broker_id ON public.listings (local_broker_id);
CREATE INDEX IF NOT EXISTS idx_listings_active_category_price ON public.listings (category, price DESC) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_property_metadata_sub_city ON public.property_metadata (sub_city);
CREATE INDEX IF NOT EXISTS idx_vehicle_metadata_plate_code ON public.vehicle_metadata (plate_code);
