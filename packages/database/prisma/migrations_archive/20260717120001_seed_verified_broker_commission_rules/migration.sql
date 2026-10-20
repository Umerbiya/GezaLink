-- Seed commission_rules / commission_settings rows for the new
-- 'verified_broker_sourced' listing source by cloning the existing
-- 'standard_broker_sourced' rows (same splits, per city/contract_type) so
-- deal-closing math has something to find immediately. These are starting
-- values only — tune them via the Commission Rules admin UI same as any
-- other rule.

INSERT INTO commission_rules (
  id, city_id, contract_type, listing_source, total_commission_pct,
  company_pct, city_pct, subcity_pct, broker_pct,
  effective_from, effective_to, created_by_id, created_at
)
SELECT
  gen_random_uuid(), cr.city_id, cr.contract_type, 'verified_broker_sourced', cr.total_commission_pct,
  cr.company_pct, cr.city_pct, cr.subcity_pct, cr.broker_pct,
  cr.effective_from, cr.effective_to, cr.created_by_id, now()
FROM commission_rules cr
WHERE cr.listing_source = 'standard_broker_sourced'
  AND NOT EXISTS (
    SELECT 1 FROM commission_rules existing
    WHERE existing.listing_source = 'verified_broker_sourced'
      AND existing.contract_type = cr.contract_type
      AND existing.city_id IS NOT DISTINCT FROM cr.city_id
  );

INSERT INTO commission_settings (
  id, listing_source, broker_share_percentage, subcity_admin_share_percentage,
  city_admin_share_percentage, company_share_percentage, updated_at, updated_by_id
)
SELECT
  gen_random_uuid(), 'verified_broker_sourced', cs.broker_share_percentage, cs.subcity_admin_share_percentage,
  cs.city_admin_share_percentage, cs.company_share_percentage, now(), cs.updated_by_id
FROM commission_settings cs
WHERE cs.listing_source = 'standard_broker_sourced'
  AND NOT EXISTS (
    SELECT 1 FROM commission_settings existing WHERE existing.listing_source = 'verified_broker_sourced'
  )
LIMIT 1;
