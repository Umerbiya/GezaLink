-- Gezalink mobile: manage EXISTING listing photos — list, delete, set cover,
-- reorder. Complements owner_add_listing_media (2026-07-05-boost-and-listing-media.sql).
--
-- The public read path now honours sort_order (cover = is_primary first, then
-- sort_order), so reordering is visible in the app gallery. Deleting the cover
-- promotes the next photo so a listing is never left without a cover.
--
-- SECURITY DEFINER, ownership-checked against auth.uid(). Idempotent. APPLY to
-- the shared project. NOTE: these delete the listing_media ROW; the underlying
-- storage object is left for the media-reconcile cron to sweep.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- Public media view: expose sort_order so the app can order the gallery.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.mobile_listing_media as
select lm.listing_id, lm.storage_url, lm.is_primary, lm.sort_order
from public.listing_media lm
join public.listings l on l.id = lm.listing_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null;
grant select on public.mobile_listing_media to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_list_listing_media — the caller's photos for one listing.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_list_listing_media(p_listing_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_out   json;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select coalesce(json_agg(row_to_json(t) order by t.is_primary desc, t.sort_order asc, t.created_at asc), '[]'::json)
    into v_out
  from (
    select id, storage_url, is_primary, sort_order, created_at
    from public.listing_media where listing_id = p_listing_id
  ) t;
  return v_out;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_delete_listing_media — remove one photo; promote a new cover if needed.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_delete_listing_media(p_media_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner   uuid;
  v_listing uuid;
  v_primary boolean;
begin
  select l.owner_id, m.listing_id, m.is_primary
    into v_owner, v_listing, v_primary
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id;

  -- If the cover was removed, promote the next photo so a cover always exists.
  if v_primary then
    update public.listing_media set is_primary = true
    where id = (
      select id from public.listing_media
      where listing_id = v_listing
      order by sort_order asc, created_at asc
      limit 1
    );
  end if;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_set_primary_media — make one photo the cover.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_set_primary_media(p_media_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner   uuid;
  v_listing uuid;
begin
  select l.owner_id, m.listing_id into v_owner, v_listing
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media set is_primary = false where listing_id = v_listing;
  update public.listing_media set is_primary = true  where id = p_media_id;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_set_media_order — rewrite sort_order from a full ordered id list.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_set_media_order(p_listing_id uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media m
     set sort_order = t.ord - 1
  from unnest(p_ids) with ordinality as t(mid, ord)
  where m.id = t.mid and m.listing_id = p_listing_id;
end;
$$;

grant execute on function public.owner_list_listing_media(uuid) to authenticated;
grant execute on function public.owner_delete_listing_media(uuid) to authenticated;
grant execute on function public.owner_set_primary_media(uuid) to authenticated;
grant execute on function public.owner_set_media_order(uuid, uuid[]) to authenticated;

commit;
