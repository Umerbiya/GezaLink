-- Make Profile.phone_number optional so Google/email-registered accounts can
-- exist without one. Postgres unique-indexes treat NULLs as distinct, so the
-- existing uq_profiles_phone_number unique index remains valid for accounts
-- that do set a phone.
ALTER TABLE "profiles" ALTER COLUMN "phone_number" DROP NOT NULL;
