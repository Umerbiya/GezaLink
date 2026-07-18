-- Gezalink: normalize listing_media.storage_url (and watermarked_url) to bare
-- object keys. Historically the marketplace-app owner upload path stored the
-- full Supabase public URL, while the partner-app broker RPC stored the bare
-- key — leaving the column with two incompatible formats. Bare keys are the
-- host-portable form (project.md §5.6) and the format assumed by the mobile
-- client's resolveMediaUrl(), which falls back to Supabase getPublicUrl or the
-- EXPO_PUBLIC_MEDIA_CDN_BASE prefix.
--
-- Idempotent: rows already storing a bare key are skipped by the WHERE clause.
-- Safe to re-run.
--
-- APPLY to the shared project.

begin;

-- Strip the Supabase public storage prefix from any row that still holds a
-- full URL. Matches:
--   https://<project>.supabase.co/storage/v1/object/public/media/<key>
-- and rewrites the row to just <key>.
update public.listing_media
   set storage_url = regexp_replace(
         storage_url,
         '^https?://[^/]+/storage/v1/object/public/media/',
         ''
       )
 where storage_url ~ '^https?://[^/]+/storage/v1/object/public/media/';

update public.listing_media
   set watermarked_url = regexp_replace(
         watermarked_url,
         '^https?://[^/]+/storage/v1/object/public/media/',
         ''
       )
 where watermarked_url ~ '^https?://[^/]+/storage/v1/object/public/media/';

commit;
