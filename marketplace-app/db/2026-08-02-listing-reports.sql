-- Gezalink: tenant listing reports (quality / abuse).
--
-- Tenants file a report from the mobile listing screen by ticking one or more
-- common issues and/or writing a free-text description ("Other"). Admins triage
-- them in the portal (/admin/listing-reports).
--
-- Write path: the SECURITY DEFINER `report_listing` RPC (callable by anon +
-- authenticated). Read/triage path: the portal via Prisma (service role bypasses
-- RLS). RLS is enabled with NO policies, so the table is unreachable except
-- through the definer function and the service role.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'ListingReportStatus') then
    create type public."ListingReportStatus" as enum ('pending', 'reviewed', 'action_taken', 'dismissed');
  end if;
end$$;

create table if not exists public.listing_reports (
  id             uuid primary key default gen_random_uuid(),
  listing_id     uuid not null references public.listings(id) on delete cascade,
  reporter_id    uuid references public.profiles(id) on delete set null,
  reasons        text[] not null default '{}',
  note           text,
  status         public."ListingReportStatus" not null default 'pending',
  reviewed_by_id uuid references public.profiles(id) on delete set null,
  reviewed_at    timestamptz,
  review_note    text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists listing_reports_listing_id_idx on public.listing_reports (listing_id);
create index if not exists listing_reports_status_idx     on public.listing_reports (status);
create index if not exists listing_reports_created_at_idx  on public.listing_reports (created_at desc);

-- Lock the table down: only the definer RPC (and the service role) may touch it.
alter table public.listing_reports enable row level security;

-- ─────────────────────────────────────────────────────────────────────────────
-- report_listing — tenant submits a report. Anonymous allowed (reporter_id NULL).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.report_listing(
  p_listing_id uuid,
  p_reasons    text[],
  p_note       text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_id   uuid;
begin
  if not exists (
    select 1 from public.listings
    where id = p_listing_id and deleted_at is null
  ) then
    raise exception 'not_found';
  end if;

  -- A report must carry at least one reason or a written description.
  if (p_reasons is null or array_length(p_reasons, 1) is null) and v_note is null then
    raise exception 'empty_report';
  end if;

  insert into public.listing_reports (listing_id, reporter_id, reasons, note)
  values (p_listing_id, auth.uid(), coalesce(p_reasons, '{}'), v_note)
  returning id into v_id;

  return v_id;
end;
$$;

grant execute on function public.report_listing(uuid, text[], text) to anon, authenticated;

commit;
