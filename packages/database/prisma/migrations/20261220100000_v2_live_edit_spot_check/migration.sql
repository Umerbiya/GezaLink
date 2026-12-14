-- R3.4 (dec-13, AUD-007): the text policy runs on every live edit.
--
-- A wording edit to an active / under_offer listing is checked by `updateListing` before it is written (a `fail` is refused in
-- TypeScript). A `warn` (a phone number, a link, a flagged word) is written, and this door queues one afterthought review for a
-- moderator, like the sampled auto-publishes of S3.2: the same queue, the same `_review_spot_check` closes it.
--
--  1. `live_edit` joins the triggers a recorded check run may carry (the run the spot check points at).
--  2. `_request_live_edit_spot_check(listing, run)`: the lister's door to `listing_spot_checks`, which `authenticated` cannot write.
--     It queues a row only when the listing is live, the run is a recorded `live_edit` run of THIS listing, and the listing has no
--     open spot check already (so the queue cannot flood: one open sample per listing, whatever put it there). Returns whether a
--     row was queued.

ALTER TABLE public.listing_moderation_checks DROP CONSTRAINT ck_listing_check_trigger;
ALTER TABLE public.listing_moderation_checks
  ADD CONSTRAINT ck_listing_check_trigger CHECK (trigger IN ('submit', 'resubmit', 'renew', 'material_edit', 'recheck', 'live_edit'));

CREATE OR REPLACE FUNCTION public._request_live_edit_spot_check(p_listing uuid, p_run uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_status public."ListingStatus";
  v_owner  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  -- the listing row lock serialises two edits of one listing, so they cannot both see "no open spot check"
  SELECT l.status, l.owner_id INTO v_status, v_owner FROM public.listings l WHERE l.id = p_listing AND l.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_owner <> v_uid THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF v_status NOT IN ('active', 'under_offer') THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.listing_moderation_checks c
                  WHERE c.listing_id = p_listing AND c.run_id = p_run AND c.trigger = 'live_edit') THEN
    RAISE EXCEPTION 'checks_stale';
  END IF;
  IF EXISTS (SELECT 1 FROM public.listing_spot_checks s WHERE s.listing_id = p_listing AND s.reviewed_at IS NULL) THEN
    RETURN false;
  END IF;
  INSERT INTO public.listing_spot_checks (listing_id, run_id) VALUES (p_listing, p_run);
  RETURN true;
END
$function$;
REVOKE ALL ON FUNCTION public._request_live_edit_spot_check(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._request_live_edit_spot_check(uuid, uuid) TO authenticated, service_role;
