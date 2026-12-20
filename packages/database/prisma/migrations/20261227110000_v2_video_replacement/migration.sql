-- Video audit, pass 2 (dec-20): a replacement video waits beside the live one, the confirm of an upload is one SQL door, and abandoned
-- slots are cleaned in SQL.
--
-- Builds on `20261227100000_v2_video_review` (a video added to a published listing waits for a moderator, and the database refuses an
-- unreviewed video row from a signed-in writer). Three things were left open there:
--
--   1. Replacing a video was "delete the live one now, the new one waits": seekers saw no video in between, and a rejected replacement
--      left the lister with nothing. One unique index (`listing_media_one_video_per_listing`) allowed only one non-failed video a listing.
--   2. `POST /v1/media/video/confirm` flipped a row to `ready` with a plain UPDATE from the API: nothing stopped a row that was created
--      while the listing was a draft from going live unreviewed if the upload finished after the listing was approved, and a waiting row
--      whose revision was approved before its upload finished was released and could be confirmed into a live video unseen.
--   3. The cleanup cron skipped every stale row that waits on a revision, so a dead upload could hold a revision open for ever.

-- 1. one LIVE video and one WAITING video a listing --------------------------------------------------------------------------------
-- A video that names no revision is the one seekers see (or will, once its upload is confirmed); a video that names a revision is a
-- replacement (or the first video of a published listing) waiting for a moderator. A failed upload holds neither slot.
DROP INDEX IF EXISTS public.listing_media_one_video_per_listing;
CREATE UNIQUE INDEX IF NOT EXISTS listing_media_one_live_video
  ON public.listing_media (listing_id)
  WHERE media_type = 'video' AND status <> 'failed' AND pending_revision_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS listing_media_one_waiting_video
  ON public.listing_media (listing_id)
  WHERE media_type = 'video' AND status <> 'failed' AND pending_revision_id IS NOT NULL;

-- 2. what applying or ending a revision does to its media ------------------------------------------------------------------------
-- The photo logic is the one of `20261221100000_v2_media_pending_revision`; the video rules are new:
--   * applied: a waiting video that was never confirmed (`pending`, or `failed`) has been seen by nobody and is DROPPED, not released
--     (releasing it would let a later confirm put an unseen video live); a confirmed one REPLACES the listing's live video, which is
--     deleted first (its object is left to `media-reconcile`, which reaps an object no row names) and then released;
--   * rejected or withdrawn: every waiting row is deleted, as before (the live video is untouched);
--   * superseded: the next revision takes the media on (`_revision_media_carry`), as before.
CREATE OR REPLACE FUNCTION public.fn_revision_media_follow_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_primary text;
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;

  IF NEW.status = 'applied' THEN
    -- the photos the lister took out while the revision waited (they stayed public until now)
    DELETE FROM public.listing_media m
     WHERE m.listing_id = NEW.listing_id
       AND m.id::text IN (SELECT jsonb_array_elements_text(coalesce(NEW.changes -> 'media' -> 'remove', '[]'::jsonb)));

    -- the waiting video: an unconfirmed one is dropped, a confirmed one takes the live video's place
    DELETE FROM public.listing_media
     WHERE pending_revision_id = NEW.id AND media_type = 'video' AND status <> 'ready';
    IF EXISTS (SELECT 1 FROM public.listing_media w WHERE w.pending_revision_id = NEW.id AND w.media_type = 'video') THEN
      DELETE FROM public.listing_media o
       WHERE o.listing_id = NEW.listing_id AND o.media_type = 'video' AND o.pending_revision_id IS NULL;
    END IF;

    UPDATE public.listing_media SET pending_revision_id = NULL WHERE pending_revision_id = NEW.id;

    -- what a moderator has now seen is the approved set
    UPDATE public.listings l
       SET approved_media_ids = coalesce((SELECT array_agg(m.id ORDER BY m.sort_order, m.created_at, m.id)
                                            FROM public.listing_media m
                                           WHERE m.listing_id = l.id AND m.media_type = 'image' AND m.pending_revision_id IS NULL), '{}')
     WHERE l.id = NEW.listing_id;

    -- the cover the lister chose among the waiting photos, else any cover the removals left standing
    v_primary := NEW.changes -> 'media' ->> 'primary';
    IF v_primary IS NOT NULL AND EXISTS (SELECT 1 FROM public.listing_media m WHERE m.id::text = v_primary AND m.listing_id = NEW.listing_id) THEN
      UPDATE public.listing_media m SET is_primary = (m.id::text = v_primary)
       WHERE m.listing_id = NEW.listing_id AND m.media_type = 'image';
    ELSIF NOT EXISTS (SELECT 1 FROM public.listing_media m WHERE m.listing_id = NEW.listing_id AND m.media_type = 'image' AND m.is_primary) THEN
      UPDATE public.listing_media SET is_primary = true
       WHERE id = (SELECT m.id FROM public.listing_media m WHERE m.listing_id = NEW.listing_id AND m.media_type = 'image'
                    ORDER BY m.sort_order, m.created_at, m.id LIMIT 1);
    END IF;
  ELSIF NEW.status IN ('rejected', 'withdrawn') AND coalesce(NEW.reason_code, '') <> 'superseded' THEN
    -- a revision that is replaced by a newer one hands its photos on (`_revision_media_carry`); any other end deletes them
    DELETE FROM public.listing_media WHERE pending_revision_id = NEW.id;
  END IF;
  RETURN NEW;
