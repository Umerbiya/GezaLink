-- Add bank account fields to subcity_admin_profiles
ALTER TABLE "subcity_admin_profiles"
    ADD COLUMN IF NOT EXISTS "bank_account_name"   TEXT,
    ADD COLUMN IF NOT EXISTS "bank_account_number" TEXT,
    ADD COLUMN IF NOT EXISTS "bank_name"           TEXT;
