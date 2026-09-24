-- Gezalink: Advisor ownership continuity — Lead.owning_advisor_id (Phase 3b).
--
-- Step 5 of docs/advisor-role-implementation-plan.md §9 (the item that doc defers
-- to the third-order review's Phase 3b, §17). Mirror of the Prisma migration
-- packages/database/prisma/migrations/20260923140000_lead_owning_advisor.
--
-- WHY: until now advisor identity lived ONLY on the Offer (assigned_advisor_id).
-- A Path-A lead (ContactAttempt -> qualification) had no persisted owner at all
-- between qualification and scheduling — whichever agent picked the queue item up
-- next worked it, and nothing on the row said who was accountable. A Path-B lead
-- had an owner only indirectly, via the winning Offer, which stops being the right
-- place to read once the negotiation is over and the case moves to showing/close.
--
-- NOT a rename or replacement of leads.assigned_subcity_admin_id: that answers
-- "who runs the physical showing" (a local rep, resolved by the Premium-Broker ->
-- SubCity-Admin -> City-Admin cascade) and is deliberately a different person from
-- the remote, phone-based advisor. Both fields coexist.
--
-- Additive, nullable, NO BACKFILL — historical leads stay NULL and every reader
-- treats NULL as "unowned". Two writers populate it going forward:
--   * Path A — qualifyLead (packages/api/src/contact-attempts.ts), which resolves
--     via resolve_offer_advisor() so leads and offers share ONE assignment
--     algorithm rather than growing a second one.
--   * Path B — _attach_or_create_offer_lead, rewritten below, which copies the
--     offer's already-resolved advisor onto the lead it creates or attaches to.
--
-- Depends on 2026-09-23-advisor-role.sql (+ the resolver cutover, for Path A to
-- draw from the `advisor` role rather than call_center_agent). Idempotent — safe
-- to re-run. APPLY THIS to the shared Supabase project.

begin;

-- ── Column + FK + index ──────────────────────────────────────────────────────
-- FK targets `profiles`, not `advisor_profiles`, for the same reason
-- offers.assigned_advisor_id does: a pre-split call_center_agent can legitimately
-- own an in-flight case (plan §8, open decision 2 — "keep access until closed"),
-- and re-pointing the FK would strand those rows. SET NULL so a profile removal
-- never blocks the lead.
alter table public.leads add column if not exists owning_advisor_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fk_lead_owning_advisor'
  ) then
    alter table public.leads
      add constraint fk_lead_owning_advisor foreign key (owning_advisor_id)
      references public.profiles (id) on delete set null on update cascade;
  end if;
end $$;

create index if not exists leads_owning_advisor_id_status_idx
  on public.leads (owning_advisor_id, status);

-- ── Path B: carry the offer's advisor onto the lead ──────────────────────────
-- Redefines _attach_or_create_offer_lead (latest body: 2026-08-19-offer-lead-dedup.sql).
-- Only the advisor stamping is new; the §3 dedup rule, the below-threshold exit and
-- the idempotency guard are byte-for-byte the prior behaviour.
--
-- On the DEDUP path the existing lead's owner WINS when it already has one — that
-- is the whole point of continuity: a customer who was already being worked by an
-- advisor does not silently change hands because a second interaction resolved to
-- someone else. The offer itself is NOT re-pointed at the lead's advisor either;
-- reassigning a live negotiation mid-flight is exactly what plan §8 forbids. The
-- two can therefore disagree on a collision, by design: the Offer records who
-- negotiated it, the Lead records who owns the case.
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
      -- is the incumbent and stays.
      update public.leads
         set owning_advisor_id = coalesce(owning_advisor_id, v_advisor)
       where id = v_dedup;
      return v_dedup;
    end if;
  end if;

  select full_name, phone_number into v_name, v_contact
    from public.profiles where id = v_tenant_id;

  insert into public.leads (
    listing_id, prospect_name, prospect_contact, message,
    authenticated_prospect_id, source, status, tc_accepted_at,
    city_id, sub_city_id, owning_advisor_id
  ) values (
    v_listing_id, coalesce(nullif(btrim(v_name), ''), 'Tenant'), coalesce(v_contact, ''),
    'Auto-created from an accepted offer (Path B).',
    v_tenant_id, 'offer', 'availability_confirmed', now(),
    v_city, v_sub_city, v_advisor
  ) returning id into v_lead_id;

  update public.offers set lead_id = v_lead_id where id = p_offer_id;
  return v_lead_id;
end;
$$;

grant execute on function public._attach_or_create_offer_lead(uuid) to authenticated;

commit;
