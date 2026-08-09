-- Gezalink mobile: cursor pagination for the offer list RPCs (P5).
--
-- get_my_offers (tenant's offers) and owner_list_offers (offers on the caller's
-- listings) previously returned the caller's FULL set in one shot. A long-lived
-- tenant or a busy owner/broker accumulates offers indefinitely, so both now take
-- a page size + a keyset cursor and return at most one page, newest-activity first.
--
-- Keyset (not offset): the cursor is the last row's (updated_at, id) pair, and the
-- next page is everything ordered strictly before it — `(updated_at, id) < cursor`.
-- id is the unique tiebreak so rows sharing an updated_at instant page cleanly and
-- nothing is skipped or repeated across pages. Ordering matches the previous
-- behaviour exactly (updated_at desc), so page 1 is unchanged for existing clients
-- that pass no cursor.
--
-- Both are DROPped first: adding defaulted params would otherwise leave the old
-- zero-arg overloads in place (PostgREST would then have two candidates), and the
-- old ones do an unbounded scan. The SELECT shape / scoping is preserved verbatim
-- from each function's latest definition:
--   • owner_list_offers — coalesce(local_broker_id, owner_id) filter
--     (2026-08-08-offer-broker-responder.sql).
--   • get_my_offers     — advisor_name + cover_url (2026-08-02-offer-advisor.sql).
--
-- Function bodies only — no schema/enum/index change — so there is no matching
-- Prisma migration. Idempotent; APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- get_my_offers — the signed-in tenant's offers, one keyset page, newest first.
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.get_my_offers();
create or replace function public.get_my_offers(
  p_limit             int         default 20,
  p_cursor_updated_at timestamptz default null,
  p_cursor_id         uuid        default null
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
      l.title as listing_title, l.price::text as listing_price,
      adv.full_name as advisor_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id and m.media_type = 'image'
        order by m.is_primary desc, m.created_at asc limit 1
      ) as cover_url
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    left join public.profiles adv on adv.id = ofr.assigned_advisor_id
    where ofr.tenant_id = auth.uid()
      and (
        p_cursor_updated_at is null
        or (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id)
      )
    order by ofr.updated_at desc, ofr.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_list_offers — offers on the caller's listings (as owner OR managing
-- broker), one keyset page, newest first. Filter unchanged from broker-responder.
-- ─────────────────────────────────────────────────────────────────────────────
drop function if exists public.owner_list_offers();
create or replace function public.owner_list_offers(
  p_limit             int         default 20,
  p_cursor_updated_at timestamptz default null,
  p_cursor_id         uuid        default null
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
        p_cursor_updated_at is null
        or (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id)
      )
    order by ofr.updated_at desc, ofr.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;

grant execute on function public.get_my_offers(int, timestamptz, uuid) to authenticated;
grant execute on function public.owner_list_offers(int, timestamptz, uuid) to authenticated;

commit;
