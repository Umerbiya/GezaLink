-- R3.5 (dec-13, AUD-008): replacing most of a live listing's photos goes through review.
--
-- A photo the lister adds to a live listing past the material threshold (more than half of the approved set, DEC-2) is written
-- with `pending_revision_id` set: it belongs to that pending revision, and no public read lists it. The revision's status is the
-- only thing that moves it: applied -> the photos go live (and the removals the revision recorded are carried out),
-- rejected or withdrawn -> the hidden photos are deleted. A trigger does it in the same statement as the status change, so no
-- path (the moderator's door, the lister's withdraw, a removal that withdraws the revisions) can leave a photo half-way.
--
-- "More than half" is measured against the APPROVED set: `listings.approved_media_ids`, the photo ids a moderator (or the
-- auto-publish rule) saw when the listing went live, and again when a revision was applied. A baseline taken from `created_at`
-- would not do: a photo and its approval can share a transaction clock, and a gallery swapped while the listing was paused
-- would count as approved.

-- 1. The column ---------------------------------------------------------------------------------------------------------------
ALTER TABLE public.listing_media
  ADD COLUMN pending_revision_id uuid;
ALTER TABLE public.listing_media
  ADD CONSTRAINT fk_listing_media_pending_revision FOREIGN KEY (pending_revision_id)
  REFERENCES public.listing_revisions (id) ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX listing_media_pending_revision_idx ON public.listing_media (pending_revision_id) WHERE pending_revision_id IS NOT NULL;

-- The approved set. Stamped by the trigger below when a listing enters `active` from review (the approve door and
-- `_auto_publish_listing` both end there) and by the revision trigger; backfilled for every listing that has been live, from its
-- photos as they are now (the plan's "no stamped set: the current media is the baseline").
ALTER TABLE public.listings ADD COLUMN approved_media_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[];

UPDATE public.listings l
   SET approved_media_ids = coalesce((SELECT array_agg(m.id ORDER BY m.sort_order, m.created_at, m.id)
                                        FROM public.listing_media m
                                       WHERE m.listing_id = l.id AND m.media_type = 'image' AND m.pending_revision_id IS NULL), '{}')
 WHERE l.status IN ('active', 'under_offer', 'paused', 'expired', 'rented', 'sold');

CREATE OR REPLACE FUNCTION public.fn_listing_stamp_approved_media()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.approved_media_ids := coalesce((SELECT array_agg(m.id ORDER BY m.sort_order, m.created_at, m.id)
                                        FROM public.listing_media m
                                       WHERE m.listing_id = NEW.id AND m.media_type = 'image' AND m.pending_revision_id IS NULL), '{}');
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_listing_stamp_approved_media() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_listing_stamp_approved_media
  BEFORE UPDATE OF status ON public.listings
  FOR EACH ROW
  WHEN (NEW.status = 'active' AND OLD.status = 'pending_review')
  EXECUTE FUNCTION public.fn_listing_stamp_approved_media();

-- 2. Who reads and writes it --------------------------------------------------------------------------------------------------
-- The lister may INSERT a hidden photo (never UPDATE the column, so a photo cannot unhide itself); the policy checks that the
-- revision is a pending one of the same listing. Reads need no new policy: `authenticated` reads `listing_media` only through
-- `listing_media_select`, which is the listing's owner and staff (a seeker reads photos through `mobile_listing_media` below).
GRANT INSERT (pending_revision_id) ON public.listing_media TO authenticated;
GRANT SELECT (pending_revision_id) ON public.listing_media TO authenticated;

DROP POLICY listing_media_insert ON public.listing_media;
CREATE POLICY listing_media_insert ON public.listing_media FOR INSERT TO authenticated
  WITH CHECK (
    uploaded_by_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.listings l WHERE l.id = listing_media.listing_id AND l.owner_id = auth.uid())
    AND (
      listing_media.pending_revision_id IS NULL
      OR EXISTS (SELECT 1 FROM public.listing_revisions r
                  WHERE r.id = listing_media.pending_revision_id AND r.listing_id = listing_media.listing_id AND r.status = 'pending')
    )
  );

-- 3. The revision's status releases or deletes its photos ----------------------------------------------------------------------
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
REVOKE ALL ON FUNCTION public.fn_revision_media_follow_status() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_listing_revision_media
  AFTER UPDATE OF status ON public.listing_revisions
  FOR EACH ROW EXECUTE FUNCTION public.fn_revision_media_follow_status();

