-- partner-app Offers tab: filter pills (All/Pending/Accepted/Declined), matching
-- the Deals tab's server-side bucket filter (list_broker_deals p_bucket).
--
-- owner_list_offers gains a p_bucket param, applied alongside the existing
-- keyset cursor so pagination stays correct per-bucket (a sparse bucket like
-- 'accepted' pages through only matching rows, not the caller's full mixed-status
-- history). Bucket grouping:
--   pending  — awaiting_owner, awaiting_tenant, ghost (still under negotiation)
--   accepted — accepted
--   declined — declined, withdrawn, auto_declined, fell_through, expired
--     (fell_through groups here: it passed through `accepted` but never became a
--     live deal, so from a list-filter standpoint it's "closed, not accepted")
--   all      — no filter (default, preserves existing callers)
--
-- Dropped and recreated (not just replaced) because the new param changes the
-- signature — PostgREST would otherwise see two candidate overloads, same as
-- 2026-08-08-offer-pagination.sql. SELECT shape/scoping preserved verbatim from
-- that migration. Function body only, no schema change, no Prisma migration.
-- Idempotent; APPLY to the shared Supabase project.

begin;

drop function if exists public.owner_list_offers(int, timestamptz, uuid);
create or replace function public.owner_list_offers(
  p_limit             int         default 20,
  p_cursor_updated_at timestamptz default null,
  p_cursor_id         uuid        default null,
  p_bucket            text        default 'all'
)
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.updated_at desc, t.id desc), '[]'::json)
  from (
    select
      ofr.id, ofr.listing_id,
      ofr.current_amount::text as current_amount,
      ofr.status::text as status, ofr.last_actor_role::text as last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      p.full_name as tenant_name,
      l.title as listing_title, l.price::text as listing_price
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    join public.profiles p on p.id = ofr.tenant_id
    where coalesce(l.local_broker_id, l.owner_id) = auth.uid()
      and (
        coalesce(p_bucket, 'all') = 'all'
        or (p_bucket = 'pending' and ofr.status in ('awaiting_owner', 'awaiting_tenant', 'ghost'))
        or (p_bucket = 'accepted' and ofr.status = 'accepted')
        or (p_bucket = 'declined' and ofr.status in ('declined', 'withdrawn', 'auto_declined', 'fell_through', 'expired'))
      )
      and (
        p_cursor_updated_at is null
        or (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id)
      )
    order by ofr.updated_at desc, ofr.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;

grant execute on function public.owner_list_offers(int, timestamptz, uuid, text) to authenticated;

commit;
