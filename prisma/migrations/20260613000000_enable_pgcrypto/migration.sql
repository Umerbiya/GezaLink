-- Phase 5: Enable pgcrypto extension for bank field encryption at rest.
-- pgp_sym_encrypt / pgp_sym_decrypt are the symmetric encryption functions.
-- The actual UPDATE of existing rows happens via the server action (updateSubCityBankDetails).
-- New inserts also go through the server action — Prisma never touches the raw values.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Ensure the DATABASE_ENCRYPTION_KEY env variable is set in production.
-- The server action uses pgp_sym_encrypt to write and pgp_sym_decrypt to read.
-- Values are base64-encoded before storage (TEXT column) and decoded on read.