-- A superseded revision's hidden photos move to the revision that replaces it (the lister's edit is merged into one row).
CREATE OR REPLACE FUNCTION public._revision_media_carry(p_from uuid, p_to uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_moved integer;
BEGIN
  UPDATE public.listing_media m SET pending_revision_id = p_to
    FROM public.listing_revisions f, public.listing_revisions t, public.listings l
   WHERE f.id = p_from AND t.id = p_to AND f.listing_id = t.listing_id AND t.status = 'pending'
     AND m.pending_revision_id = f.id AND l.id = f.listing_id
     AND (l.owner_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator'));
  GET DIAGNOSTICS v_moved = ROW_COUNT;
  RETURN v_moved;
END
$function$;
REVOKE ALL ON FUNCTION public._revision_media_carry(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._revision_media_carry(uuid, uuid) TO authenticated, service_role;

-- 4. Public reads leave hidden photos out ---------------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.mobile_listing_media AS
 SELECT lm.listing_id,
    lm.storage_url,
    lm.is_primary,
    lm.sort_order,
    lm.media_type
   FROM (listing_media lm
     JOIN listings l ON ((l.id = lm.listing_id)))
  WHERE (listing_is_discoverable(l.status, l.deleted_at) AND (lm.status = 'ready'::"MediaAssetStatus") AND lm.pending_revision_id IS NULL);

-- the cover of a chat, offer or viewing card is never a photo that waits for review
CREATE OR REPLACE FUNCTION public._chat_rows(p_uid uuid, p_conv uuid, p_box text, p_q text, p_before timestamp with time zone, p_limit integer)
 RETURNS TABLE(conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, closed_reason text, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], last_message_at timestamp with time zone, last_message_kind text, last_message_body text, last_message_sender_id uuid, last_message_deleted boolean, unread_count integer, muted boolean, archived boolean, last_read_message_id uuid, counterpart_last_read_message_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT c.id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready' AND lm.pending_revision_id IS NULL
           ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1),
         CASE WHEN c.seeker_id = p_uid THEN 'seeker' ELSE 'lister' END,
         c.status::text, c.closed_reason,
         cp.id, cpi.name, cpi.avatar, cpi.trust_badges, cpi.status_badges,
         c.last_message_at,
         lmsg.kind::text, CASE WHEN lmsg.deleted_at IS NULL THEN lmsg.body END, lmsg.sender_id, lmsg.deleted_at IS NOT NULL,
         (SELECT count(*)::integer FROM public.messages m
           WHERE m.conversation_id = c.id AND m.kind <> 'system' AND m.sender_id IS NOT NULL AND m.sender_id <> p_uid AND m.deleted_at IS NULL
             AND m.seq > coalesce((SELECT rm.seq FROM public.messages rm WHERE rm.id = me.last_read_message_id), 0)
             AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = p_uid)),
         me.muted, me.archived, me.last_read_message_id, them.last_read_message_id
    FROM public.conversations c
    JOIN public.listings l ON l.id = c.listing_id
    JOIN public.conversation_participants me ON me.conversation_id = c.id AND me.profile_id = p_uid
    JOIN public.conversation_participants them ON them.conversation_id = c.id AND them.profile_id <> p_uid
    CROSS JOIN LATERAL (SELECT CASE WHEN c.seeker_id = p_uid THEN c.lister_id ELSE c.seeker_id END AS id) cp
    CROSS JOIN LATERAL public._chat_counterpart(cp.id) cpi
    LEFT JOIN LATERAL (
      SELECT m.kind, m.body, m.sender_id, m.deleted_at FROM public.messages m
       WHERE m.conversation_id = c.id AND NOT EXISTS (SELECT 1 FROM public.message_hides h WHERE h.message_id = m.id AND h.profile_id = p_uid)
       ORDER BY m.seq DESC LIMIT 1) lmsg ON true
   WHERE p_uid IN (c.seeker_id, c.lister_id)
     AND (p_conv IS NULL OR c.id = p_conv)
     AND (p_conv IS NOT NULL OR c.last_message_at IS NOT NULL)
     AND (p_conv IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = p_uid AND b.blocked_id = cp.id))
     AND (p_conv IS NOT NULL OR CASE coalesce(p_box, 'all')
            WHEN 'archived' THEN me.archived
            WHEN 'buying'   THEN NOT me.archived AND c.seeker_id = p_uid
            WHEN 'listings' THEN NOT me.archived AND c.lister_id = p_uid
            ELSE NOT me.archived END)
     AND (p_q IS NULL OR l.title ILIKE '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                      OR cpi.name ILIKE '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
     AND (p_before IS NULL OR c.last_message_at < p_before)
   ORDER BY c.last_message_at DESC NULLS LAST, c.id
   LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
$function$

;

-- the cover of a chat, offer or viewing card is never a photo that waits for review
CREATE OR REPLACE FUNCTION public._offer_rows(p_uid uuid, p_offers uuid[], p_box text, p_status text, p_before timestamp with time zone, p_limit integer)
 RETURNS TABLE(offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer, financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[], my_counters integer, counter_cap integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT o.id, o.conversation_id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready' AND lm.pending_revision_id IS NULL
           ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1),
         CASE WHEN o.seeker_id = p_uid THEN 'seeker' ELSE 'lister' END,
         o.status::text, o.amount, o.asking_price, o.purpose::text, o.move_in_date, o.lease_term_months, o.financing_note, o.message,
         o.counter_count, o.last_actor_id, o.decline_reason, o.expires_at, o.created_at, o.updated_at,
         cp.id, cpi.name, cpi.avatar, cpi.trust_badges, cpi.status_badges,
         (SELECT count(*)::integer FROM public.offer_events e WHERE e.offer_id = o.id AND e.actor_id = p_uid AND e.event = 'countered'),
         public._cfg('offer_counter_cap')::integer
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    CROSS JOIN LATERAL (SELECT CASE WHEN o.seeker_id = p_uid THEN o.lister_id ELSE o.seeker_id END AS id) cp
    CROSS JOIN LATERAL public._chat_counterpart(cp.id) cpi
   WHERE p_uid IN (o.seeker_id, o.lister_id)
     AND (p_offers IS NULL OR o.id = ANY (p_offers))
     AND (p_offers IS NOT NULL OR CASE p_box WHEN 'made' THEN o.seeker_id = p_uid WHEN 'received' THEN o.lister_id = p_uid ELSE true END)
     AND (p_offers IS NOT NULL OR CASE p_status
            WHEN 'open'     THEN o.status IN ('pending', 'countered')
            WHEN 'accepted' THEN o.status = 'accepted'
            WHEN 'closed'   THEN o.status IN ('declined', 'withdrawn', 'expired', 'rescinded')
            ELSE true END)
     AND (p_before IS NULL OR o.updated_at < p_before)
   ORDER BY o.updated_at DESC, o.id
   LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
$function$

;

-- the cover of a chat, offer or viewing card is never a photo that waits for review
CREATE OR REPLACE FUNCTION public._viewing_rows(p_uid uuid, p_ids uuid[], p_box text, p_status text, p_before timestamp with time zone, p_limit integer)
 RETURNS TABLE(viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text, listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamp with time zone, confirmed_end timestamp with time zone, seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamp with time zone, completed_at timestamp with time zone, created_at timestamp with time zone, updated_at timestamp with time zone, next_start timestamp with time zone, location_revealed boolean, pin_lat numeric, pin_lng numeric, counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT w.id, w.conversation_id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready' AND lm.pending_revision_id IS NULL
           ORDER BY lm.is_primary DESC, lm.sort_order, lm.id LIMIT 1),
         sc.name || ', ' || ci.name,
         CASE WHEN w.seeker_id = p_uid THEN 'seeker' ELSE 'lister' END,
         w.status::text,
         (SELECT jsonb_agg(jsonb_build_object('starts_at', lower(s), 'ends_at', upper(s)) ORDER BY lower(s)) FROM unnest(w.proposed_slots) s),
         w.proposed_by, lower(w.confirmed_slot), upper(w.confirmed_slot), w.seeker_note,
         CASE WHEN w.lister_id = p_uid OR w.status IN ('confirmed', 'completed') THEN w.meeting_note END,
         w.decline_reason, w.cancel_reason, w.cancelled_by, w.confirmed_at, w.completed_at, w.created_at, w.updated_at,
         coalesce(lower(w.confirmed_slot),
                  (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s WHERE lower(s) > clock_timestamp()),
                  (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s)),
         w.status IN ('confirmed', 'completed'),
         CASE WHEN w.status IN ('confirmed', 'completed') THEN l.lat END,
         CASE WHEN w.status IN ('confirmed', 'completed') THEN l.lng END,
         cp.id, cpi.name, cpi.avatar, cpi.trust_badges, cpi.status_badges
    FROM public.viewings w
    JOIN public.listings l ON l.id = w.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
    JOIN public.cities ci ON ci.id = sc.city_id
    CROSS JOIN LATERAL (SELECT CASE WHEN w.seeker_id = p_uid THEN w.lister_id ELSE w.seeker_id END AS id) cp
    CROSS JOIN LATERAL public._chat_counterpart(cp.id) cpi
   WHERE p_uid IN (w.seeker_id, w.lister_id)
     AND (p_ids IS NULL OR w.id = ANY (p_ids))
     AND (p_ids IS NOT NULL OR CASE p_box WHEN 'made' THEN w.seeker_id = p_uid WHEN 'received' THEN w.lister_id = p_uid ELSE true END)
     AND (p_ids IS NOT NULL OR CASE p_status
            WHEN 'open'   THEN w.status IN ('requested', 'rescheduled', 'confirmed')
            WHEN 'done'   THEN w.status IN ('completed', 'no_show')
            WHEN 'closed' THEN w.status IN ('declined', 'cancelled', 'expired')
            ELSE true END)
     AND (p_before IS NULL OR w.updated_at < p_before)
   ORDER BY CASE WHEN p_status = 'open' THEN
              coalesce(lower(w.confirmed_slot),
                       (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s WHERE lower(s) > clock_timestamp()),
                       (SELECT min(lower(s)) FROM unnest(w.proposed_slots) s)) END ASC NULLS LAST,
            w.updated_at DESC, w.id
   LIMIT least(greatest(coalesce(p_limit, 30), 1), 100)
$function$

;

