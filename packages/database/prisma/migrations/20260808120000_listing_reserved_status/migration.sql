-- Add `reserved` to ListingStatus: a single-unit listing with an accepted offer,
-- locked from new offers pending lease. Set by respond_offer's accept branch; the
-- fall-through flow (P1) is the only path back to `active`.
--
-- Kept in its own migration on purpose: Postgres forbids USING a newly added enum
-- value in the same transaction that adds it, so the offer-locking migration that
-- references 'reserved' must run in a later transaction than this one.
ALTER TYPE "public"."ListingStatus" ADD VALUE IF NOT EXISTS 'reserved';
