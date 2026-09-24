-- Gezalink: Advisor role — resolver cutover.
--
-- Step 4 of 4 in docs/advisor-role-implementation-plan.md §9 (§4 of that doc).
-- Steps 1-3 built the role, its per-role table, its provisioning flow and its
-- admin screen WITHOUT touching offer routing. This file is the one with live
-- blast radius: from the moment it is applied, every NEW managed offer draws its
-- advisor from `role = 'advisor'` instead of `role = 'call_center_agent'`.
--
-- ⚠ SEQUENCING REQUIREMENT (plan §8) — read before applying:
--   At least one ACTIVE advisor must already exist, or every new high-value
--   offer falls through all three tiers below, gets assigned_advisor_id = NULL,
--   and becomes invisible to the advisor queue — silently reproducing the bug
--   2026-09-23-offer-advisor-assignment.sql just fixed, by a different route.
--   The DO block at the bottom of this file re-checks this after the rewrite and
--   raises a WARNING naming every sub-city that has no active advisor, so an
--   operator applying this can see exactly what will fall back.
--
-- WHAT DOES NOT CHANGE:
--   * submit_offer / submit_offer_on_behalf — they just call
--     resolve_offer_advisor(p_listing_id) and store the result; both are
--     untouched here (their current bodies are in
--     2026-09-23-offer-advisor-assignment.sql).
--   * offers.assigned_advisor_id — still FKs to `profiles`, not to
--     advisor_profiles. IN-FLIGHT OFFERS ALREADY POINTED AT A call_center_agent
--     KEEP THEIR ADVISOR: no backfill, no mid-negotiation reassignment (plan §8
--     + open decision 2, resolved "keep access until closed"). Only the
--     candidate POOL for new assignments changes.
--   * get_my_offers / get_offer_thread / get_offer_contact — they read
--     assigned_advisor_id -> profiles.full_name generically and don't care which
--     role sits at that FK.
--
-- Depends on 2026-09-23-advisor-role.sql having been applied FIRST (it adds the
-- `advisor` enum value and advisor_profiles). Postgres forbids using an enum
-- value in the transaction that adds it, so that ADD VALUE deliberately lives in
-- its own file/transaction — the function body below is free to reference it.
--
-- Idempotent — safe to re-run. APPLY THIS to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- resolve_offer_advisor — sub-city-first, falling back outward.
--
-- The candidate pool is now `role = 'advisor'` (each advisor bound to exactly
-- one sub-city via advisor_profiles). Tiers mirror resolveAssignmentChain in
-- packages/api/src/assignment.ts rather than inventing a third fallback shape:
--
--   1. sub-city — an active advisor assigned to the listing's own sub-city.
--   2. city     — none there? any active advisor in the same city.
--   3. platform — none in the city? any active advisor at all. Keeps the
--                 original file's guarantee that a managed offer never silently
--                 gets no advisor; the coverage warning below is how an operator
--                 finds out this tier is carrying traffic.
--
-- `p.assignment_status` (not advisor_profiles') is the gate on purpose: it is
-- the auth mirror setAssignment() writes for EVERY role, so a blocked or revoked
-- advisor drops out of the pool here the same instant they lose portal access.
-- advisor_profiles.assignment_status is written in the same transaction and
-- always agrees; advisor_profiles.is_active is not consulted — nothing writes
-- it today, so filtering on it would be a silent way to empty the pool.
--
-- Load-balancing tiebreak (least open offers, random() to break ties) is
-- unchanged from the 2026-08-02 version and applies WITHIN whichever tier wins.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.resolve_offer_advisor(p_listing_id uuid)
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
  active_advisors as (
    select p.id, ap.assigned_sub_city_id, sc.city_id
    from public.profiles p
    join public.advisor_profiles ap on ap.id = p.id
    join public.sub_cities sc on sc.id = ap.assigned_sub_city_id
    where p.role = 'advisor'
      and p.assignment_status::text = 'active'
  ),
  subcity_tier as (
    select a.id from active_advisors a
    where a.assigned_sub_city_id = (select sub_city_id from target)
  ),
  city_tier as (
    select a.id from active_advisors a
    where a.city_id = (select city_id from target)
  ),
  candidates as (
    select id, 1 as tier from subcity_tier
    union all
    select id, 2 from city_tier
      where not exists (select 1 from subcity_tier)
    union all
    select id, 3 from active_advisors
      where not exists (select 1 from subcity_tier)
        and not exists (select 1 from city_tier)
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

grant execute on function public.resolve_offer_advisor(uuid) to authenticated;

commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- Post-apply coverage check (plan §8). Reports, never blocks: re-running this
-- file must stay safe, and an intentional city/platform-tier interim state is a
-- legitimate rollout posture. A WARNING here means new offers in those sub-cities
-- will be routed outward (or, if the total is 0, not routed at all).
-- ─────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_total    int;
  v_uncovered text;
begin
  select count(*) into v_total
    from public.profiles p
    join public.advisor_profiles ap on ap.id = p.id
   where p.role = 'advisor' and p.assignment_status::text = 'active';

  if v_total = 0 then
    raise warning 'resolve_offer_advisor: NO active advisors exist. Every new high-value offer will get assigned_advisor_id = NULL and never reach the advisor queue. Provision advisors (plan §8) before relying on this.';
    return;
  end if;

  select string_agg(sc.name, ', ' order by sc.name) into v_uncovered
    from public.sub_cities sc
   where not exists (
     select 1 from public.profiles p
     join public.advisor_profiles ap on ap.id = p.id
     where ap.assigned_sub_city_id = sc.id
       and p.role = 'advisor' and p.assignment_status::text = 'active'
   );

  if v_uncovered is not null then
    raise warning 'resolve_offer_advisor: % active advisor(s) total, but these sub-cities have none and will fall back to the city/platform tier: %', v_total, v_uncovered;
  else
    raise notice 'resolve_offer_advisor: % active advisor(s); every sub-city is covered.', v_total;
  end if;
end $$;
