-- Surface video on the tenant-facing mobile_listing_media view (2026-07-31).
--
-- `listing_media` gained media_type/provider/status in the 20260724000000_listing_media_video_support
-- migration (R2-backed broker video upload), but `mobile_listing_media` — the anon/authenticated
-- read view the marketplace app queries — was never updated, so tenants can't see a listing's
-- video at all yet. This adds `media_type` so the client can tell a video row from a photo row
-- (both resolve through the same storage_url -> resolveMediaUrl() path; R2 keys are served via
-- EXPO_PUBLIC_MEDIA_CDN_BASE exactly like Supabase Storage keys).
--
-- Also restricts rows to status = 'ready': a video that's still uploading (`pending`) or that
-- failed the server-side size check (`failed`) must never surface as a broken/empty player.
-- Existing image rows are unaffected — they default to status = 'ready'.
--
-- media_type is appended at the END of the column list (CREATE OR REPLACE VIEW requires existing
-- columns to keep their order/type).

create or replace view public.mobile_listing_media as
select lm.listing_id, lm.storage_url, lm.is_primary, lm.sort_order, lm.media_type
from public.listing_media lm
join public.listings l on l.id = lm.listing_id
where l.is_public = true and l.status = 'active' and l.deleted_at is null
  and lm.status = 'ready';
grant select on public.mobile_listing_media to anon, authenticated;
