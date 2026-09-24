-- Gezalink: Find-Me-Property intake (Phase 4).
--
-- Phase 4 of doc/crm_domain_architecture_third_order_review_sep23.md §10 / §17.
-- Mirrors Prisma migration 20260924120000_property_request and adds the mobile
-- write path, create_find_me_request(). APPLY THIS to the shared Supabase project
-- AFTER the two Phase 2 files (2026-09-23-customer-identity.sql, then
-- 2026-09-23-customer-identity-continuity.sql) — the table FKs customer_identities.
--
-- WHAT THIS IS FOR. The third managed-marketplace entry channel. Contact (Path A,
-- contact_attempts) and Offer (Path B) both have full intake treatment; "have
-- someone find this for me" had none — saved_searches is a passive notify-me
-- feature that never reaches the call center and never becomes a lead (first audit
-- §6: the one spec-listed entry channel with no operational counterpart at all).
--
-- WHY A NEW TABLE, against §10's "not a new table". A brief has NO listing, and
-- both rows §10 proposed reusing require one: contact_attempts.listing_id and
-- leads.listing_id are each NOT NULL, and §4 of the same review re-confirms Lead
-- must STAY listing-scoped. Widening contact_attempts.listing_id was rejected
-- concretely: the call-center queue scopes agents by city THROUGH the listing
-- relation, the 2-hour TTL sweep is wrong for a standing brief, and ~10
-- requirement columns would sit null on every ordinary attempt row. This is NOT
-- the `property_interest` table §4/§12/§15 reject — that would mirror facts
-- already live on offers/showing_requests; this holds a requirement stored
-- nowhere else, and stops existing the moment an agent matches it.
--
-- ADDITIVE, NO BACKFILL — there is no historical find-me data to recover.
-- Idempotent — safe to re-run.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Enum values, as standalone leading statements.
--
-- Postgres forbids USING an enum value in the same transaction that adds it.
-- PropertyRequestStatus is a brand-new type so creating and using it together is
-- fine; the LeadSource and AuditAction additions are unused in this file but kept
-- out front so the portal can write them immediately after applying.
-- ─────────────────────────────────────────────────────────────────────────────
do $$ begin
  create type public."PropertyRequestStatus" as enum ('pending', 'matched', 'closed');
exception when duplicate_object then null; end $$;

