-- Add optional, unique email identity to profiles.
-- Enables email+password sign-in, Google-linked accounts, and email-based
-- password reset. Phone remains the primary identifier; email is nullable so
-- existing phone-only accounts are unaffected.
ALTER TABLE "profiles" ADD COLUMN "email" TEXT;

CREATE UNIQUE INDEX "uq_profiles_email" ON "profiles" ("email");
