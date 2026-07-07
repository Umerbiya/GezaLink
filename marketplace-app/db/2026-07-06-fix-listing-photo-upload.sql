-- Gezalink mobile: ensure owner listing-photo UPLOADS actually reach storage.
--
-- Symptom: an owner adds a listing WITH photos, but no image shows anywhere
-- (app feed, listing detail, or the web apps). Diagnosis on project
-- axsprpztosatvolqnyvm found ZERO uploaded objects — every listing_media row
-- still points at the seed Unsplash URLs. The mobile create flow uploads photos
-- "best-effort" and swallowed the error, so the failure was invisible.
--
-- Root cause: the storage.objects INSERT policy that lets authenticated users
-- write into media/listings/... was skipped when 2026-07-05-boost-and-listing-media.sql
-- ran (that file wraps the CREATE POLICY in an `insufficient_privilege` catch and
-- only emits a NOTICE). Without it, supabase.storage.upload() fails with an RLS
-- error and the photo never lands.
--
-- Run this in the Supabase SQL editor (runs privileged, so the policy is NOT
-- skipped). Idempotent — safe to re-run.

-- 1. Make sure the public `media` bucket exists and is public (read-by-URL).
insert into storage.buckets (id, name, public)
values ('media', 'media', true)
on conflict (id) do update set public = true;

-- 2. Allow signed-in users to upload into media/listings/... .
drop policy if exists "mobile_owner_upload_listing_media" on storage.objects;
create policy "mobile_owner_upload_listing_media"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = 'listings');

-- 3. Explicit public SELECT so the object is readable (public buckets already
--    serve /object/public/ URLs, but this keeps listing/reads consistent).
drop policy if exists "media_public_read" on storage.objects;
create policy "media_public_read"
  on storage.objects for select to public
  using (bucket_id = 'media');
