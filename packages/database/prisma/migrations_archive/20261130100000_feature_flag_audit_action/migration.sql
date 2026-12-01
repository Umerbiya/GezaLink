-- v2 S0.2, part 1 of 2: the audit vocabulary for feature-flag changes.
-- Its own migration because an enum value cannot be used in the transaction that adds it
-- (part 2's trigger writes it).
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'feature_flag_changed';
