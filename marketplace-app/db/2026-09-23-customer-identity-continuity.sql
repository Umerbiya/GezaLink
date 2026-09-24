-- Gezalink: CustomerIdentity-keyed continuity (Phase 2, behaviour half).
--
-- Closes the forward-pointer left by 2026-09-23-advisor-continuity-resolver.sql,
-- whose own header says:
--
--   "Identity key is the tenant's profiles.id, not CustomerIdentity (Phase 2, not
--    built) — the incumbent CTE's two exists clauses are the single place that
--    widens when it lands."
--
-- This is that widening. Apply AFTER 2026-09-23-customer-identity.sql (the tables)
-- and after 2026-09-23-advisor-continuity-resolver.sql (the body being superseded).
--
-- NO SIGNATURE CHANGE. resolve_offer_advisor stays (p_listing_id, p_tenant_id) and
-- the identity is derived INSIDE the function. A third signature change would force
-- re-touching submit_offer and submit_offer_on_behalf yet again — both are left
-- completely untouched by this file, which is the point.
--
-- WHAT IT BUYS. Until now continuity could only recognise a customer through
-- profiles.id, so it worked for a signed-in tenant and failed for exactly the case
-- §19 Scenario 9 describes: someone who contacted us as a GUEST, was given an
-- advisor, then registered. Their new Profile had no connection to the guest-era
-- lead, so a new offer load-balanced them onto a second advisor while the first
-- still held their open case. With CustomerIdentity in play, the guest lead and the
-- new Profile resolve to one identity and the incumbent is found.
--
-- LOOKUP-ONLY, by design. Nothing here creates or normalizes an identity. All
-- normalization lives in TypeScript (packages/api/src/customer-identity-keys.ts,
-- reusing the same normalizePhone that writes profiles.phone_number), so there is
-- no second normalizer in SQL that could drift from it — third-order review §15's
-- "don't build a second implementation" applied to identity keys. Consequence: a
-- tenant who has never passed through a portal write path has no identity row yet,
-- and these lookups simply find nothing and fall through to the existing tiers.
-- That degrades to exactly today's behaviour rather than breaking.
--
-- Idempotent — safe to re-run. APPLY THIS to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- resolve_offer_advisor — tier 0 (incumbent) now recognises the customer through
-- their CustomerIdentity as well as their profiles.id.
--
-- Tiers are UNCHANGED: 0 incumbent, 1 sub-city, 2 city, 3 platform, 4 legacy
-- call_center_agent. So is the least-loaded + random() tiebreak within the winning
-- tier. The ONLY difference from the previous body is the two additional `exists`
-- arms inside `incumbent`, plus the `my_identity` CTE they need.
--
-- The profiles.id arms are KEPT rather than replaced: an identity is a best-effort
-- match that may legitimately be absent, and the direct tenant-id match is the
-- stronger signal when both are available. Widening means adding a way to be
-- recognised, never removing one.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.resolve_offer_advisor(
  p_listing_id uuid,
  p_tenant_id  uuid default null
)
returns uuid
language sql
security definer
set search_path = public
as $$
  with target as (
    select l.sub_city_id, sc.city_id
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.id = p_listing_id
  ),
  -- This tenant's customer identity, if one exists. Two ways in, mirroring how
  -- resolveCustomerIdentity() links things on the TypeScript side:
  --   • profile_id — set the first time this person was resolved while signed in;
  --     this is the guest→authenticated bridge, and the whole reason a guest-era
  --     lead is reachable from a Profile created later.
  --   • a contact point equal to profiles.phone_number — catches the identity
  --     created from the GUEST side (captured on a call) before the bridge was ever
  --     set. Safe to compare directly because contact-point values and
  --     profiles.phone_number are written by the same normalizer.
  my_identity as (
    select ci.id
      from public.customer_identities ci
     where p_tenant_id is not null
       and ci.profile_id = p_tenant_id
    union
    select cp.customer_identity_id as id
      from public.customer_contact_points cp
      join public.profiles pr2 on pr2.id = p_tenant_id
     where p_tenant_id is not null
       and pr2.phone_number is not null
       and cp.value = pr2.phone_number
  ),
  -- Tier 0 — C2.3. Null p_tenant_id short-circuits every arm to no rows
  -- (pre-C2.3 behaviour). Gated on the incumbent still being active, so a
  -- blocked/revoked advisor is never handed new work, and accepting a
  -- call_center_agent incumbent because pre-split cases are legitimately
  -- agent-owned — continuity is about the person, not the role label.
  incumbent as (
    select pr.id
    from public.profiles pr
    where p_tenant_id is not null
      and pr.assignment_status::text = 'active'
      and pr.role::text in ('advisor', 'call_center_agent')
      and (
        -- (1) by tenant id — a lead of theirs this advisor owns.
        exists (
          select 1 from public.leads l2
           where l2.authenticated_prospect_id = p_tenant_id
             and l2.owning_advisor_id = pr.id
             and l2.status::text not in ('converted', 'archived')
        )
        -- (2) by tenant id — another of their open offers.
        or exists (
          select 1 from public.offers o2
           where o2.tenant_id = p_tenant_id
             and o2.assigned_advisor_id = pr.id
             and o2.status::text in ('awaiting_owner', 'awaiting_tenant')
        )
        -- (3) NEW, by identity — a lead this advisor owns that belongs to this
        -- customer's identity even though it carries no authenticated_prospect_id.
        -- This is the guest-era case (1) structurally cannot see.
        or exists (
          select 1 from public.leads l3
           where l3.customer_identity_id in (select id from my_identity)
             and l3.owning_advisor_id = pr.id
             and l3.status::text not in ('converted', 'archived')
        )
        -- (4) NEW, by identity — an open offer from ANOTHER Profile linked to the
        -- same identity. Rare but real: a customer who re-registered on a second
        -- account still has one advisor.
        or exists (
          select 1 from public.offers o3
            join public.customer_identities ci3 on ci3.profile_id = o3.tenant_id
           where ci3.id in (select id from my_identity)
             and o3.assigned_advisor_id = pr.id
             and o3.status::text in ('awaiting_owner', 'awaiting_tenant')
        )
      )
  ),
  active_advisors as (
    select p.id, ap.assigned_sub_city_id, sc.city_id
    from public.profiles p
    join public.advisor_profiles ap on ap.id = p.id
    join public.sub_cities sc on sc.id = ap.assigned_sub_city_id
    where p.role = 'advisor'
      and p.assignment_status::text = 'active'
  ),
  legacy_agents as (
    select p.id
    from public.profiles p
    where p.role::text = 'call_center_agent'
      and p.assignment_status::text = 'active'
  ),
  candidates as (
    select id, 0 as tier from incumbent
    union all
    select a.id, 1 from active_advisors a
      where a.assigned_sub_city_id = (select sub_city_id from target)
    union all
    select a.id, 2 from active_advisors a
      where a.city_id = (select city_id from target)
    union all
    select a.id, 3 from active_advisors a
    union all
    select la.id, 4 from legacy_agents la
      where not exists (select 1 from active_advisors)
  )
  select c.id
  from candidates c
  left join (
    select assigned_advisor_id, count(*)::int as load
    from public.offers
    where status in ('awaiting_owner', 'awaiting_tenant')
    group by assigned_advisor_id
  ) ld on ld.assigned_advisor_id = c.id
  order by c.tier asc, coalesce(ld.load, 0) asc, random()
  limit 1;
