-- Phase 1 (doc/crm_domain_architecture_third_order_review_sep23.md §17): delete
-- the legacy CommissionSetting model. Confirmed before writing this migration:
--   - packages/api's computeCommissionSplit (the only function shaped to read
--     this table's data) has zero callers outside its own test file.
--   - transactions.ts (the real deal-close math) resolves exclusively through
--     CommissionRule / getEffectiveCommissionRule.
--   - The one direct SQL consumer, partner-app's close_broker_deal RPC, was
--     already migrated off commission_settings onto commission_rules as of
--     partner-app/db/2026-08-25-close-broker-deal-payment-account.sql — the
--     reference in the earlier 2026-07-09 file is dead, overwritten by later
--     CREATE OR REPLACE FUNCTION statements.
-- RLS policies and the sum-to-100 CHECK constraint on this table are dropped
-- implicitly with it.

DROP TABLE IF EXISTS "public"."commission_settings";