alter type public."LeadSource"  add value if not exists 'find_me';
alter type public."AuditAction" add value if not exists 'property_request_matched';
alter type public."AuditAction" add value if not exists 'property_request_closed';

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. property_requests — a listing-less standing brief.
--
-- NOTE there is deliberately no expires_at and no expiry sweep. A contact_attempt
-- is a 2-hour window around a call already being placed; this is an open brief
-- that ends only when an agent matches or closes it. Do not "fix" the omission.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.property_requests (
  id uuid primary key default gen_random_uuid(),

  -- Best-effort identity, same three-signal shape as contact_attempts. A contact
  -- detail is REQUIRED at submission, enforced by the action/RPC rather than a
  -- NOT NULL so a partial legacy row stays representable. A brief nobody can be
  -- rung back about is unworkable.
  prospect_name    text,
  prospect_contact text,
  device_id        text,
  authenticated_prospect_id uuid,

  -- Cross-listing customer identity (Phase 2). NULL means "not linked", never
  -- "new customer".
  customer_identity_id uuid,

  -- Provenance. ON DELETE SET NULL, not CASCADE: deleting a saved search must not
  -- delete the standing brief the call center is working from it.
  saved_search_id uuid,

  -- The requirement, in TYPED COLUMNS (§10's whole point). Extracted from the
  -- client's search filters AT WRITE TIME, never parsed out of
  -- saved_searches.filters at queue time — that blob is untyped and the two
  -- clients write different shapes into it, so a read-time parse would break
  -- silently the next time either shape moved.
  purpose        public."ListingPurpose",
  -- No NOT NULL and no default, matching exactly what the Prisma migration
  -- creates: Prisma reads a NULL scalar list as [], and adding a default here
  -- would show up forever as schema drift against the datamodel.
  property_types public."PropertyType"[],

  -- sub_city_id is the customer's stated preference and a real FK because it is
  -- user input that must be valid. city_id is a DENORMALIZED copy of that
  -- sub-city's city, mirroring leads.city_id and non-FK for the same reason: it
  -- is the ONLY way the call-center queue can scope agents, since this row has no
  -- listing to reach a city through.
  sub_city_id uuid,
  city_id     uuid,

  budget_min    numeric(15,2),
  budget_max    numeric(15,2),
  bedrooms_min  integer,
  bathrooms_min integer,
  area_min      integer,
  area_max      integer,

  -- Stated on the find-me form itself, NOT derivable from any search filter —
  -- which is why the feature is a form, not a "follow up on this search" flag.
  -- These seed the matched lead's qualification columns directly.
  move_in_from   date,
  move_in_to     date,
  occupant_count integer,
  notes          text,

  status public."PropertyRequestStatus" not null default 'pending',

  matched_lead_id uuid,
  matched_at      timestamptz,
  matched_by_id   uuid,

  -- Closed without a match. A reason is required by the action so a dead brief is
  -- explained rather than silently dropping out of a queue that never expires.
  closed_reason text,
  closed_at     timestamptz,
  closed_by_id  uuid,

  created_at timestamptz not null default now()
);

do $$ begin
  alter table public.property_requests
    add constraint fk_property_request_prospect
    foreign key (authenticated_prospect_id) references public.profiles(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.property_requests
    add constraint fk_property_request_customer_identity
    foreign key (customer_identity_id) references public.customer_identities(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.property_requests
    add constraint fk_property_request_saved_search
    foreign key (saved_search_id) references public.saved_searches(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.property_requests
    add constraint fk_property_request_sub_city
    foreign key (sub_city_id) references public.sub_cities(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.property_requests
    add constraint fk_property_request_lead
    foreign key (matched_lead_id) references public.leads(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.property_requests
    add constraint fk_property_request_matched_by
    foreign key (matched_by_id) references public.profiles(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.property_requests
    add constraint fk_property_request_closed_by
    foreign key (closed_by_id) references public.profiles(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

create index if not exists property_requests_status_created_at_idx
  on public.property_requests (status, created_at);
create index if not exists property_requests_city_id_idx
  on public.property_requests (city_id);
create index if not exists property_requests_sub_city_id_idx
  on public.property_requests (sub_city_id);
create index if not exists property_requests_customer_identity_id_idx
  on public.property_requests (customer_identity_id);
create index if not exists property_requests_authenticated_prospect_id_idx
  on public.property_requests (authenticated_prospect_id);

-- Deny-by-default, like every other portal-written table: RLS on with no policy =
-- anon/authenticated via PostgREST get zero rows. The portal writes through the
-- Prisma pooler role (bypasses RLS) and the RPC below is SECURITY DEFINER, so
-- neither is affected. Mobile never inserts here directly.
alter table public.property_requests enable row level security;

commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. create_find_me_request RPC (anon + authenticated) — the mobile write path.
--
-- marketplace-app cannot import @Gezalink/api (CLAUDE.md), so it submits through
-- this function while the portal submits through public/find-me.ts. Both write the
-- same typed columns; each maps ITS OWN filter shape before getting here, which is
-- exactly §10's "extract at write time".
--
-- IDENTITY IS LOOKUP-ONLY here, deliberately. It matches an existing identity by
-- the caller's profile or a normalized phone, and NEVER creates one — identity
-- creation, normalization and the never-auto-merge rule all live in the TypeScript
-- resolver, which stays the single writer (Phase 2's own posture, and the same
-- stance 2026-09-23-customer-identity-continuity.sql took inside
-- _attach_or_create_offer_lead). A mobile brief that finds no existing identity is
-- simply linked later, when an agent captures the customer's details.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.create_find_me_request(
  p_contact        text,
  p_name           text default null,
  p_purpose        text default null,
  p_property_types text[] default null,
  p_sub_city_id    uuid default null,
  p_budget_min     numeric default null,
  p_budget_max     numeric default null,
  p_bedrooms_min   integer default null,
  p_bathrooms_min  integer default null,
  p_area_min       integer default null,
  p_area_max       integer default null,
  p_move_in_from   date default null,
  p_move_in_to     date default null,
  p_occupant_count integer default null,
  p_notes          text default null,
  p_saved_search_id uuid default null,
  p_device_id      text default null,
  -- The two clients disagree on how they hold a sub-city: the portal's filters
  -- carry sub_city_id, marketplace-app's carry the NAME (types/search.ts
  -- `subcity?: string`). Resolving the name here rather than making the app look
  -- it up first keeps it to one round trip and keeps the mapping in one place.
  -- Used only when p_sub_city_id is null.
  p_sub_city_name  text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contact     text;
  v_digits      text;
  v_phone       text;
  v_identity    uuid;
  v_city        uuid;
  v_sub_city    uuid;
  v_saved       uuid;
  v_types       public."PropertyType"[];
  v_purpose     public."ListingPurpose";
  v_recent      integer;
  v_existing    uuid;
  v_id          uuid;
  v_budget_min  numeric;
  v_budget_max  numeric;
begin
  v_contact := nullif(btrim(coalesce(p_contact, '')), '');
  if v_contact is null then
    raise exception 'contact_required' using errcode = 'P0001';
  end if;

  -- Normalize an Ethiopian phone to the SAME +251XXXXXXXXX spelling
  -- profiles.phone_number and customer_contact_points.value use. Anything that is
  -- not phone-shaped (a Telegram handle) is stored verbatim and simply does not
  -- participate in the identity lookup below — the agent links it on the call.
  v_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
  v_phone := case
    when v_digits ~ '^251[79][0-9]{8}$'  then '+' || v_digits
    when v_digits ~ '^0[79][0-9]{8}$'    then '+251' || substring(v_digits from 2)
    when v_digits ~ '^[79][0-9]{8}$'     then '+251' || v_digits
    else null
  end;

  -- Per-device velocity guard. Lower than create_contact_attempt's 10/hour: a
  -- brief is a considered request, not a tap, so a burst is far more likely abuse.
  if p_device_id is not null then
    select count(*) into v_recent
      from public.property_requests
     where device_id = p_device_id
       and created_at > now() - interval '1 hour';
    if v_recent >= 3 then
      raise exception 'rate_limited' using errcode = 'P0003';
    end if;
  end if;

  -- Validate the sub-city and denormalize its city (the queue's only scope key).
  -- An unrecognised sub-city is DROPPED, not fatal: losing one filter degrades the
  -- brief, rejecting it loses the customer.
  if p_sub_city_id is not null then
    select sc.id, sc.city_id into v_sub_city, v_city
      from public.sub_cities sc where sc.id = p_sub_city_id;
  elsif nullif(btrim(coalesce(p_sub_city_name, '')), '') is not null then
    select sc.id, sc.city_id into v_sub_city, v_city
      from public.sub_cities sc
     where lower(sc.name) = lower(btrim(p_sub_city_name))
     order by sc.is_active desc
     limit 1;
  end if;

  -- Saved-search provenance, only when it really belongs to the caller.
  if p_saved_search_id is not null and auth.uid() is not null then
    select ss.id into v_saved
      from public.saved_searches ss
     where ss.id = p_saved_search_id and ss.profile_id = auth.uid();
  end if;

  -- Identity: LOOKUP ONLY, strongest signal first (profile, then phone).
  if auth.uid() is not null then
    select ci.id into v_identity
      from public.customer_identities ci where ci.profile_id = auth.uid();
  end if;
  if v_identity is null and v_phone is not null then
    select cp.customer_identity_id into v_identity
      from public.customer_contact_points cp
     where cp.value = v_phone and cp.channel <> 'telegram'
     limit 1;
  end if;

  -- Coerce the caller's strings into the enums, dropping anything unrecognised
  -- rather than failing the whole brief (same tolerance the portal mapper has:
  -- losing one filter degrades the brief, rejecting it loses the customer).
  if p_purpose in ('sale', 'rent') then
    v_purpose := p_purpose::public."ListingPurpose";
  end if;
  select coalesce(array_agg(t::public."PropertyType"), '{}')
    into v_types
    from unnest(coalesce(p_property_types, '{}')) as t
   where t in ('house', 'apartment', 'condo', 'commercial', 'land');

  -- Swap an inverted band rather than storing a brief that can never match.
  v_budget_min := p_budget_min;
  v_budget_max := p_budget_max;
  if v_budget_min is not null and v_budget_max is not null and v_budget_min > v_budget_max then
    select v_budget_max, v_budget_min into v_budget_min, v_budget_max;
  end if;

  -- Merge, not fork: a customer refining their brief is ONE brief, and two open
  -- briefs for one person would be worked twice by two agents. Only possible when
  -- we know who they are; an unidentifiable guest legitimately gets a new row.
  if v_identity is not null then
    select pr.id into v_existing
      from public.property_requests pr
     where pr.customer_identity_id = v_identity and pr.status = 'pending'
     order by pr.created_at desc
     limit 1;
  end if;

  if v_existing is not null then
    update public.property_requests set
      prospect_name = nullif(btrim(coalesce(p_name, '')), ''),
      prospect_contact = coalesce(v_phone, v_contact),
      device_id = nullif(p_device_id, ''),
      authenticated_prospect_id = auth.uid(),
      saved_search_id = v_saved,
      purpose = v_purpose,
      property_types = v_types,
      sub_city_id = v_sub_city,
      city_id = v_city,
      budget_min = v_budget_min,
      budget_max = v_budget_max,
      bedrooms_min = p_bedrooms_min,
      bathrooms_min = p_bathrooms_min,
      area_min = p_area_min,
      area_max = p_area_max,
      move_in_from = p_move_in_from,
      move_in_to = p_move_in_to,
      occupant_count = p_occupant_count,
      notes = nullif(btrim(coalesce(p_notes, '')), '')
    where id = v_existing;
    return jsonb_build_object('property_request_id', v_existing, 'merged', true);
  end if;

  insert into public.property_requests (
    prospect_name, prospect_contact, device_id, authenticated_prospect_id,
    customer_identity_id, saved_search_id,
    purpose, property_types, sub_city_id, city_id,
    budget_min, budget_max, bedrooms_min, bathrooms_min, area_min, area_max,
    move_in_from, move_in_to, occupant_count, notes
  ) values (
    nullif(btrim(coalesce(p_name, '')), ''), coalesce(v_phone, v_contact),
    nullif(p_device_id, ''), auth.uid(),
    v_identity, v_saved,
    v_purpose, v_types, v_sub_city, v_city,
    v_budget_min, v_budget_max, p_bedrooms_min, p_bathrooms_min, p_area_min, p_area_max,
    p_move_in_from, p_move_in_to, p_occupant_count,
    nullif(btrim(coalesce(p_notes, '')), '')
  )
  returning id into v_id;

  return jsonb_build_object('property_request_id', v_id, 'merged', false);
end;
$$;

grant execute on function public.create_find_me_request(
  text, text, text, text[], uuid, numeric, numeric, integer, integer, integer, integer,
  date, date, integer, text, uuid, text, text
) to anon, authenticated;
