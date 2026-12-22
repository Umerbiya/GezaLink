-- Reaching a lister: a verified phone OR a verified email is enough (decision of 2026-12-20/21).
--
-- The app takes only Ethiopian mobile numbers, so a seeker abroad who signed up with an email could never verify a phone, and was refused
-- the phone reveal, a chat, an offer and a viewing (`phone_not_verified`). `_can_reach_lister` passes for a verified phone
-- (`verifications.kind = 'phone'`, approved) or `ba_user."emailVerified"` (an email-code sign-up, a Google sign-in, a confirmed change).
--
-- Also: the lister's own gates (submitting or renewing a listing, a verification document, and the `phone_verified` flag the clients read
-- to show the "verify your phone" prompt) use `_my_contact_verified`, so a verified email is enough to publish a listing too.
--
-- Changed: `_reveal_phone`, `_open_conversation`, `_send_message`, `_submit_offer`, `_accept_offer`, `_request_viewing`,
-- `_confirm_viewing` (each is the old function with only that one check swapped; bodies copied from the migrations that last defined them).
-- NOT changed: the LISTER's prerequisites (submitting a listing, contact preferences for Call / WhatsApp) still need a verified phone,
-- because they publish a number. The daily reveal limit and the reveal log are unchanged. The error code stays `phone_not_verified`.

