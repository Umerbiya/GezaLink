-- v2 S3.3: the moderation console (docs/nov_30/implementation_plan/stage-3-listings-core.md §S3.3, spec/listing-lifecycle.md §1-2).
--
-- What a moderator needs that `authenticated` cannot read for itself: another person's profile, the audit log, the reports, and
-- the photos of OTHER owners' listings. Row security already lets admin and moderator read every listing, check run, spot check
-- and verification, so those are read through Prisma as the caller. The rest comes through the staff-only functions below, each
-- of which starts with `_require_staff({admin, moderator})` (a signed-in caller who is neither raises `forbidden`, a guest
-- `unauthenticated`), so nothing here widens what a lister, a seeker or finance can see.
--
-- Nothing in this file moves a status. The decisions stay on `_move_listing` (S3.1); the one write below that is not a
-- notification is `_review_spot_check`, which stamps a sampled listing as reviewed.

-- 1. When did the listing enter the queue? ------------------------------------------------------------------------------------
-- "Age in queue" is the moderator's service level, and nothing recorded it: `updated_at` moves on every edit, and a check run
-- is also written by a moderator's re-check. A trigger, not a line in `_move_listing`, so every way into `pending_review`
-- (submit, resubmit, renew, an order confirmation, the legacy RPCs of shipped builds) stamps it.
ALTER TABLE public.listings ADD COLUMN review_queued_at timestamptz;

UPDATE public.listings SET review_queued_at = updated_at WHERE status = 'pending_review';

