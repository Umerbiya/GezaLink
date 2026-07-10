-- Commission rule DB-level invariants + legacy backfill (pr.web-portal §1.4).
-- Hand-applied: Prisma `db push` does not manage CHECK constraints, partial
-- unique indexes, or data backfills. Safe to re-run (idempotent).

-- 1) Split fractions sum to exactly 1.0000; total & effective bounds are sane.
ALTER TABLE public.commission_rules DROP CONSTRAINT IF EXISTS commission_rules_split_sum_1;
ALTER TABLE public.commission_rules ADD CONSTRAINT commission_rules_split_sum_1
  CHECK (company_pct + city_pct + subcity_pct + broker_pct = 1.0000);

ALTER TABLE public.commission_rules DROP CONSTRAINT IF EXISTS commission_rules_total_pct_bounds;
ALTER TABLE public.commission_rules ADD CONSTRAINT commission_rules_total_pct_bounds
  CHECK (total_commission_pct > 0 AND total_commission_pct <= 1.0000);

ALTER TABLE public.commission_rules DROP CONSTRAINT IF EXISTS commission_rules_effective_order;
ALTER TABLE public.commission_rules ADD CONSTRAINT commission_rules_effective_order
  CHECK (effective_to IS NULL OR effective_to > effective_from);

-- 2) At most one OPEN (effective_to IS NULL) rule per scope, so the effective-rule
--    lookup is deterministic. Platform-default (city_id IS NULL) is folded to a
--    fixed sentinel uuid because SQL treats NULLs as distinct in unique indexes.
DROP INDEX IF EXISTS commission_rules_one_open;
CREATE UNIQUE INDEX commission_rules_one_open
  ON public.commission_rules (
    COALESCE(city_id, '00000000-0000-0000-0000-000000000000'::uuid),
    contract_type,
    listing_source
  )
  WHERE effective_to IS NULL;

-- 3) Seed platform-default rules (city_id NULL) at 5% total commission for both
--    contract types. Split fractions are the canonical defaults (identical to the
--    seed's CommissionSetting shares ÷100, summing to 1.0000). Runs only when
--    commission_rules is empty (idempotent). created_by = seed Super Admin id.
--
--    Source shares (broker / subcity / city / company, %):
--      owner_self_listed        0 / 30 / 30 / 40
--      subcity_admin_sourced    0 / 60 / 15 / 25
--      standard_broker_sourced 40 / 25 / 20 / 15
--      premium_broker_sourced  55 / 20 / 15 / 10
INSERT INTO public.commission_rules
  (city_id, contract_type, listing_source, total_commission_pct,
   company_pct, city_pct, subcity_pct, broker_pct, effective_from, created_by_id)
SELECT
  NULL,
  ct.contract_type,
  d.listing_source::public."ListingSource",
  0.0500,
  d.company_pct, d.city_pct, d.subcity_pct, d.broker_pct,
  now(),
  '00000000-0000-0000-0000-000000000001'::uuid
FROM (VALUES
  ('owner_self_listed',       0.4000, 0.3000, 0.3000, 0.0000),
  ('subcity_admin_sourced',   0.2500, 0.1500, 0.6000, 0.0000),
  ('standard_broker_sourced', 0.1500, 0.2000, 0.2500, 0.4000),
  ('premium_broker_sourced',  0.1000, 0.1500, 0.2000, 0.5500)
) AS d(listing_source, company_pct, city_pct, subcity_pct, broker_pct)
CROSS JOIN (VALUES ('rental'::public."ContractType"), ('sale'::public."ContractType"))
  AS ct(contract_type)
WHERE NOT EXISTS (SELECT 1 FROM public.commission_rules);