END
$function$;

-- 3. the confirm of a video upload: one door -------------------------------------------------------------------------------------
-- Called by `POST /v1/media/video/confirm` (the service role; the route has already checked the caller owns the row and has validated
-- the bytes at `p_new_key`, a copy nobody holds an upload URL for). It moves the row from its upload key to the validated copy and
-- makes it `ready` in one statement, and it holds the review rule at the one moment a video can start to matter:
--   * the listing is a draft, in review, awaiting payment or rejected: the row is ready, and the listing's own review covers it;
--   * the listing is active, under offer or paused and the row names no revision (it was requested while the listing was a draft, and
--     the listing went live before the upload finished): the row joins the listing's pending revision (or opens one) and waits, like
--     any video added to a published listing;
--   * the listing is closed (expired, rented, sold, removed, archived): nothing is made ready.
-- A second confirm of a row that is already ready is not an error and changes nothing ('already_ready'). Returns 'ready', 'held',
-- 'already_ready', 'not_pending', 'not_found', 'listing_closed' or 'conflict' (another video already waits on the revision).
CREATE OR REPLACE FUNCTION public._confirm_video(p_media_id uuid, p_old_key text, p_new_key text, p_size bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row  public.listing_media%ROWTYPE;
  v_status text;
  v_owner uuid;
  v_rev  uuid;
BEGIN
  SELECT m.* INTO v_row FROM public.listing_media m
   WHERE m.id = p_media_id AND m.media_type = 'video' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_row.status = 'ready' THEN RETURN 'already_ready'; END IF;
  IF v_row.status <> 'pending' OR v_row.storage_url <> p_old_key THEN RETURN 'not_pending'; END IF;

  SELECT l.status::text, l.owner_id INTO v_status, v_owner FROM public.listings l WHERE l.id = v_row.listing_id FOR SHARE;
  IF v_status IS NULL OR v_status IN ('expired', 'rented', 'sold', 'removed', 'archived') THEN RETURN 'listing_closed'; END IF;

  v_rev := v_row.pending_revision_id;
  IF v_rev IS NULL AND v_status IN ('active', 'under_offer', 'paused') THEN
    SELECT r.id INTO v_rev FROM public.listing_revisions r
     WHERE r.listing_id = v_row.listing_id AND r.status = 'pending' FOR UPDATE;
    IF v_rev IS NULL THEN
      INSERT INTO public.listing_revisions (listing_id, requested_by, changes, reasons)
      VALUES (v_row.listing_id, v_owner, '{"listing": {}}'::jsonb, ARRAY['video'])
      RETURNING id INTO v_rev;
    ELSE
      UPDATE public.listing_revisions SET reasons = array_append(reasons, 'video'), updated_at = now()
       WHERE id = v_rev AND NOT ('video' = ANY (reasons));
    END IF;
  END IF;

  UPDATE public.listing_media
     SET status = 'ready', storage_url = p_new_key, watermarked_url = p_new_key, size_bytes = p_size, pending_revision_id = v_rev
   WHERE id = p_media_id;
  RETURN CASE WHEN v_rev IS NOT NULL AND v_row.pending_revision_id IS NULL THEN 'held' ELSE 'ready' END;
EXCEPTION WHEN unique_violation THEN
  RETURN 'conflict';
END
$function$;

-- 4. abandoned video slots -------------------------------------------------------------------------------------------------------
-- Deletes the `pending` and `failed` video rows older than `p_older_than` (an upload that was never confirmed, a confirm that failed),
-- INCLUDING the ones that wait on a revision, which `media-reconcile` could not touch before (deleting such a row from the outside
-- leaves a revision that names a video it no longer has). For each pending revision that lost a video this way: a revision that was
-- only about the video and holds nothing else is withdrawn (`superseded`: its media is already gone), and one that has other reasons
-- stops naming `video`. Returns how many rows it deleted. The objects they pointed to are the orphan sweep's.
CREATE OR REPLACE FUNCTION public._prune_stale_video_slots(p_older_than interval DEFAULT interval '24 hours')
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_deleted integer;
  v_revs uuid[];
  v_rev uuid;
BEGIN
  WITH gone AS (
    DELETE FROM public.listing_media m
     WHERE m.media_type = 'video' AND m.status IN ('pending', 'failed') AND m.created_at < now() - p_older_than
    RETURNING m.pending_revision_id
  )
  SELECT count(*)::integer, array_agg(DISTINCT g.pending_revision_id) FILTER (WHERE g.pending_revision_id IS NOT NULL)
    INTO v_deleted, v_revs FROM gone g;

  FOR v_rev IN
    SELECT r.id FROM public.listing_revisions r WHERE r.id = ANY (coalesce(v_revs, '{}'::uuid[])) AND r.status = 'pending'
  LOOP
    IF EXISTS (SELECT 1 FROM public.listing_media m WHERE m.pending_revision_id = v_rev AND m.media_type = 'video') THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.listing_media m WHERE m.pending_revision_id = v_rev) THEN
      -- it still holds photos: a revision must name a reason (CHECK listing_revisions_reasons_present), and `photos` is the one that is left
      UPDATE public.listing_revisions
         SET reasons = CASE WHEN array_remove(reasons, 'video') = '{}'::text[] THEN ARRAY['photos']::text[] ELSE array_remove(reasons, 'video') END,
             updated_at = now()
       WHERE id = v_rev;
    ELSIF (SELECT reasons FROM public.listing_revisions WHERE id = v_rev) = ARRAY['video']::text[]
          AND (SELECT changes -> 'listing' FROM public.listing_revisions WHERE id = v_rev) IN ('{}'::jsonb, 'null'::jsonb)
          AND coalesce((SELECT changes -> 'media' FROM public.listing_revisions WHERE id = v_rev), '{}'::jsonb) = '{}'::jsonb THEN
      PERFORM set_config('gezalink.transition', 'listing_revision', true);
      UPDATE public.listing_revisions SET status = 'withdrawn', reason_code = 'superseded', updated_at = now() WHERE id = v_rev;
      PERFORM set_config('gezalink.transition', '', true);
    ELSE
      UPDATE public.listing_revisions SET reasons = array_remove(reasons, 'video'), updated_at = now() WHERE id = v_rev;
    END IF;
  END LOOP;
  RETURN v_deleted;
END
$function$;

-- 5. grants ----------------------------------------------------------------------------------------------------------------------
-- The door and the prune are for the API's service role only: `authenticated` never confirms an upload or cleans slots.
REVOKE ALL ON FUNCTION public._confirm_video(uuid, text, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._confirm_video(uuid, text, text, bigint) TO service_role;
REVOKE ALL ON FUNCTION public._prune_stale_video_slots(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._prune_stale_video_slots(interval) TO service_role;