$$;

grant execute on function public.resolve_offer_advisor(uuid, uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- _attach_or_create_offer_lead — stamp the customer identity on the Path-B lead.
--
-- Supersedes the body in 2026-09-23-lead-owning-advisor.sql. The ONLY change is
-- customer_identity_id: the §3 dedup rule, the below-threshold exit, the
-- idempotency guard and the advisor stamping are byte-for-byte the prior
-- behaviour.
--
-- LOOKUP-ONLY (see the header). If the tenant has no identity row yet, the column
-- is left null and qualifyLead's backstop fills it later from the portal side —
-- which is correct, because creating one here would need a phone normalizer in SQL.
--
-- On the DEDUP path the stamp is `coalesce`d exactly like owning_advisor_id: a lead
-- already linked to an identity keeps it. Re-pointing would silently move that
-- case's history to a different customer record.
-- ─────────────────────────────────────────────────────────────────────────────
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
  v_advisor    uuid;
  v_name       text;
  v_contact    text;
  v_dedup      uuid;
  v_lead_id    uuid;
  v_identity   uuid;
begin
  select ofr.listing_id, ofr.tenant_id, ofr.lead_id, ofr.assigned_advisor_id,
         l.is_high_value, l.sub_city_id, sc.city_id
    into v_listing_id, v_tenant_id, v_existing, v_advisor, v_high, v_sub_city, v_city
    from public.offers ofr
    join public.listings l  on l.id  = ofr.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ofr.id = p_offer_id;
  if v_listing_id is null then return null; end if;

  -- §5a: below-threshold acceptance exits the managed flow (phone reveal, no lead).
  if not coalesce(v_high, false) then return null; end if;

  -- Idempotent: a bridged offer keeps its lead (guards a re-accept / retry).
  if v_existing is not null then return v_existing; end if;

  -- Phase 2: this tenant's customer identity, by the bridge or by a normalized
  -- phone match. Lookup only — never created here.
  if v_tenant_id is not null then
    select coalesce(
      (select ci.id from public.customer_identities ci where ci.profile_id = v_tenant_id),
      (select cp.customer_identity_id
         from public.customer_contact_points cp
         join public.profiles pr on pr.id = v_tenant_id
        where pr.phone_number is not null
          and cp.value = pr.phone_number
        limit 1)
    ) into v_identity;
  end if;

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
      -- Fill an UNOWNED lead only (coalesce keeps an existing owner): the lead may
      -- have been qualified before this offer existed, in which case its advisor
      -- is the incumbent and stays. Same rule for the identity link.
      update public.leads
         set owning_advisor_id   = coalesce(owning_advisor_id, v_advisor),
             customer_identity_id = coalesce(customer_identity_id, v_identity)
       where id = v_dedup;
      return v_dedup;
    end if;
  end if;

  select full_name, phone_number into v_name, v_contact
    from public.profiles where id = v_tenant_id;

  insert into public.leads (
    listing_id, prospect_name, prospect_contact, message,
    authenticated_prospect_id, source, status, tc_accepted_at,
    city_id, sub_city_id, owning_advisor_id, customer_identity_id
  ) values (
    v_listing_id, coalesce(nullif(btrim(v_name), ''), 'Tenant'), coalesce(v_contact, ''),
    'Auto-created from an accepted offer (Path B).',
    v_tenant_id, 'offer', 'availability_confirmed', now(),
    v_city, v_sub_city, v_advisor, v_identity
  ) returning id into v_lead_id;

  update public.offers set lead_id = v_lead_id where id = p_offer_id;
  return v_lead_id;
end;
$$;

grant execute on function public._attach_or_create_offer_lead(uuid) to authenticated;

commit;
