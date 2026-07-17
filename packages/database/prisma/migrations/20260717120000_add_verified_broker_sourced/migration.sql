-- ListingSource previously only distinguished "standard" vs "premium" broker
-- tiers, even though LocalBrokerProfile.tier has three values (standard,
-- verified, premium). Add the missing value so verified-tier brokers get
-- their own attribution/commission bucket instead of being folded into
-- standard_broker_sourced.
--
-- NOTE: a newly-added enum value cannot be referenced in the same
-- transaction that adds it, so the data migration that seeds commission
-- rules for this value lives in the next migration file.
ALTER TYPE "ListingSource" ADD VALUE IF NOT EXISTS 'verified_broker_sourced';
