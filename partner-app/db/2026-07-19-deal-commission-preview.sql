-- ============================================================================
-- Live commission preview for the close-deal screen — the rep needs the
-- total commission figure (and who to collect it from) BEFORE asking the
-- buyer/tenant or seller to transfer, not after submitting. Read-only,
-- computed the same way close_broker_deal computes it at close time
-- (city-scoped versioned CommissionRule; city override first, else platform
-- default) so the preview can never diverge from what actually gets charged.
--
-- Idempotent (create or replace). Apply to the Supabase project.
-- ============================================================================

create or replace function public.get_deal_commission_preview(
  p_lead_id uuid, p_closing_price numeric, p_contract_type text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_listing record;
  v_contract public."ContractType";
  v_rule record;
  v_total numeric;
begin
  if p_closing_price is null or p_closing_price <= 0 then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_contract_type is null then raise exception 'invalid_input' using errcode='P0001'; end if;
  v_contract := p_contract_type::public."ContractType";

  select l.id, l.sub_city_id, l.listing_source, sc.city_id as city_id
    into v_listing
    from public.leads ld
    join public.listings l on l.id = ld.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ld.id = p_lead_id and l.local_broker_id = b;
  if v_listing is null then raise exception 'forbidden' using errcode='P0003'; end if;

  select * into v_rule from public.commission_rules
   where contract_type = v_contract and listing_source = v_listing.listing_source
     and city_id = v_listing.city_id
     and effective_from <= now() and (effective_to is null or effective_to > now())
   order by effective_from desc limit 1;
  if v_rule is null then
    select * into v_rule from public.commission_rules
     where contract_type = v_contract and listing_source = v_listing.listing_source
       and city_id is null
       and effective_from <= now() and (effective_to is null or effective_to > now())
     order by effective_from desc limit 1;
  end if;
  if v_rule is null then raise exception 'no_commission_rule' using errcode='P0005'; end if;

  v_total := round(p_closing_price * v_rule.total_commission_pct, 2);

  return jsonb_build_object(
    'total_commission', v_total,
    'total_commission_pct', v_rule.total_commission_pct
  );
end $$;
grant execute on function public.get_deal_commission_preview(uuid, numeric, text) to authenticated;
