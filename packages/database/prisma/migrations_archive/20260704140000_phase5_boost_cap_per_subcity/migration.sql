-- Phase 5.2 — Boost governance (§6.6): per-subcity cap on concurrently boosted listings.
--
-- Adds a runtime-configurable cap to the SystemConfiguration singleton. The cap is
-- enforced at the application layer on boost *activation* (packages/api/src/listings.ts
-- boostListing) so no single high-spending broker can dominate a subcity's "Featured
-- Listings" section. Default 10; 0 disables boosting for every subcity.
--
-- Idempotent; safe to run directly or via `prisma migrate deploy` after the §0.2 baseline.

ALTER TABLE "public"."system_configuration"
  ADD COLUMN IF NOT EXISTS "boost_cap_per_subcity" INTEGER NOT NULL DEFAULT 10;