CREATE OR REPLACE FUNCTION public._can_reach_lister(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public._has_verified_phone(p_profile)
      OR EXISTS (SELECT 1 FROM public.ba_user b WHERE b.id = p_profile AND b."emailVerified" IS TRUE)
$function$;

-- Only the doors (SECURITY DEFINER) call it; no caller may probe another person's verification state.
REVOKE ALL ON FUNCTION public._can_reach_lister(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._can_reach_lister(uuid) TO service_role;

-- The TypeScript services (submit, renew, the dashboard, a verification document) run as `authenticated`, which cannot read `ba_user`.
-- This answers for the CALLER only (a profile that is not `auth.uid()` is false), so it cannot be used to look at anyone else.
CREATE OR REPLACE FUNCTION public._my_contact_verified(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p_profile IS NOT NULL AND p_profile = auth.uid() AND public._can_reach_lister(p_profile)
$function$;

REVOKE ALL ON FUNCTION public._my_contact_verified(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._my_contact_verified(uuid) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public._reveal_phone(p_listing uuid, p_channel "ContactChannel" DEFAULT NULL)
 RETURNS TABLE(revealed_phone text, revealed_telegram text, revealed_channels text[], revealed_channel "ContactChannel", reveals_left integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_l       record;
  v_p       record;
  v_eff     text[];
  v_channel text;
  v_limit   integer := public._cfg('reveal_daily_limit')::integer;
  v_used    integer;
  v_seen    boolean;
BEGIN
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_reveal_own_listing';
  END IF;
  IF NOT public._can_reach_lister(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) OR public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  SELECT p.phone_number, p.contact_channels, p.telegram_username INTO v_p FROM public.profiles p
   WHERE p.id = v_l.owner_id AND p.role = 'user' AND p.status = 'active' AND p.deleted_at IS NULL;
  v_eff := public._effective_contact_channels(v_p.contact_channels, v_p.phone_number, v_p.telegram_username);
  IF coalesce(array_length(v_eff, 1), 0) = 0 THEN
    RAISE EXCEPTION 'lister_phone_unavailable';
  END IF;
  v_channel := coalesce(p_channel::text, v_eff[1]);
  IF NOT (v_channel = ANY (v_eff)) THEN
    RAISE EXCEPTION 'contact_channel_disabled';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('reveal:' || v_uid::text, 0));
  SELECT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.at > now() - interval '24 hours') INTO v_seen;
  SELECT count(DISTINCT r.listing_id)::integer INTO v_used FROM public.contact_reveals r
   WHERE r.viewer_id = v_uid AND r.at > now() - interval '24 hours';
  IF NOT v_seen AND v_used >= v_limit THEN
    RAISE EXCEPTION 'reveal_limit_reached';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.contact_reveals r
                  WHERE r.viewer_id = v_uid AND r.listing_id = p_listing AND r.channel::text = v_channel AND r.at > now() - interval '24 hours') THEN
    INSERT INTO public.contact_reveals (listing_id, viewer_id, lister_id, channel) VALUES (p_listing, v_uid, v_l.owner_id, v_channel::"ContactChannel");
    PERFORM public._log_listing_event(p_listing, 'reveal', v_uid);
    IF NOT v_seen THEN
      v_used := v_used + 1;
    END IF;
  END IF;
  RETURN QUERY SELECT
    CASE WHEN v_eff && ARRAY['phone', 'whatsapp'] THEN v_p.phone_number END,
    CASE WHEN 'telegram' = ANY (v_eff) THEN v_p.telegram_username END,
    v_eff, v_channel::"ContactChannel", greatest(v_limit - v_used, 0);
END
$function$;

CREATE OR REPLACE FUNCTION public._open_conversation(p_listing uuid)
 RETURNS TABLE(conversation_id uuid, created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := public._chat_uid();
  v_l     record;
  v_id    uuid;
BEGIN
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_message_own_listing';
  END IF;
  IF NOT public._can_reach_lister(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;

  SELECT c.id INTO v_id FROM public.conversations c WHERE c.listing_id = p_listing AND c.seeker_id = v_uid;
  IF FOUND THEN
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;

  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  -- the lister must be someone who can receive: not staff, not deleted
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_l.owner_id AND p.role = 'user' AND p.status <> 'deleted' AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;

  INSERT INTO public.conversations (listing_id, seeker_id, lister_id) VALUES (p_listing, v_uid, v_l.owner_id)
  ON CONFLICT (listing_id, seeker_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    -- a concurrent open of the same pair won the insert
    SELECT c.id INTO v_id FROM public.conversations c WHERE c.listing_id = p_listing AND c.seeker_id = v_uid;
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;
  INSERT INTO public.conversation_participants (conversation_id, profile_id) VALUES (v_id, v_uid), (v_id, v_l.owner_id);
  RETURN QUERY SELECT v_id, true;
END
$function$;

CREATE OR REPLACE FUNCTION public._send_message(p_conv uuid, p_body text, p_attachment_keys text[] DEFAULT '{}', p_client_id uuid DEFAULT NULL)
 RETURNS TABLE(message_id uuid, created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := public._chat_uid();
  v_c         public.conversations;
  v_body      text := nullif(btrim(coalesce(p_body, '')), '');
  v_keys      text[] := coalesce(p_attachment_keys, '{}');
  v_id        uuid;
  v_at        timestamptz := clock_timestamp();
  v_recipient uuid;
BEGIN
  v_c := public._chat_conversation(p_conv, v_uid, true);

  IF p_client_id IS NOT NULL THEN
    SELECT m.id INTO v_id FROM public.messages m WHERE m.conversation_id = p_conv AND m.sender_id = v_uid AND m.client_id = p_client_id;
    IF FOUND THEN
      RETURN QUERY SELECT v_id, false;
      RETURN;
    END IF;
  END IF;

  IF v_c.status = 'blocked' THEN
    RAISE EXCEPTION 'conversation_blocked';
  ELSIF v_c.status = 'closed' THEN
    RAISE EXCEPTION 'conversation_closed';
  END IF;
  IF NOT public._can_reach_lister(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF v_body IS NULL AND cardinality(v_keys) = 0 THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF v_body IS NOT NULL AND char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'message_too_long';
  END IF;
  IF cardinality(v_keys) > 5 THEN
    RAISE EXCEPTION 'too_many_attachments';
  END IF;
  IF NOT public._message_keys_ok(p_conv, v_keys) THEN
    RAISE EXCEPTION 'invalid_attachment_key';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_id, kind, body, attachment_keys, client_id, created_at)
  VALUES (p_conv, v_uid, CASE WHEN cardinality(v_keys) > 0 THEN 'image' ELSE 'text' END::"MessageKind", v_body, v_keys, p_client_id, v_at)
  RETURNING id INTO v_id;

  UPDATE public.conversations SET last_message_at = v_at, updated_at = v_at WHERE id = p_conv;
  UPDATE public.conversation_participants SET last_read_message_id = v_id WHERE conversation_id = p_conv AND profile_id = v_uid;
  v_recipient := CASE WHEN v_c.seeker_id = v_uid THEN v_c.lister_id ELSE v_c.seeker_id END;
  UPDATE public.conversation_participants SET archived = false WHERE conversation_id = p_conv AND profile_id = v_recipient AND archived;

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('message.push', jsonb_build_object('conversation_id', p_conv, 'message_id', v_id, 'recipient_id', v_recipient, 'sender_id', v_uid));

  RETURN QUERY SELECT v_id, true;
END
$function$;

CREATE OR REPLACE FUNCTION public._submit_offer(
  p_listing uuid, p_amount numeric, p_move_in_date date DEFAULT NULL, p_lease_term_months integer DEFAULT NULL,
  p_financing_note text DEFAULT NULL, p_message text DEFAULT NULL)
 RETURNS TABLE(offer_id uuid, conversation_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_l       record;
  v_conv    uuid;
  v_id      uuid;
  v_today   date := (now() AT TIME ZONE 'Africa/Addis_Ababa')::date;
  v_fin     text := nullif(btrim(coalesce(p_financing_note, '')), '');
  v_msg     text := nullif(btrim(coalesce(p_message, '')), '');
BEGIN
  -- a share lock: a concurrent acceptance holds the row for update, so an offer cannot slip in beside the acceptance and miss being declined
  SELECT l.id, l.owner_id, l.status, l.deleted_at, l.price, l.purpose INTO v_l FROM public.listings l WHERE l.id = p_listing FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_offer_own_listing';
  END IF;
  IF v_l.deleted_at IS NULL AND v_l.status = 'under_offer' THEN
    RAISE EXCEPTION 'listing_under_offer';
  END IF;
  IF v_l.deleted_at IS NOT NULL OR v_l.status <> 'active' THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF NOT public._can_reach_lister(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  IF NOT public._offer_amount_ok(v_l.price, p_amount) THEN
    RAISE EXCEPTION 'offer_amount_out_of_range';
  END IF;
  IF v_l.purpose = 'rent' THEN
    IF p_move_in_date IS NULL OR p_move_in_date < v_today OR p_move_in_date > v_today + 366
       OR p_lease_term_months IS NULL OR p_lease_term_months NOT BETWEEN 1 AND 120 THEN
      RAISE EXCEPTION 'invalid_offer';
    END IF;
    v_fin := NULL;
  ELSE
    p_move_in_date := NULL;
    p_lease_term_months := NULL;
  END IF;
  IF (v_fin IS NOT NULL AND char_length(v_fin) > 300) OR (v_msg IS NOT NULL AND char_length(v_msg) > 500) THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  IF EXISTS (SELECT 1 FROM public.offers o WHERE o.listing_id = p_listing AND o.seeker_id = v_uid AND o.status IN ('pending', 'countered')) THEN
    RAISE EXCEPTION 'offer_already_open';
  END IF;

  SELECT oc.conversation_id INTO v_conv FROM public._open_conversation(p_listing) oc;

  INSERT INTO public.offers (listing_id, conversation_id, seeker_id, lister_id, amount, purpose, asking_price, move_in_date, lease_term_months,
                             financing_note, message, last_actor_id, expires_at)
  VALUES (p_listing, v_conv, v_uid, v_l.owner_id, p_amount, v_l.purpose, v_l.price, p_move_in_date, p_lease_term_months,
          v_fin, v_msg, v_uid, clock_timestamp() + public._offer_response_interval())
  ON CONFLICT (listing_id, seeker_id) WHERE status IN ('pending', 'countered') DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'offer_already_open';
  END IF;
  PERFORM public._offer_log(v_id, v_uid, 'submitted', p_amount, v_msg);
  RETURN QUERY SELECT v_id, v_conv;
END
$function$;

CREATE OR REPLACE FUNCTION public._accept_offer(p_offer uuid)
 RETURNS TABLE(declined_rivals integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_listing uuid;
  v_status  text;
  v_deleted timestamptz;
  v_o       public.offers;
  v_rival   record;
  v_n       integer := 0;
BEGIN
  SELECT o.listing_id INTO v_listing FROM public.offers o WHERE o.id = p_offer AND v_uid IN (o.seeker_id, o.lister_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT l.status::text, l.deleted_at INTO v_status, v_deleted FROM public.listings l WHERE l.id = v_listing FOR UPDATE;

  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_o.last_actor_id = v_uid THEN
    RAISE EXCEPTION 'offer_not_your_turn';
  END IF;
  IF NOT public._can_reach_lister(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v_o.seeker_id, v_o.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  IF v_deleted IS NULL AND v_status = 'under_offer' THEN
    RAISE EXCEPTION 'listing_under_offer';
  END IF;
  IF v_deleted IS NOT NULL OR v_status <> 'active' THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;

  PERFORM public._offer_set_status(p_offer, 'accepted');
  UPDATE public.offers SET last_actor_id = v_uid, updated_at = clock_timestamp() WHERE id = p_offer;
  IF NOT public._transition_listing(v_listing, 'under_offer', 'active') THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  PERFORM public._offer_log(p_offer, v_uid, 'accepted', v_o.amount, NULL);

  FOR v_rival IN
    SELECT r.id FROM public.offers r
     WHERE r.listing_id = v_listing AND r.id <> p_offer AND r.status IN ('pending', 'countered') ORDER BY r.id FOR UPDATE
  LOOP
    PERFORM public._offer_set_status(v_rival.id, 'declined', 'another_offer_accepted');
    PERFORM public._offer_log(v_rival.id, NULL, 'declined', NULL, 'another_offer_accepted');
    v_n := v_n + 1;
  END LOOP;
  RETURN QUERY SELECT v_n;
END
$function$;

CREATE OR REPLACE FUNCTION public._request_viewing(p_listing uuid, p_starts timestamptz[], p_ends timestamptz[], p_note text DEFAULT NULL)
 RETURNS TABLE(viewing_id uuid, conversation_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := public._chat_uid();
  v_l     record;
  v_conv  uuid;
  v_id    uuid;
  v_slots tstzrange[];
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  -- a share lock: a listing that closes holds the row for update, so a request cannot slip in beside the closing and miss being cancelled
  SELECT l.id, l.owner_id, l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = p_listing FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id = v_uid THEN
    RAISE EXCEPTION 'cannot_view_own_listing';
  END IF;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF NOT public._can_reach_lister(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v_uid, v_l.owner_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  v_slots := public._viewing_build_slots(p_starts, p_ends);
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.viewings w WHERE w.listing_id = p_listing AND w.seeker_id = v_uid AND w.status IN ('requested', 'rescheduled', 'confirmed')) THEN
    RAISE EXCEPTION 'viewing_already_open';
  END IF;

  SELECT oc.conversation_id INTO v_conv FROM public._open_conversation(p_listing) oc;

  INSERT INTO public.viewings (listing_id, conversation_id, seeker_id, lister_id, proposed_slots, proposed_by, seeker_note)
  VALUES (p_listing, v_conv, v_uid, v_l.owner_id, v_slots, v_uid, v_note)
  ON CONFLICT (listing_id, seeker_id) WHERE status IN ('requested', 'rescheduled', 'confirmed') DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'viewing_already_open';
  END IF;
  PERFORM public._viewing_log(v_id, v_uid, 'requested', v_note);
  RETURN QUERY SELECT v_id, v_conv;
END
$function$;

CREATE OR REPLACE FUNCTION public._confirm_viewing(p_viewing uuid, p_starts_at timestamptz, p_meeting_note text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._chat_uid();
  v      public.viewings;
  v_l    record;
  v_slot tstzrange;
  v_note text := nullif(btrim(coalesce(p_meeting_note, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.status NOT IN ('requested', 'rescheduled') THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF v.proposed_by = v_uid THEN
    RAISE EXCEPTION 'viewing_not_your_turn';
  END IF;
  IF NOT public._can_reach_lister(v_uid) THEN
    RAISE EXCEPTION 'phone_not_verified';
  END IF;
  IF public._pair_blocked(v.seeker_id, v.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  SELECT l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = v.listing_id;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF p_starts_at IS NULL THEN
    RAISE EXCEPTION 'viewing_slot_not_offered';
  END IF;
  SELECT s INTO v_slot FROM unnest(v.proposed_slots) s WHERE lower(s) = p_starts_at;
  IF v_slot IS NULL THEN
    RAISE EXCEPTION 'viewing_slot_not_offered';
  END IF;
  IF lower(v_slot) <= clock_timestamp() THEN
    RAISE EXCEPTION 'viewing_slot_passed';
  END IF;
  IF v_note IS NOT NULL AND (v_uid <> v.lister_id OR char_length(v_note) > 300) THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;

  -- the time first, the status after: the table refuses a confirmed status with no time
  UPDATE public.viewings
     SET confirmed_slot = v_slot, confirmed_at = clock_timestamp(), meeting_note = coalesce(v_note, meeting_note),
         reminded_24h_at = NULL, reminded_1h_at = NULL, outcome_prompted_at = NULL
   WHERE id = p_viewing;
  PERFORM public._viewing_set_status(p_viewing, 'confirmed');
  PERFORM public._viewing_log(p_viewing, v_uid, 'confirmed', NULL);
END
$function$;

-- CREATE OR REPLACE keeps each function's existing grants; the reveal's are restated because it was dropped and recreated earlier.
REVOKE ALL ON FUNCTION public._reveal_phone(uuid, "ContactChannel") FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._reveal_phone(uuid, "ContactChannel") TO service_role, authenticated;

-- An earlier draft of this change (folder 20261230100000_v2_reveal_email_verified, reveal only) created this helper; nothing calls it now.
DROP FUNCTION IF EXISTS public._can_reveal_contact(uuid);
