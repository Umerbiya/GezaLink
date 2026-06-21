-- Migration: update_user_role_enum
-- Replace the old UserRole enum (admin, salesperson, local_broker, client)
-- with the new role set (super_admin, city_admin, subcity_admin, local_broker, tenant, direct_owner).

-- Step 1: Remove the default so the enum type has no dependents from defaults
ALTER TABLE "profiles" ALTER COLUMN "role" DROP DEFAULT;

-- Step 2: Convert the role column to TEXT so we can safely drop the enum
ALTER TABLE "profiles" ALTER COLUMN "role" TYPE TEXT;

-- Step 3: Drop the old enum (now has no dependents)
DROP TYPE IF EXISTS "UserRole";

-- Step 4: Create new enum with all required values
CREATE TYPE "UserRole" AS ENUM (
    'super_admin',
    'city_admin',
    'subcity_admin',
    'local_broker',
    'tenant',
    'direct_owner'
);

-- Step 5: Migrate existing data — map old values to new ones
UPDATE "profiles" SET "role" = 'super_admin'  WHERE "role" = 'admin';
UPDATE "profiles" SET "role" = 'local_broker' WHERE "role" = 'salesperson';
UPDATE "profiles" SET "role" = 'tenant'       WHERE "role" = 'client';
-- 'local_broker' stays the same

-- Step 6: Restore the column as the new enum type
ALTER TABLE "profiles" ALTER COLUMN "role" TYPE "UserRole" USING "role"::"UserRole";
