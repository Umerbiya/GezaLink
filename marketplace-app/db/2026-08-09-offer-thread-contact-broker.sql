-- Gezalink mobile: broker-aware offer thread + post-acceptance contact (P0-B follow-up).
--
-- 2026-08-08-offer-broker-responder.sql resolved the active non-tenant party as
-- coalesce(listings.local_broker_id, listings.owner_id) in respond_offer and
-- owner_list_offers, but get_offer_thread and get_offer_contact were missed — they
-- still keyed on listings.owner_id ONLY. Net effect: a managing broker could SEE an
-- offer in their list and (after this fix) act on it, but could neither OPEN the
-- negotiation thread nor pull post-acceptance contact — both raised `forbidden`.
-- And get_offer_contact handed the tenant the OWNER's phone on a broker-managed
-- listing, exposing a party the broker deal deliberately keeps out of the loop.
--
-- Fix (same resolution as respond_offer): the non-tenant party is the managing
-- broker if the listing is broker-managed, else the owner.
--   • get_offer_thread  — authorize the broker; the returned `owner_id` is the
--     resolved counterparty (broker on managed listings), so the tenant never sees
--     the real owner. viewer_role is unchanged (tenant vs. non-tenant → 'owner').
--   • get_offer_contact — the direct-contact target is the resolved counterparty:
--     the tenant reaches the broker, the broker reaches the tenant. High-value
--     (managed) listings still route through the call center unchanged.
--
-- Function bodies only — no schema/enum/index change — so there is no matching
-- Prisma migration. Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- get_offer_thread — full negotiation thread. Non-tenant party resolves to the
-- managing broker on broker-managed listings (else the owner).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_offer_thread(p_offer_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_tenant    uuid;
  v_responder uuid;
  v_result    json;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, coalesce(l.local_broker_id, l.owner_id)
    into v_tenant, v_responder
    from public.offers ofr join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_responder) then raise exception 'forbidden'; end if;

  select json_build_object(
    'id', ofr.id,
    'listing_id', ofr.listing_id,
    'listing_title', l.title,
    'listing_price', l.price::text,
    'is_high_value', l.is_high_value,
    'tenant_id', ofr.tenant_id,
    'tenant_name', p.full_name,
    'owner_id', coalesce(l.local_broker_id, l.owner_id),
    'advisor_name', adv.full_name,
    'occupant_count', ofr.occupant_count,
    'move_in_date', ofr.move_in_date,
    'move_in_end_date', ofr.move_in_end_date,
    'lease_duration_months', ofr.lease_duration_months,
    'occupant_type', ofr.occupant_type::text,
    'has_pets', ofr.has_pets,
    'initial_amount', ofr.initial_amount::text,
    'current_amount', ofr.current_amount::text,
    'status', ofr.status::text,
    'last_actor_role', ofr.last_actor_role::text,
    'viewer_role', case when v_uid = ofr.tenant_id then 'tenant' else 'owner' end,
    'events', (
      select coalesce(json_agg(json_build_object(
        'id', e.id, 'actor_role', e.actor_role::text, 'type', e.type::text,
        'amount', e.amount::text, 'created_at', e.created_at
      ) order by e.created_at asc), '[]'::json)
      from public.offer_events e where e.offer_id = ofr.id
    )
  )
  into v_result
  from public.offers ofr
  join public.listings l on l.id = ofr.listing_id
  join public.profiles p on p.id = ofr.tenant_id
  left join public.profiles adv on adv.id = ofr.assigned_advisor_id
  where ofr.id = p_offer_id;

  return v_result;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- get_offer_contact — post-acceptance contact routing. Direct-contact target is
-- the resolved counterparty (broker on managed listings, else owner). High-value
-- listings continue to route through the call center (advisor).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_offer_contact(p_offer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid          uuid := auth.uid();
  v_tenant       uuid;
  v_responder    uuid;
  v_status       public."OfferStatus";
  v_high_value   boolean;
  v_advisor_name text;
  v_target       uuid;
  v_name         text;
  v_phone        text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, ofr.status, coalesce(l.local_broker_id, l.owner_id),
         l.is_high_value, adv.full_name
    into v_tenant, v_status, v_responder, v_high_value, v_advisor_name
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    left join public.profiles adv on adv.id = ofr.assigned_advisor_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_responder) then raise exception 'forbidden'; end if;
  if v_status <> 'accepted' then raise exception 'not_accepted'; end if;

  if v_high_value then
    return jsonb_build_object('mode', 'call_center', 'advisor_name', v_advisor_name);
  end if;

  v_target := case when v_uid = v_tenant then v_responder else v_tenant end;
  select full_name, phone_number into v_name, v_phone from public.profiles where id = v_target;
  return jsonb_build_object('mode', 'direct', 'name', v_name, 'phone', v_phone);
end;
$$;

grant execute on function public.get_offer_thread(uuid) to authenticated;
grant execute on function public.get_offer_contact(uuid) to authenticated;

commit;
