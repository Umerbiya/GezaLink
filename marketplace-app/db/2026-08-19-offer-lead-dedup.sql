-- Gezalink Phase 6 (Objective 2) — offer→lead dedup, acceptance direction.
--
-- §3 dedup rule, direction "an Offer is accepted for a (tenant, listing) pair that
-- ALREADY has a Lead (Path A already in progress) → attach the Offer to that Lead
-- rather than forking a second showing schedule." The common real-world collision
-- (tenant calls AND submits an offer on the same property).
--
-- Only the helper changes: it now looks up an existing ACTIVE lead for the
-- (listing, authenticated tenant) pair and attaches to it; it creates a fresh
-- lead only when none exists. The accept branches of respond_offer /
-- respond_offer_on_behalf are unchanged (they call this helper), so this file
-- redefines the helper alone.
--
-- "Active" = not terminal (converted | archived). Match is on
-- authenticated_prospect_id — a Path-B tenant is always an authenticated profile,
-- and that is the reliable identity key (prospect_contact is free text). Enforced
-- here in application logic, not a DB unique constraint: the requirement is
-- merge, not reject, and guests legitimately have a null prospect id.

begin;

create or replace function public._attach_or_create_offer_lead(p_offer_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_listing_id uuid;
  v_tenant_id  uuid;
  v_existing   uuid;
  v_high       boolean;
  v_sub_city   uuid;
  v_city       uuid;
  v_name       text;
  v_contact    text;
  v_dedup      uuid;
  v_lead_id    uuid;
begin
  select ofr.listing_id, ofr.tenant_id, ofr.lead_id,
         l.is_high_value, l.sub_city_id, sc.city_id
    into v_listing_id, v_tenant_id, v_existing, v_high, v_sub_city, v_city
    from public.offers ofr
    join public.listings l  on l.id  = ofr.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ofr.id = p_offer_id;
  if v_listing_id is null then return null; end if;

  -- §5a: below-threshold acceptance exits the managed flow (phone reveal, no lead).
  if not coalesce(v_high, false) then return null; end if;

  -- Idempotent: a bridged offer keeps its lead (guards a re-accept / retry).
  if v_existing is not null then return v_existing; end if;

  -- §3 dedup: if a live Path-A (or earlier) lead already exists for this
  -- (listing, tenant) pair, ATTACH to it instead of forking a second lead /
  -- showing schedule. Prefer the most recently touched active lead.
  if v_tenant_id is not null then
    select id into v_dedup
      from public.leads
     where listing_id = v_listing_id
       and authenticated_prospect_id = v_tenant_id
       and status not in ('converted', 'archived')
     order by created_at desc
     limit 1;
    if v_dedup is not null then
      update public.offers set lead_id = v_dedup where id = p_offer_id;
      return v_dedup;
    end if;
  end if;

  select full_name, phone_number into v_name, v_contact
    from public.profiles where id = v_tenant_id;

  insert into public.leads (
    listing_id, prospect_name, prospect_contact, message,
    authenticated_prospect_id, source, status, tc_accepted_at,
    city_id, sub_city_id
  ) values (
    v_listing_id, coalesce(nullif(btrim(v_name), ''), 'Tenant'), coalesce(v_contact, ''),
    'Auto-created from an accepted offer (Path B).',
    v_tenant_id, 'offer', 'availability_confirmed', now(),
    v_city, v_sub_city
  ) returning id into v_lead_id;

  update public.offers set lead_id = v_lead_id where id = p_offer_id;
  return v_lead_id;
end;
$$;

grant execute on function public._attach_or_create_offer_lead(uuid) to authenticated;

commit;
