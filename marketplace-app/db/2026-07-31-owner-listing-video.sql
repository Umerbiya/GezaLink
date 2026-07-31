-- Owner (direct-owner) video upload for marketplace-app listings (2026-07-31).
--
-- Mirrors the broker video path (partner-app/db/2026-07-24-listing-video-upload.sql)
-- for the owner self-listing flow. Video rows share the listing_media table with
-- photos (media_type='video', provider='r2', status lifecycle pending->ready).
--
-- The heavy lifting (SigV4 presign + post-upload HeadObject/size check) happens in
-- the SHARED presign-video-upload Edge Function — it authorizes purely on
-- listing_media.uploaded_by_id = auth.uid() and media_type='video', so it works
-- unchanged for owner-inserted rows (owner_request_video_upload sets
-- uploaded_by_id = auth.uid()). Nothing broker-specific needed here.
--
-- Three RPCs + one fix:
--   * owner_request_video_upload  — authorize owner, enforce one-video-per-listing,
--                                   insert the `pending` placeholder row.
--   * owner_delete_listing_video  — remove the owner's video row.
--   * owner_get_listing_video     — read the single (non-failed) video for the edit form.
--   * owner_list_listing_media    — FIX: scope to media_type='image' so the photo
--                                   manager never renders a video row as a broken image
--                                   (or lets it be set as cover / reordered).
--
-- Video rows are inserted with watermark_status='applied' (videos are never
-- watermarked; skips trg_watermark_media) and sort_order = -1 (sorts first in every
-- `ORDER BY sort_order` gallery query with no reader changes required).
--
-- SECURITY DEFINER, ownership-checked against auth.uid(). Idempotent. APPLY to the
-- shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_request_video_upload — authorize + one-video rule + placeholder row.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_request_video_upload(
  p_listing_id uuid,
  p_content_type text,
  p_size_bytes int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
  v_ext   text;
  v_key   text;
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  if p_content_type not in ('video/mp4', 'video/webm') then
    raise exception 'unsupported_format';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 50 * 1024 * 1024 then
    raise exception 'file_too_large';
  end if;

  if exists (
    select 1 from public.listing_media
    where listing_id = p_listing_id and media_type = 'video' and status <> 'failed'
  ) then
    raise exception 'video_already_exists';
  end if;

  v_ext := case when p_content_type = 'video/webm' then 'webm' else 'mp4' end;
  v_key := 'videos/' || p_listing_id || '/' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 8) || '.' || v_ext;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url, upload_source,
    is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes
  ) values (
    p_listing_id, v_key, 'applied', v_key, 'owner_upload',
    false, -1, v_uid, 'video', 'r2', 'pending', p_size_bytes
  ) returning id into v_id;

  return jsonb_build_object('media_id', v_id, 'object_key', v_key, 'content_type', p_content_type);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_delete_listing_video — remove the owner's video row.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_delete_listing_video(p_media_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
begin
  select l.owner_id into v_owner
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and m.media_type = 'video' and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id and media_type = 'video';
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_get_listing_video — the single (non-failed) video for the edit form.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_get_listing_video(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_out   jsonb;
begin
  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
    into v_out
  from public.listing_media m
  where m.listing_id = p_listing_id and m.media_type = 'video' and m.status <> 'failed'
  limit 1;

  return v_out; -- null when the listing has no video
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_list_listing_media — FIX: scope to photos only. A video row shares the
-- table but must never appear in the photo manager (it would render as a broken
-- image and be set-as-cover/reorderable). Videos are managed via the RPCs above.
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
    from public.listing_media
    where listing_id = p_listing_id and media_type = 'image'
  ) t;
  return v_out;
end;
$$;

grant execute on function public.owner_request_video_upload(uuid, text, int) to authenticated;
grant execute on function public.owner_delete_listing_video(uuid) to authenticated;
grant execute on function public.owner_get_listing_video(uuid) to authenticated;
grant execute on function public.owner_list_listing_media(uuid) to authenticated;

commit;
