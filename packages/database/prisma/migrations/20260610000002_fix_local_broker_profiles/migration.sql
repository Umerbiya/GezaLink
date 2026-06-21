-- Migration: fix_local_broker_profiles
-- Add missing BrokerTier enum and tier column to local_broker_profiles

-- 1. Create BrokerTier enum if it doesn't exist
DO $$ BEGIN
    CREATE TYPE "BrokerTier" AS ENUM ('standard', 'verified', 'premium');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 2. Add tier column with default
ALTER TABLE "local_broker_profiles"
    ADD COLUMN IF NOT EXISTS "tier" "BrokerTier" NOT NULL DEFAULT 'standard';

-- 3. Drop old legacy columns that no longer exist in schema
ALTER TABLE "local_broker_profiles"
    DROP COLUMN IF EXISTS "full_name",
    DROP COLUMN IF EXISTS "phone_number",
    DROP COLUMN IF EXISTS "primary_sub_city",
    DROP COLUMN IF EXISTS "managed_by_salesperson_id";