CREATE OR REPLACE FUNCTION public.fn_stamp_review_queued()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.review_queued_at := now();
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_listings_review_queued
  BEFORE UPDATE OF status ON public.listings
  FOR EACH ROW
  WHEN (NEW.status = 'pending_review' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_stamp_review_queued();

-- 2. The queue ----------------------------------------------------------------------------------------------------------------
-- One row per listing for the tab asked for. `queued_at` is what the tab sorts and ages by: the moment it entered review
-- (pending), the moment it was sampled (spot_check), the moment of the decision (rejected, removed). Pending and spot-check
-- tabs are oldest first, the decided tabs newest first. `trust_kinds` are the verification kinds that count today (approved, not
-- expired); the portal turns them into the badge names, because a badge is derived and never stored.
CREATE OR REPLACE FUNCTION public.moderation_queue(p_tab text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(
   listing_id uuid, title text, price numeric, purpose "ListingPurpose", property_type "PropertyType", status "ListingStatus",
   sub_city_name text, city_name text, cover_key text, photo_count integer,
   owner_id uuid, owner_name text, owner_account_type text, trust_kinds text[],
   check_pass integer, check_warn integer, check_fail integer,
   queued_at timestamptz, decided_by_name text, decision_reason text,
   spot_check_id uuid, open_reports integer, has_pending_revision boolean, total bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  IF p_tab NOT IN ('pending', 'spot_check', 'rejected', 'removed') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'tab';
  END IF;
  RETURN QUERY
  WITH rows AS (
    SELECT l.id AS lid, l.title AS ltitle, l.price AS lprice, l.purpose AS lpurpose, l.property_type AS ltype, l.status AS lstatus,
           sc.name AS sc_name, ct.name AS ct_name,
           (SELECT m.storage_url FROM public.listing_media m
             WHERE m.listing_id = l.id AND m.media_type = 'image'
             ORDER BY m.is_primary DESC, m.sort_order, m.created_at LIMIT 1) AS cover,
           (SELECT count(*)::integer FROM public.listing_media m WHERE m.listing_id = l.id AND m.media_type = 'image') AS photos,
           l.owner_id AS oid, o.full_name AS oname, o.account_type::text AS otype,
           coalesce((SELECT array_agg(DISTINCT v.kind::text ORDER BY v.kind::text) FROM public.verifications v
                      WHERE v.profile_id = l.owner_id AND v.status = 'approved'
                        AND (v.expires_on IS NULL OR v.expires_on >= current_date)), ARRAY[]::text[]) AS kinds,
           coalesce(ck.pass, 0) AS c_pass, coalesce(ck.warn, 0) AS c_warn, coalesce(ck.fail, 0) AS c_fail,
           CASE p_tab WHEN 'pending' THEN coalesce(l.review_queued_at, l.updated_at)
                      WHEN 'spot_check' THEN s.sampled_at
                      ELSE coalesce(d.created_at, l.updated_at) END AS at_time,
           dn.full_name AS dname, coalesce(d.note, l.rejection_reason) AS dreason,
           s.id AS spot_id,
           (SELECT count(*)::integer FROM public.listing_reports r WHERE r.listing_id = l.id AND r.status = 'pending') AS reports,
           EXISTS (SELECT 1 FROM public.listing_revisions r WHERE r.listing_id = l.id AND r.status = 'pending') AS revision
      FROM public.listings l
      JOIN public.sub_cities sc ON sc.id = l.sub_city_id
      JOIN public.cities ct ON ct.id = sc.city_id
      JOIN public.profiles o ON o.id = l.owner_id
      LEFT JOIN LATERAL (
        SELECT x.id, x.sampled_at FROM public.listing_spot_checks x
         WHERE x.listing_id = l.id AND x.reviewed_at IS NULL ORDER BY x.sampled_at DESC LIMIT 1) s ON p_tab = 'spot_check'
      LEFT JOIN LATERAL (
        SELECT a.created_at, a.note, a.actor_id FROM public.audit_logs a
         WHERE a.entity_type = 'listing' AND a.entity_id = l.id
           AND a.action = CASE p_tab WHEN 'rejected' THEN 'listing_rejected' ELSE 'listing_removed' END
         ORDER BY a.created_at DESC LIMIT 1) d ON p_tab IN ('rejected', 'removed')
      LEFT JOIN public.profiles dn ON dn.id = d.actor_id
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE c.status = 'pass')::integer AS pass,
               count(*) FILTER (WHERE c.status = 'warn')::integer AS warn,
               count(*) FILTER (WHERE c.status = 'fail')::integer AS fail
          FROM public.listing_moderation_checks c
         WHERE c.run_id = (SELECT c2.run_id FROM public.listing_moderation_checks c2
                            WHERE c2.listing_id = l.id ORDER BY c2.created_at DESC, c2.id LIMIT 1)) ck ON true
     WHERE l.deleted_at IS NULL
       AND CASE p_tab WHEN 'pending' THEN l.status = 'pending_review'
                      WHEN 'spot_check' THEN s.id IS NOT NULL
                      WHEN 'rejected' THEN l.status = 'rejected'
                      ELSE l.status = 'removed' END
  )
  SELECT r.lid, r.ltitle, r.lprice, r.lpurpose, r.ltype, r.lstatus, r.sc_name, r.ct_name, r.cover, r.photos,
         r.oid, r.oname, r.otype, r.kinds, r.c_pass, r.c_warn, r.c_fail,
         r.at_time, r.dname, r.dreason, r.spot_id, r.reports, r.revision, count(*) OVER ()
    FROM rows r
   ORDER BY CASE WHEN p_tab IN ('pending', 'spot_check') THEN r.at_time END ASC NULLS LAST,
            r.at_time DESC NULLS LAST, r.lid
   LIMIT greatest(least(p_limit, 100), 1) OFFSET greatest(p_offset, 0);
END
$function$;

-- The numbers on the tabs, and the reports waiting. One round trip for the page header.
CREATE OR REPLACE FUNCTION public.moderation_tab_counts()
 RETURNS TABLE(pending integer, spot_check integer, rejected integer, removed integer, open_reports integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY SELECT
    (SELECT count(*)::integer FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'pending_review'),
    (SELECT count(DISTINCT s.listing_id)::integer FROM public.listing_spot_checks s
       JOIN public.listings l ON l.id = s.listing_id AND l.deleted_at IS NULL WHERE s.reviewed_at IS NULL),
    (SELECT count(*)::integer FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'rejected'),
    (SELECT count(*)::integer FROM public.listings l WHERE l.deleted_at IS NULL AND l.status = 'removed'),
    (SELECT count(*)::integer FROM public.listing_reports r WHERE r.status = 'pending');
END
$function$;

-- 3. The detail view ----------------------------------------------------------------------------------------------------------
-- The lister's history: who they are, what they have verified, and how their listings have fared. Counts and dates only.
CREATE OR REPLACE FUNCTION public.moderation_lister_summary(p_owner uuid)
 RETURNS TABLE(
   profile_id uuid, full_name text, account_type text, status text, member_since timestamptz, agency_name text,
   trust_kinds text[], listings_total integer, listings_live integer, rejections integer, removals integer,
   last_removed_at timestamptz, open_reports integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
  SELECT p.id, p.full_name, p.account_type::text, p.status::text, p.created_at,
         (SELECT ag.business_name FROM public.agency_profiles ag WHERE ag.profile_id = p.id),
         coalesce((SELECT array_agg(DISTINCT v.kind::text ORDER BY v.kind::text) FROM public.verifications v
                    WHERE v.profile_id = p.id AND v.status = 'approved'
                      AND (v.expires_on IS NULL OR v.expires_on >= current_date)), ARRAY[]::text[]),
         (SELECT count(*)::integer FROM public.listings l WHERE l.owner_id = p.id AND l.deleted_at IS NULL),
         (SELECT count(*)::integer FROM public.listings l
           WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status IN ('active', 'paused', 'under_offer')),
         (SELECT count(*)::integer FROM public.audit_logs a JOIN public.listings l ON l.id = a.entity_id
           WHERE a.entity_type = 'listing' AND a.action = 'listing_rejected' AND l.owner_id = p.id),
         (SELECT count(*)::integer FROM public.audit_logs a JOIN public.listings l ON l.id = a.entity_id
           WHERE a.entity_type = 'listing' AND a.action = 'listing_removed' AND l.owner_id = p.id),
         (SELECT max(a.created_at) FROM public.audit_logs a JOIN public.listings l ON l.id = a.entity_id
           WHERE a.entity_type = 'listing' AND a.action = 'listing_removed' AND l.owner_id = p.id),
         (SELECT count(*)::integer FROM public.listing_reports r JOIN public.listings l ON l.id = r.listing_id
           WHERE l.owner_id = p.id AND r.status = 'pending')
    FROM public.profiles p
   WHERE p.id = p_owner;
END
$function$;

-- The duplicate-photo comparison: every photo of this listing that is within `p_max_distance` of 64 bits of a photo on a live
-- listing of ANOTHER owner, with that other photo and listing. The same rule as `_photo_duplicate_counts` (which the check used),
-- so the numbers on the check card and the pictures here agree. Staff only: a lister gets counts, never the other listing.
CREATE OR REPLACE FUNCTION public.moderation_photo_matches(p_listing uuid, p_max_distance integer DEFAULT 6)
 RETURNS TABLE(
   media_id uuid, media_key text, other_media_id uuid, other_key text, distance integer,
   other_listing_id uuid, other_title text, other_status text, other_owner_id uuid, other_owner_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_owner uuid;
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN QUERY
    SELECT m.id, m.storage_url, o.id, o.storage_url,
           bit_count(('x' || m.phash)::bit(64) # ('x' || o.phash)::bit(64))::integer AS dist,
           ol.id, ol.title, ol.status::text, ol.owner_id, op.full_name
      FROM public.listing_media m
      JOIN public.listing_media o
        ON o.phash IS NOT NULL AND o.media_type = 'image' AND o.listing_id <> m.listing_id
       AND bit_count(('x' || m.phash)::bit(64) # ('x' || o.phash)::bit(64)) <= greatest(least(p_max_distance, 32), 0)
      JOIN public.listings ol
        ON ol.id = o.listing_id AND ol.owner_id <> v_owner AND ol.deleted_at IS NULL
       AND ol.status NOT IN ('rented', 'sold', 'removed', 'archived')
      JOIN public.profiles op ON op.id = ol.owner_id
     WHERE m.listing_id = p_listing AND m.media_type = 'image' AND m.phash IS NOT NULL
     ORDER BY dist, m.sort_order, o.created_at
     LIMIT 40;
END
$function$;

-- Where the listing is. `authenticated` has no grant on the location reference tables.
CREATE OR REPLACE FUNCTION public.moderation_listing_place(p_listing uuid)
 RETURNS TABLE(sub_city_name text, city_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
    SELECT sc.name, ct.name FROM public.listings l
      JOIN public.sub_cities sc ON sc.id = l.sub_city_id JOIN public.cities ct ON ct.id = sc.city_id
     WHERE l.id = p_listing;
END
$function$;

-- What has been done to the listing, newest first: the decisions of the audit log with the name of whoever took them.
CREATE OR REPLACE FUNCTION public.moderation_decisions(p_listing uuid)
 RETURNS TABLE(id uuid, action text, actor_id uuid, actor_name text, note text, old_value jsonb, new_value jsonb, created_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
    SELECT a.id, a.action, a.actor_id, p.full_name, a.note, a.old_value, a.new_value, a.created_at
      FROM public.audit_logs a LEFT JOIN public.profiles p ON p.id = a.actor_id
     WHERE a.entity_type = 'listing' AND a.entity_id = p_listing
     ORDER BY a.created_at DESC
     LIMIT 40;
END
$function$;

-- The user reports on the listing (R9: the existing feature, routed into the moderator's view of the listing).
CREATE OR REPLACE FUNCTION public.moderation_listing_reports(p_listing uuid)
 RETURNS TABLE(id uuid, reasons text[], note text, status text, reporter_name text, review_note text, created_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'moderator']);
  RETURN QUERY
    SELECT r.id, r.reasons, r.note, r.status::text, p.full_name, r.review_note, r.created_at
      FROM public.listing_reports r LEFT JOIN public.profiles p ON p.id = r.reporter_id
     WHERE r.listing_id = p_listing
     ORDER BY r.created_at DESC
     LIMIT 50;
END
$function$;

-- 4. Spot checks --------------------------------------------------------------------------------------------------------------
-- A moderator has looked at a sampled auto-published listing. `confirmed`: it was fine. `removed`: it was taken down (the caller
-- removes it through `_move_listing` first; this only closes the sample). Idempotent: false when the sample was already closed.
CREATE OR REPLACE FUNCTION public._review_spot_check(p_id uuid, p_outcome text, p_note text DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid;
  v_listing uuid;
BEGIN
  v_uid := public._require_staff(ARRAY['admin', 'moderator']);
  IF p_outcome NOT IN ('confirmed', 'removed') THEN RAISE EXCEPTION 'invalid_input' USING DETAIL = 'outcome'; END IF;
  UPDATE public.listing_spot_checks
     SET reviewed_by = v_uid, reviewed_at = now(), outcome = p_outcome, note = nullif(btrim(p_note), '')
   WHERE id = p_id AND reviewed_at IS NULL
  RETURNING listing_id INTO v_listing;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('listing_spot_checked', 'listing', v_listing, v_uid, jsonb_build_object('outcome', p_outcome, 'spot_check', p_id),
          nullif(btrim(p_note), ''));
  RETURN true;
END
$function$;

-- 5. Notifying the lister -----------------------------------------------------------------------------------------------------
-- A decision and its notice are one transaction: the door calls this after `_move_listing`, so a lister is told if and only if the
-- decision committed. It queues a `notification.send` job (`apps/api` renders the template in the lister's language, writes the
-- in-app row and sends the push). The recipient is always the listing's lister, never a parameter, and the key has to match the
-- status the listing is in, so a moderator cannot use this to send anyone an arbitrary message.
CREATE OR REPLACE FUNCTION public._enqueue_listing_notification(p_listing uuid, p_key text, p_vars jsonb DEFAULT '{}'::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid;
  v_owner  uuid;
  v_title  text;
  v_status public."ListingStatus";
BEGIN
  v_uid := public._require_staff(ARRAY['admin', 'moderator']);
  IF p_key NOT IN ('listing.approved', 'listing.rejected', 'listing.removed') THEN
    RAISE EXCEPTION 'invalid_input' USING DETAIL = 'key';
  END IF;
  SELECT l.owner_id, l.title, l.status INTO v_owner, v_title, v_status FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_status IS DISTINCT FROM (CASE p_key WHEN 'listing.approved' THEN 'active' WHEN 'listing.rejected' THEN 'rejected'
                                           ELSE 'removed' END)::public."ListingStatus" THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  IF v_owner = v_uid THEN RETURN false; END IF; -- never a notice to oneself (staff cannot own listings; belt and braces)
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object(
    'key', p_key, 'recipient_id', v_owner, 'listing_id', p_listing,
    'vars', coalesce(p_vars, '{}'::jsonb) || jsonb_build_object('listing_title', v_title)));
  RETURN true;
END
$function$;

-- 6. Privileges ---------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.moderation_queue(text, integer, integer)',
    'public.moderation_tab_counts()',
    'public.moderation_lister_summary(uuid)',
    'public.moderation_photo_matches(uuid, integer)',
    'public.moderation_listing_place(uuid)',
    'public.moderation_decisions(uuid)',
    'public.moderation_listing_reports(uuid)',
    'public._review_spot_check(uuid, text, text)',
    'public._enqueue_listing_notification(uuid, text, jsonb)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END
$$;
