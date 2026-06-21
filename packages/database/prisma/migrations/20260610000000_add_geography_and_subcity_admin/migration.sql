-- Migration: add_geography_and_subcity_admin
-- Creates the cities, sub_cities, and subcity_admin_profiles tables
-- and updates local_broker_profiles to reference them.

-- 1. Cities
CREATE TABLE IF NOT EXISTS "cities" (
    "id"         UUID         NOT NULL DEFAULT gen_random_uuid(),
    "name"       TEXT         NOT NULL,
    "created_at" TIMESTAMPTZ  NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT "cities_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "cities_name_key" ON "cities"("name");

-- 2. Sub-cities
CREATE TABLE IF NOT EXISTS "sub_cities" (
    "id"         UUID        NOT NULL DEFAULT gen_random_uuid(),
    "city_id"    UUID        NOT NULL,
    "name"       TEXT        NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "sub_cities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sub_cities_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS "sub_cities_city_id_name_key" ON "sub_cities"("city_id", "name");

-- 3. SubCity Admin Profiles
CREATE TABLE IF NOT EXISTS "subcity_admin_profiles" (
    "id"                   UUID        NOT NULL,
    "assigned_sub_city_id" UUID        NOT NULL,
    "subcity_phone_number" TEXT,
    "is_active"            BOOLEAN     NOT NULL DEFAULT true,
    "created_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "subcity_admin_profiles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fk_subcity_admin_profile_id"
        FOREIGN KEY ("id") REFERENCES "profiles"("id") ON DELETE CASCADE,
    CONSTRAINT "subcity_admin_profiles_assigned_sub_city_id_fkey"
        FOREIGN KEY ("assigned_sub_city_id") REFERENCES "sub_cities"("id")
);

-- 4. Add sub_city and subcity_admin FK columns to local_broker_profiles (if not already present)
ALTER TABLE "local_broker_profiles"
    ADD COLUMN IF NOT EXISTS "primary_sub_city_id"          UUID,
    ADD COLUMN IF NOT EXISTS "managed_by_subcity_admin_id"  UUID;

ALTER TABLE "local_broker_profiles"
    DROP CONSTRAINT IF EXISTS "local_broker_profiles_primary_sub_city_id_fkey",
    DROP CONSTRAINT IF EXISTS "fk_local_broker_subcity_admin_id";

ALTER TABLE "local_broker_profiles"
    ADD CONSTRAINT "local_broker_profiles_primary_sub_city_id_fkey"
        FOREIGN KEY ("primary_sub_city_id") REFERENCES "sub_cities"("id"),
    ADD CONSTRAINT "fk_local_broker_subcity_admin_id"
        FOREIGN KEY ("managed_by_subcity_admin_id") REFERENCES "subcity_admin_profiles"("id") ON DELETE RESTRICT;

-- 5. Add sub_city FK to listings if needed
ALTER TABLE "listings"
    ADD COLUMN IF NOT EXISTS "sub_city_id"              UUID,
    ADD COLUMN IF NOT EXISTS "sourced_by_subcity_id"    UUID;

-- 6. Backfill: make primary_sub_city_id NOT NULL only if table is empty
-- (safe for a fresh database reset)
