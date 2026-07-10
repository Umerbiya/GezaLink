-- Gezalink mobile: managed-marketplace "Call GezaLink" contact attempts (pr.md Stage 2–3).
--
-- When a tenant taps "Call GezaLink" on a HIGH-VALUE listing (price >=
-- anti_leakage_threshold_etb) the app launches the native dialer AND records a
-- ContactAttempt (status = pending, expires_at = now() + TTL). No Lead / Showing /
-- broker notification exists yet — the call center creates the Lead only after the
-- customer actually reaches them ("Convert to Lead"). Un-answered attempts are swept
-- to `expired` by a cron job after the TTL.
--
-- The `contact_attempts` table + the two SystemConfiguration columns are owned by the
-- Prisma schema (packages/database/prisma/schema.prisma) and normally land via
-- `pnpm db:generate` + db push. This file (re)creates them IDEMPOTENTLY and to the same
-- shape so the RPC is self-contained on the live DB and a later db push is a no-op.

begin;

-- ---------------------------------------------------------------------------
-- SystemConfiguration knobs (Prisma-owned; add if the db push hasn't run yet).
-- ---------------------------------------------------------------------------
alter table public.system_configuration
  add column if not exists call_center_phone text;
alter table public.system_configuration
  add column if not exists contact_attempt_ttl_hours integer not null default 2;

-- ---------------------------------------------------------------------------
-- contact_attempts table + enum (matches the Prisma ContactAttempt model).
-- ---------------------------------------------------------------------------
do $$ begin
  create type public."ContactAttemptStatus" as enum ('pending', 'converted', 'expired');
exception when duplicate_object then null; end $$;

create table if not exists public.contact_attempts (
  id                        uuid primary key default gen_random_uuid(),
  listing_id                uuid not null,
  prospect_contact          text,
  device_id                 text,
  authenticated_prospect_id uuid,
  status                    public."ContactAttemptStatus" not null default 'pending',
  expires_at                timestamptz not null,
  converted_lead_id         uuid,
  converted_at              timestamptz,
  converted_by_id           uuid,
  created_at                timestamptz not null default now(),
  constraint fk_contact_attempt_listing
    foreign key (listing_id) references public.listings(id) on delete cascade,
  constraint fk_contact_attempt_prospect
    foreign key (authenticated_prospect_id) references public.profiles(id) on delete set null,
  constraint fk_contact_attempt_lead
    foreign key (converted_lead_id) references public.leads(id) on delete set null
);

create index if not exists contact_attempts_status_expires_idx
  on public.contact_attempts (status, expires_at);
create index if not exists contact_attempts_listing_created_idx
  on public.contact_attempts (listing_id, created_at);
create index if not exists contact_attempts_prospect_idx
  on public.contact_attempts (authenticated_prospect_id);

-- RLS on with NO policies: the SECURITY DEFINER RPC / service_role are the only
-- write/read paths (same pattern as lead_submission_log).
alter table public.contact_attempts enable row level security;
alter table public.contact_attempts force row level security;

-- ---------------------------------------------------------------------------
-- create_contact_attempt RPC (anon + authenticated).
-- Validates the listing is public + high-value, records the attempt, and returns
-- the call-center phone the client should dial.
-- ---------------------------------------------------------------------------
create or replace function public.create_contact_attempt(
  p_listing_id uuid,
  p_contact text default null,
  p_device_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_price     numeric;
  v_threshold numeric;
  v_ttl       integer;
  v_phone     text;
  v_whatsapp  text;
  v_telegram  text;
  v_recent    integer;
  v_id        uuid;
begin
  -- Runtime config (fall back to sane defaults if the singleton is missing).
  select coalesce(anti_leakage_threshold_etb, 40000),
         coalesce(contact_attempt_ttl_hours, 2),
         call_center_phone,
         company_whatsapp,
         company_telegram
    into v_threshold, v_ttl, v_phone, v_whatsapp, v_telegram
    from public.system_configuration
   where id = 'GLOBAL_SETTINGS';
  v_threshold := coalesce(v_threshold, 40000);
  v_ttl       := coalesce(v_ttl, 2);

  -- Listing must be publicly visible.
  select l.price into v_price
    from public.listings l
   where l.id = p_listing_id
     and l.is_public = true and l.status = 'active' and l.deleted_at is null;
  if v_price is null then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  -- Only high-value listings route through the managed call center.
  if v_price < v_threshold then
    raise exception 'not_high_value' using errcode = 'P0001';
  end if;

  -- Light anti-spam: max 10 attempts per device per hour.
  if p_device_id is not null then
    select count(*) into v_recent
      from public.contact_attempts
     where device_id = p_device_id
       and created_at > now() - interval '1 hour';
    if v_recent >= 10 then
      raise exception 'rate_limited' using errcode = 'P0003';
    end if;
  end if;

  insert into public.contact_attempts (
    listing_id, prospect_contact, device_id, authenticated_prospect_id,
    status, expires_at, created_at
  ) values (
    p_listing_id, nullif(p_contact, ''), nullif(p_device_id, ''), auth.uid(),
    'pending', now() + make_interval(hours => v_ttl), now()
  )
  returning id into v_id;

  return jsonb_build_object(
    'contact_attempt_id', v_id,
    'call_center_phone', nullif(v_phone, ''),
    'company_whatsapp', nullif(v_whatsapp, ''),
    'company_telegram', nullif(v_telegram, '')
  );
end;
$$;

grant execute on function
  public.create_contact_attempt(uuid, text, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Expiry sweep — called by the portal cron. Flips un-answered pending attempts
-- past their TTL to `expired`. Returns the number swept.
-- ---------------------------------------------------------------------------
create or replace function public.expire_contact_attempts()
returns integer
language sql
security definer
set search_path = public
as $$
  with upd as (
    update public.contact_attempts
       set status = 'expired'
     where status = 'pending'
       and expires_at < now()
    returning 1
  )
  select count(*)::int from upd;
$$;

commit;
