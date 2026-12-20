-- Video audit, pass 2 (dec-20): the two legacy RPCs that INSERT a `listing_media` row become `gone_upgrade_required` stubs.
--
-- `owner_add_listing_media` (a photo) and `owner_request_video_upload` (a video) are the v1 writers of shipped builds. Each inserts
-- the row with no look at the listing's status and no revision, so on a published listing it would put a photo or a video in front of
-- seekers without the review the service applies (R3.5 for photos, the video review of `20261227100000_v2_video_review`).
--
-- They cannot do that today, and this migration makes sure they never can: each one opens with `role = 'local_broker'`, a value the
-- v2 `UserRole` enum no longer has, so on a migrated database every call fails with `invalid input value for enum "UserRole"` (a 500
-- for an installed build, never a row). No current app calls either (the lister screens use the contract-first `listings.addMedia` and
-- `listings.requestVideo`), so nothing legitimate is lost. Same signature and defaults, so the routes, `signatures.generated.ts` and
-- the generated client do not change; apps/api maps the error to 410, like the other compatibility stubs, until S7.3 removes both.
--
-- The other `owner_*_media` RPCs only read, delete or reorder rows the caller already owns and are not touched.

CREATE OR REPLACE FUNCTION public.owner_add_listing_media(p_listing_id uuid, p_storage_url text, p_is_primary boolean DEFAULT false, p_sort_order integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;

CREATE OR REPLACE FUNCTION public.owner_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
AS $fn$
BEGIN
  RAISE EXCEPTION 'gone_upgrade_required';
END;
$fn$;
