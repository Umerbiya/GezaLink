-- Video review (dec-20 video audit): a video added to a published listing goes through the same revision review as a photo set
-- that replaces most of the gallery (R3.5), and the rule is held in the database, not only in the service.
--
-- Why a trigger. The service (`modules/listings/media.ts` `requestVideoSlot`) writes a video added to an `active`, `under_offer` or
-- `paused` listing HIDDEN: `pending_revision_id` names the listing's pending revision, no public read lists it, and a moderator
-- applies or rejects it (`trg_listing_revision_media` releases or deletes it, whatever its type). The rule should not live only in
-- that service: `authenticated` holds INSERT on `listing_media`, and the legacy `owner_request_video_upload` RPC of shipped builds
-- (`/owner/listings/:id/video/presign`) inserts a video row with no status check and no revision. (Today that RPC fails for every
-- caller: its `role = 'local_broker'` test no longer parses against the v2 `UserRole` enum, and S7.3 deletes it. It is not a way in
-- now; this trigger keeps it from becoming one if it is ever repaired.) The trigger makes the database refuse, for every writer
-- that acts as a signed-in user, a video row on a published listing that does not name a pending revision.
--
-- `expired` is in the set because a renewal skips review when the reviewed content is unchanged (`contentUnchangedSinceReview` reads
-- the wording, price and place, not the media), so a video added to an expired listing would go live with the renewal unseen. The
-- service refuses it (`invalid_status`: renew first, then add it, and it waits for review); the trigger is the backstop.
--
-- Writers with no signed-in user (`auth.uid()` is NULL: the service role, a seed, a test fixture) are not touched.

CREATE OR REPLACE FUNCTION public.fn_listing_media_video_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_status text;
BEGIN
  IF NEW.media_type <> 'video' OR NEW.pending_revision_id IS NOT NULL OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT l.status::text INTO v_status FROM public.listings l WHERE l.id = NEW.listing_id;
  IF v_status IN ('active', 'under_offer', 'paused', 'expired') THEN
    RAISE EXCEPTION 'video_requires_review';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_listing_media_video_review() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_listing_media_video_review ON public.listing_media;
CREATE TRIGGER trg_listing_media_video_review
  BEFORE INSERT ON public.listing_media
  FOR EACH ROW
  WHEN (NEW.media_type = 'video')
  EXECUTE FUNCTION public.fn_listing_media_video_review();
