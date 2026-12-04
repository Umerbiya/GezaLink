-- v2 S5.3: viewings (spec engagement §3).
--
-- A seeker asks to see a listing and proposes one to three time slots; the lister picks one (or proposes other times, which the seeker
-- then confirms), and the exact location of the property is shown only once a viewing is confirmed. What is in this file:
--
--   1. the tables `viewings` and `viewing_events`, the foreign key from `messages.ref_viewing_id`, and the one-open-viewing unique index.
--   2. the guard entity `viewing` (eight statuses, thirteen edges, `enforce`). Terminal: declined, cancelled, completed, no_show, expired.
--   3. row security: the two people of a viewing read it; every write is a SQL door (`authenticated` has no write grant).
--   4. the doors: request, confirm, decline, reschedule, cancel, finish (completed | no_show). Each one writes a `viewing_events` row and
--      posts a `viewing` card into the thread (`_viewing_log`), in the transaction of the move.
--   5. the listing follows the viewing: a listing that is rented, sold, expired, removed or archived cancels every open viewing.
--   6. the reads that cross `listings` and `profiles` (`authenticated` can read neither): "my viewings", one viewing, the live viewings behind
--      the cards of a thread. The exact pin and the lister's meeting note leave SQL only for a confirmed (or completed) viewing.
--   7. the cron's `_viewing_tick` (service role): expiry, the T-24h and T-1h reminders, and the prompt to record the outcome.
--
-- Slots: one to three, each 15 minutes to 3 hours long, none overlapping another, each starting at least 2 hours from now and at most 30
-- days ahead (the request and a reschedule check the lead at the moment they are made). A seeker may have one OPEN viewing (requested,
-- rescheduled or confirmed) per listing.

-- 1. tables ---------------------------------------------------------------------------------------------------------------------
CREATE TYPE "ViewingStatus" AS ENUM ('requested', 'rescheduled', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show', 'expired');
CREATE TYPE "ViewingEventKind" AS ENUM ('requested', 'rescheduled', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show', 'expired');

-- The shape of a set of slots: one to three, each a closed-open range of 15 minutes to 3 hours, none overlapping another. It does not say
-- anything about WHEN (that is the door's check, because the lead is measured from now).
CREATE OR REPLACE FUNCTION public._viewing_slots_shape_ok(p_slots tstzrange[])
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT p_slots IS NOT NULL
     AND cardinality(p_slots) BETWEEN 1 AND 3
     AND NOT EXISTS (
       SELECT 1 FROM unnest(p_slots) AS s
        WHERE s IS NULL OR isempty(s) OR lower_inf(s) OR upper_inf(s) OR NOT lower_inc(s) OR upper_inc(s)
           OR upper(s) - lower(s) < interval '15 minutes' OR upper(s) - lower(s) > interval '3 hours')
     AND NOT EXISTS (
       SELECT 1 FROM unnest(p_slots) WITH ORDINALITY AS a(s, i)
         JOIN unnest(p_slots) WITH ORDINALITY AS b(s, j) ON a.i < b.j AND a.s && b.s)
$function$;

-- `proposed_slots` are the times on the table now and `proposed_by` is who put them there: the OTHER side confirms (the lister a seeker's
-- request, the seeker a lister's reschedule). `confirmed_slot` is set while the viewing is confirmed, completed or no_show, and nowhere else.
-- `meeting_note` is the lister's ("ring the bell at gate 2"); the seeker reads it once the viewing is confirmed. The three `*_at` columns after
-- `completed_at` are the cron's bookkeeping: each reminder is claimed by setting its column, so a retried run never sends one twice.
CREATE TABLE public.viewings (
  id                  uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id          uuid             NOT NULL REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  conversation_id     uuid             NOT NULL REFERENCES public.conversations (id) ON UPDATE CASCADE ON DELETE CASCADE,
  seeker_id           uuid             NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  lister_id           uuid             NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  status              "ViewingStatus"  NOT NULL DEFAULT 'requested',
  proposed_slots      tstzrange[]      NOT NULL,
  proposed_by         uuid             NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  confirmed_slot      tstzrange,
  seeker_note         text,
  meeting_note        text,
  decline_reason      text,
  cancel_reason       text,
  cancelled_by        uuid             REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  confirmed_at        timestamptz,
  completed_at        timestamptz,
  reminded_24h_at     timestamptz,
  reminded_1h_at      timestamptz,
  outcome_prompted_at timestamptz,
  created_at          timestamptz      NOT NULL DEFAULT clock_timestamp(),
  updated_at          timestamptz      NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT viewings_two_people CHECK (seeker_id <> lister_id),
  CONSTRAINT viewings_proposed_by CHECK (proposed_by IN (seeker_id, lister_id)),
  CONSTRAINT viewings_slots_shape CHECK (public._viewing_slots_shape_ok(proposed_slots)),
  CONSTRAINT viewings_confirmed_slot_shape CHECK (
    confirmed_slot IS NULL OR (NOT isempty(confirmed_slot) AND NOT lower_inf(confirmed_slot) AND NOT upper_inf(confirmed_slot))),
  -- a viewing that is confirmed, or ended after being confirmed, has its time. (One direction only: a reschedule changes the status first and
  -- clears the time after, and a confirmation sets the time first and the status after, so each door passes through a state the other
  -- direction would refuse. A cancelled or expired viewing keeps the time it had, as the record of what was agreed.)
  CONSTRAINT viewings_confirmed_slot_status CHECK (status NOT IN ('confirmed', 'completed', 'no_show') OR confirmed_slot IS NOT NULL),
  CONSTRAINT viewings_seeker_note_length CHECK (seeker_note IS NULL OR char_length(seeker_note) <= 500),
  CONSTRAINT viewings_meeting_note_length CHECK (meeting_note IS NULL OR char_length(meeting_note) <= 300),
  CONSTRAINT viewings_decline_reason_length CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300),
  CONSTRAINT viewings_cancel_reason_length CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 300)
);
COMMENT ON TABLE public.viewings IS 'A viewing of a listing (spec engagement §3). The status is written only by the doors of the S5.3 migration under the guard entity `viewing`; a participant reads it through row security. The exact pin is read through _my_viewing only while the viewing is confirmed or completed.';
-- One OPEN viewing per seeker per listing.
CREATE UNIQUE INDEX viewings_one_open_key ON public.viewings (listing_id, seeker_id) WHERE status IN ('requested', 'rescheduled', 'confirmed');
CREATE INDEX viewings_seeker_id_updated_at_idx ON public.viewings (seeker_id, updated_at DESC);
CREATE INDEX viewings_lister_id_updated_at_idx ON public.viewings (lister_id, updated_at DESC);
CREATE INDEX viewings_listing_id_status_idx ON public.viewings (listing_id, status);
CREATE INDEX viewings_conversation_id_idx ON public.viewings (conversation_id);
CREATE INDEX viewings_confirmed_start_idx ON public.viewings (lower(confirmed_slot)) WHERE status = 'confirmed';

-- The history of a viewing. `actor_id` is NULL for the system (a listing that closed, an expiry).
CREATE TABLE public.viewing_events (
  id         uuid                 PRIMARY KEY DEFAULT gen_random_uuid(),
  viewing_id uuid                 NOT NULL REFERENCES public.viewings (id) ON UPDATE CASCADE ON DELETE CASCADE,
  actor_id   uuid                 REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  event      "ViewingEventKind"   NOT NULL,
  note       text,
  at         timestamptz          NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT viewing_events_note_length CHECK (note IS NULL OR char_length(note) <= 500)
);
CREATE INDEX viewing_events_viewing_id_at_idx ON public.viewing_events (viewing_id, at);

-- A thread's `viewing` cards point at their viewing (S5.1 left the column a plain uuid until this table existed).
ALTER TABLE public.messages
  ADD CONSTRAINT messages_ref_viewing_id_fkey FOREIGN KEY (ref_viewing_id) REFERENCES public.viewings (id) ON UPDATE CASCADE ON DELETE CASCADE;
CREATE INDEX messages_ref_viewing_id_idx ON public.messages (ref_viewing_id) WHERE ref_viewing_id IS NOT NULL;

-- 2. the guard entity -----------------------------------------------------------------------------------------------------------
-- requested -> confirmed | declined | rescheduled | cancelled | expired; rescheduled -> confirmed | cancelled | expired (a second reschedule
-- keeps the status, so it is not an edge); confirmed -> rescheduled | cancelled | completed | no_show | expired. `expired` is the system's:
-- no slot left to confirm, or a confirmed viewing nobody recorded an outcome for within seven days of its end.
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('viewing', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('viewing', 'requested',   'confirmed'),
  ('viewing', 'requested',   'declined'),
  ('viewing', 'requested',   'rescheduled'),
  ('viewing', 'requested',   'cancelled'),
  ('viewing', 'requested',   'expired'),
  ('viewing', 'rescheduled', 'confirmed'),
  ('viewing', 'rescheduled', 'cancelled'),
  ('viewing', 'rescheduled', 'expired'),
  ('viewing', 'confirmed',   'rescheduled'),
  ('viewing', 'confirmed',   'cancelled'),
  ('viewing', 'confirmed',   'completed'),
  ('viewing', 'confirmed',   'no_show'),
  ('viewing', 'confirmed',   'expired');
CREATE TRIGGER trg_viewings_transition_guard
  BEFORE UPDATE OF status ON public.viewings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('viewing', 'status');

-- 3. row security and grants ----------------------------------------------------------------------------------------------------
ALTER TABLE public.viewings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.viewing_events ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.viewings, public.viewing_events TO service_role;
-- The two people of a viewing read the row; nobody writes but the doors. Staff read a viewing through no door at all. NOTE: the row holds
-- the lister's `meeting_note`, which a seeker may only read once the viewing is confirmed, so the application reads a viewing through
-- `_my_viewing(s)` (which gates it) and never selects this table as `authenticated`: the column grant below leaves the note out.
REVOKE ALL ON public.viewings FROM authenticated;
GRANT SELECT (id, listing_id, conversation_id, seeker_id, lister_id, status, proposed_slots, proposed_by, confirmed_slot, seeker_note,
              decline_reason, cancel_reason, cancelled_by, confirmed_at, completed_at, created_at, updated_at) ON public.viewings TO authenticated;
GRANT SELECT ON public.viewing_events TO authenticated;
CREATE POLICY viewings_select ON public.viewings FOR SELECT TO authenticated
  USING (auth.uid() IN (seeker_id, lister_id));
CREATE POLICY viewing_events_select ON public.viewing_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.viewings v WHERE v.id = viewing_id AND auth.uid() IN (v.seeker_id, v.lister_id)));

-- 4. helpers --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._viewing_min_lead() RETURNS interval LANGUAGE sql IMMUTABLE AS $function$ SELECT interval '2 hours' $function$;
CREATE OR REPLACE FUNCTION public._viewing_max_ahead() RETURNS interval LANGUAGE sql IMMUTABLE AS $function$ SELECT interval '30 days' $function$;

-- Builds the slots of a request or a reschedule from two parallel arrays (start, end), sorted by start, and checks them: the shape
-- (`viewing_slots_invalid`) and the time (`viewing_slot_too_soon`, `viewing_slot_too_far`).
CREATE OR REPLACE FUNCTION public._viewing_build_slots(p_starts timestamptz[], p_ends timestamptz[])
 RETURNS tstzrange[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_slots tstzrange[];
  v_now   timestamptz := clock_timestamp();
BEGIN
  IF p_starts IS NULL OR p_ends IS NULL OR cardinality(p_starts) <> cardinality(p_ends) OR cardinality(p_starts) NOT BETWEEN 1 AND 3
     OR EXISTS (SELECT 1 FROM unnest(p_starts, p_ends) AS t(s, e) WHERE s IS NULL OR e IS NULL OR e <= s) THEN
    RAISE EXCEPTION 'viewing_slots_invalid';
  END IF;
  SELECT array_agg(tstzrange(t.s, t.e, '[)') ORDER BY t.s) INTO v_slots FROM unnest(p_starts, p_ends) AS t(s, e);
  IF NOT public._viewing_slots_shape_ok(v_slots) THEN
    RAISE EXCEPTION 'viewing_slots_invalid';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_slots) s WHERE lower(s) < v_now + public._viewing_min_lead()) THEN
    RAISE EXCEPTION 'viewing_slot_too_soon';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_slots) s WHERE lower(s) > v_now + public._viewing_max_ahead()) THEN
    RAISE EXCEPTION 'viewing_slot_too_far';
  END IF;
  RETURN v_slots;
END
$function$;

-- The only writer of `viewings.status`: sets the guard's flag around one update, so the trigger sees a sanctioned writer and checks the edge.
CREATE OR REPLACE FUNCTION public._viewing_set_status(p_id uuid, p_to "ViewingStatus")
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_prev text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  PERFORM set_config('gezalink.transition', 'viewing', true);
  UPDATE public.viewings SET status = p_to, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', v_prev, true);
END
$function$;

-- The time a card and a push name: the confirmed start, else the first of the times on the table.
CREATE OR REPLACE FUNCTION public._viewing_headline_start(p_viewing uuid)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(lower(v.confirmed_slot), (SELECT min(lower(s)) FROM unnest(v.proposed_slots) s)) FROM public.viewings v WHERE v.id = p_viewing
$function$;

-- One step of a viewing's life: the history row and the card in the thread (a message of kind `viewing`, whose `system_vars` is the step:
-- `event`, `note`, `starts_at`). The card is written whatever the thread's status, like an offer's. The other person is told the way any new
-- message tells them (the push job); a system step (no actor) tells both.
CREATE OR REPLACE FUNCTION public._viewing_log(p_viewing uuid, p_actor uuid, p_event "ViewingEventKind", p_note text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_v   public.viewings;
  v_msg uuid;
  v_at  timestamptz := clock_timestamp();
BEGIN
  SELECT v.* INTO v_v FROM public.viewings v WHERE v.id = p_viewing;
  INSERT INTO public.viewing_events (viewing_id, actor_id, event, note, at) VALUES (p_viewing, p_actor, p_event, p_note, v_at);
  INSERT INTO public.messages (conversation_id, sender_id, kind, ref_viewing_id, system_vars, created_at)
  VALUES (v_v.conversation_id, p_actor, 'viewing', p_viewing,
          jsonb_strip_nulls(jsonb_build_object('event', p_event::text, 'note', p_note, 'starts_at', public._viewing_headline_start(p_viewing))), v_at)
  RETURNING id INTO v_msg;
  UPDATE public.conversations SET last_message_at = v_at, updated_at = v_at WHERE id = v_v.conversation_id;
  IF p_actor IS NOT NULL THEN
    UPDATE public.conversation_participants SET last_read_message_id = v_msg WHERE conversation_id = v_v.conversation_id AND profile_id = p_actor;
  END IF;
  UPDATE public.conversation_participants SET archived = false
   WHERE conversation_id = v_v.conversation_id AND profile_id IS DISTINCT FROM p_actor AND archived;
  INSERT INTO public.job_outbox (kind, payload)
  SELECT 'message.push', jsonb_build_object('conversation_id', v_v.conversation_id, 'message_id', v_msg, 'recipient_id', cp.profile_id, 'sender_id', p_actor)
    FROM public.conversation_participants cp
   WHERE cp.conversation_id = v_v.conversation_id AND cp.profile_id IS DISTINCT FROM p_actor;
  RETURN v_msg;
END
$function$;

-- The viewing of the caller, locked, or `viewing_not_found`: a viewing that exists but is not yours looks exactly like one that does not.
CREATE OR REPLACE FUNCTION public._viewing_for_update(p_viewing uuid, p_uid uuid)
 RETURNS public.viewings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v public.viewings;
BEGIN
  SELECT w.* INTO v FROM public.viewings w WHERE w.id = p_viewing AND p_uid IN (w.seeker_id, w.lister_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'viewing_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$function$;

-- 5. the doors ------------------------------------------------------------------------------------------------------------------
-- Ask to see a listing: one to three slots, a note. Opens the caller's thread with the lister when there is none (the same idempotent open as
-- "message the lister"). The order of the refusals is the order the seeker would fix them in.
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
  IF NOT public._has_verified_phone(v_uid) THEN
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

-- Confirm one of the times on the table. The side that did NOT put them there confirms: the lister a seeker's request, the seeker a lister's
-- reschedule. The lister may attach a meeting note ("ring the bell at gate 2"); the seeker reads it once the viewing is confirmed.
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
  IF NOT public._has_verified_phone(v_uid) THEN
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

-- The lister turns a request down.
CREATE OR REPLACE FUNCTION public._decline_viewing(p_viewing uuid, p_reason text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := public._chat_uid();
  v        public.viewings;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.lister_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status <> 'requested' THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  PERFORM public._viewing_set_status(p_viewing, 'declined');
  UPDATE public.viewings SET decline_reason = v_reason WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, 'declined', v_reason);
END
$function$;

-- The lister proposes other times (for a request, or for a viewing already confirmed, or instead of an earlier proposal of theirs). It becomes
-- a new proposal the seeker confirms; a confirmed time, and its reminders, are cleared.
CREATE OR REPLACE FUNCTION public._reschedule_viewing(p_viewing uuid, p_starts timestamptz[], p_ends timestamptz[], p_meeting_note text DEFAULT NULL, p_note text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := public._chat_uid();
  v       public.viewings;
  v_l     record;
  v_slots tstzrange[];
  v_meet  text := nullif(btrim(coalesce(p_meeting_note, '')), '');
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.lister_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status NOT IN ('requested', 'rescheduled', 'confirmed') THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF public._pair_blocked(v.seeker_id, v.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  SELECT l.status, l.deleted_at INTO v_l FROM public.listings l WHERE l.id = v.listing_id;
  IF NOT public.listing_is_discoverable(v_l.status, v_l.deleted_at) THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  v_slots := public._viewing_build_slots(p_starts, p_ends);
  IF (v_meet IS NOT NULL AND char_length(v_meet) > 300) OR (v_note IS NOT NULL AND char_length(v_note) > 500) THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;

  IF v.status <> 'rescheduled' THEN
    PERFORM public._viewing_set_status(p_viewing, 'rescheduled');
  END IF;
  UPDATE public.viewings
     SET proposed_slots = v_slots, proposed_by = v_uid, confirmed_slot = NULL, confirmed_at = NULL,
         meeting_note = coalesce(v_meet, meeting_note),
         reminded_24h_at = NULL, reminded_1h_at = NULL, outcome_prompted_at = NULL, updated_at = clock_timestamp()
   WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, 'rescheduled', v_note);
END
$function$;

-- Either side cancels an open viewing (requested, rescheduled or confirmed). A blocked pair may still cancel: that is cleaning up.
CREATE OR REPLACE FUNCTION public._cancel_viewing(p_viewing uuid, p_reason text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := public._chat_uid();
  v        public.viewings;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.status NOT IN ('requested', 'rescheduled', 'confirmed') THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  PERFORM public._viewing_set_status(p_viewing, 'cancelled');
  UPDATE public.viewings SET cancel_reason = v_reason, cancelled_by = v_uid WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, 'cancelled', v_reason);
END
$function$;

-- The lister records the outcome of a confirmed viewing, once its slot has ended: it happened (`completed`) or the seeker did not come
-- (`no_show`).
CREATE OR REPLACE FUNCTION public._finish_viewing(p_viewing uuid, p_outcome text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._chat_uid();
  v     public.viewings;
BEGIN
  IF p_outcome NOT IN ('completed', 'no_show') THEN
    RAISE EXCEPTION 'invalid_viewing';
  END IF;
  v := public._viewing_for_update(p_viewing, v_uid);
  IF v.lister_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v.status <> 'confirmed' THEN
    RAISE EXCEPTION 'viewing_not_open';
  END IF;
  IF upper(v.confirmed_slot) > clock_timestamp() THEN
    RAISE EXCEPTION 'viewing_not_over';
  END IF;
  PERFORM public._viewing_set_status(p_viewing, p_outcome::"ViewingStatus");
  UPDATE public.viewings SET completed_at = clock_timestamp() WHERE id = p_viewing;
  PERFORM public._viewing_log(p_viewing, v_uid, p_outcome::"ViewingEventKind", NULL);
END
$function$;

-- 6. the listing follows the viewing --------------------------------------------------------------------------------------------
-- A listing that is rented, sold, expired, removed or archived cancels the viewings still open on it, with the reason `listing_unavailable` and
-- a card from the system. A paused listing keeps its viewings (it may resume).
CREATE OR REPLACE FUNCTION public.fn_viewings_follow_listing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT w.id FROM public.viewings w WHERE w.listing_id = NEW.id AND w.status IN ('requested', 'rescheduled', 'confirmed') ORDER BY w.id FOR UPDATE LOOP
    PERFORM public._viewing_set_status(v.id, 'cancelled');
    UPDATE public.viewings SET cancel_reason = 'listing_unavailable', cancelled_by = NULL WHERE id = v.id;
    PERFORM public._viewing_log(v.id, NULL, 'cancelled', 'listing_unavailable');
  END LOOP;
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_viewings_follow_listing
  AFTER UPDATE OF status ON public.listings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('rented', 'sold', 'expired', 'removed', 'archived'))
  EXECUTE FUNCTION public.fn_viewings_follow_listing();

-- 7. reads that cross `listings` and `profiles` ---------------------------------------------------------------------------------
-- One row per viewing of the caller: the shape of "My viewings" (box `made`), the lister's list (box `received`), one viewing's page and the
-- live viewing behind each card of a thread (`p_ids`: those ids only). THE LOCATION GATE IS HERE: the exact pin (`pin_lat`, `pin_lng`) and
-- the lister's `meeting_note` are returned to the seeker only while the viewing is confirmed or completed; the lister reads their own note
-- always, and the pin of their own listing is not needed from here, so they get the same gated answer.
CREATE OR REPLACE FUNCTION public._viewing_rows(p_uid uuid, p_ids uuid[], p_box text, p_status text, p_before timestamptz, p_limit integer)
 RETURNS TABLE(
   viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamptz, confirmed_end timestamptz,
   seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamptz, completed_at timestamptz,
   created_at timestamptz, updated_at timestamptz, next_start timestamptz,
   location_revealed boolean, pin_lat numeric, pin_lng numeric,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT w.id, w.conversation_id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready'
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
$function$;

CREATE OR REPLACE FUNCTION public._my_viewings(p_box text DEFAULT 'made', p_status text DEFAULT NULL, p_limit integer DEFAULT 30, p_before timestamptz DEFAULT NULL)
 RETURNS TABLE(
   viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamptz, confirmed_end timestamptz,
   seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamptz, completed_at timestamptz,
   created_at timestamptz, updated_at timestamptz, next_start timestamptz,
   location_revealed boolean, pin_lat numeric, pin_lng numeric,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_box NOT IN ('made', 'received') OR (p_status IS NOT NULL AND p_status NOT IN ('open', 'done', 'closed')) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  RETURN QUERY SELECT * FROM public._viewing_rows(v_uid, NULL, p_box, p_status, p_before, p_limit);
END
$function$;

CREATE OR REPLACE FUNCTION public._my_viewing(p_viewing uuid)
 RETURNS TABLE(
   viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamptz, confirmed_end timestamptz,
   seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamptz, completed_at timestamptz,
   created_at timestamptz, updated_at timestamptz, next_start timestamptz,
   location_revealed boolean, pin_lat numeric, pin_lng numeric,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._viewing_rows(v_uid, ARRAY[p_viewing], NULL, NULL, NULL, 1);
END
$function$;

-- The live viewings behind the cards of one page of a thread (at most 100 ids), as the caller sees them.
CREATE OR REPLACE FUNCTION public._my_viewings_by_ids(p_ids uuid[])
 RETURNS TABLE(
   viewing_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, listing_area text, my_role text, status text, slots jsonb, proposed_by uuid, confirmed_start timestamptz, confirmed_end timestamptz,
   seeker_note text, meeting_note text, decline_reason text, cancel_reason text, cancelled_by uuid, confirmed_at timestamptz, completed_at timestamptz,
   created_at timestamptz, updated_at timestamptz, next_start timestamptz,
   location_revealed boolean, pin_lat numeric, pin_lng numeric,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  RETURN QUERY SELECT * FROM public._viewing_rows(v_uid, coalesce(p_ids, '{}'), NULL, NULL, NULL, 100);
END
$function$;

-- 8. the cron (service role: `viewing-reminder`) --------------------------------------------------------------------------------
-- One pass. Everything it does is claimed by writing the row it acts on, so two overlapping runs, or a run that is retried, never send a
-- reminder or post an expiry twice (rows another transaction holds are skipped; the next run takes them).
--   expiry   a requested or rescheduled viewing whose every time has already started cannot be confirmed any more; a confirmed one whose slot
--            ended seven days ago with no outcome recorded is closed as `expired`. Each posts its card.
--   T-24h    a confirmed viewing that starts within 24 hours and was confirmed more than 24 hours ahead tells both people (`viewing.reminder_24h`).
--   T-1h     a confirmed viewing that starts within the hour tells both people (`viewing.reminder_1h`).
--   outcome  a confirmed viewing whose slot has ended tells the LISTER to record it (`viewing.outcome_due`); the card in the thread offers the
--            buttons once the slot is over.
-- A reminder is a `notification.send` job (apps/api renders it in the person's language, writes the in-app row and the push), queued in the
-- transaction that claims it.
CREATE OR REPLACE FUNCTION public._viewing_notify(p_viewing uuid, p_key text, p_recipient uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.job_outbox (kind, payload)
  SELECT 'notification.send', jsonb_build_object(
           'key', p_key, 'recipient_id', p_recipient, 'entity_id', w.id,
           'vars', jsonb_build_object('listing_title', l.title, 'starts_at', lower(w.confirmed_slot)))
    FROM public.viewings w JOIN public.listings l ON l.id = w.listing_id
   WHERE w.id = p_viewing
$function$;

CREATE OR REPLACE FUNCTION public._viewing_tick(p_limit integer DEFAULT 500)
 RETURNS TABLE(expired integer, reminded_24h integer, reminded_1h integer, outcome_prompts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v        record;
  v_limit  integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  v_exp    integer := 0;
  v_24     integer := 0;
  v_1      integer := 0;
  v_out    integer := 0;
BEGIN
  FOR v IN
    SELECT w.id FROM public.viewings w
     WHERE (w.status IN ('requested', 'rescheduled') AND NOT EXISTS (SELECT 1 FROM unnest(w.proposed_slots) s WHERE lower(s) > clock_timestamp()))
        OR (w.status = 'confirmed' AND upper(w.confirmed_slot) < clock_timestamp() - interval '7 days')
     ORDER BY w.updated_at LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public._viewing_set_status(v.id, 'expired');
    PERFORM public._viewing_log(v.id, NULL, 'expired', NULL);
    v_exp := v_exp + 1;
  END LOOP;

  FOR v IN
    SELECT w.id, w.seeker_id, w.lister_id FROM public.viewings w
     WHERE w.status = 'confirmed' AND w.reminded_24h_at IS NULL
       AND lower(w.confirmed_slot) > clock_timestamp() + interval '1 hour' AND lower(w.confirmed_slot) <= clock_timestamp() + interval '24 hours'
       AND w.confirmed_at < lower(w.confirmed_slot) - interval '24 hours'
     ORDER BY lower(w.confirmed_slot) LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.viewings SET reminded_24h_at = clock_timestamp() WHERE id = v.id;
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_24h', v.seeker_id);
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_24h', v.lister_id);
    v_24 := v_24 + 1;
  END LOOP;

  FOR v IN
    SELECT w.id, w.seeker_id, w.lister_id FROM public.viewings w
     WHERE w.status = 'confirmed' AND w.reminded_1h_at IS NULL
       AND lower(w.confirmed_slot) > clock_timestamp() AND lower(w.confirmed_slot) <= clock_timestamp() + interval '1 hour'
     ORDER BY lower(w.confirmed_slot) LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.viewings SET reminded_1h_at = clock_timestamp() WHERE id = v.id;
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_1h', v.seeker_id);
    PERFORM public._viewing_notify(v.id, 'viewing.reminder_1h', v.lister_id);
    v_1 := v_1 + 1;
  END LOOP;

  FOR v IN
    SELECT w.id, w.lister_id FROM public.viewings w
     WHERE w.status = 'confirmed' AND w.outcome_prompted_at IS NULL AND upper(w.confirmed_slot) <= clock_timestamp()
     ORDER BY upper(w.confirmed_slot) LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.viewings SET outcome_prompted_at = clock_timestamp() WHERE id = v.id;
    PERFORM public._viewing_notify(v.id, 'viewing.outcome_due', v.lister_id);
    v_out := v_out + 1;
  END LOOP;

  RETURN QUERY SELECT v_exp, v_24, v_1, v_out;
END
$function$;

-- 9. grants ---------------------------------------------------------------------------------------------------------------------
-- The doors and the caller-scoped reads: `authenticated` (each starts by asking who the caller is) and the service role. The internals and
-- the cron's function are the service role's alone.
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_viewing_slots_shape_ok(tstzrange[])', '_viewing_min_lead()', '_viewing_max_ahead()', '_viewing_build_slots(timestamptz[], timestamptz[])',
    '_viewing_set_status(uuid, "ViewingStatus")', '_viewing_headline_start(uuid)', '_viewing_log(uuid, uuid, "ViewingEventKind", text)',
    '_viewing_for_update(uuid, uuid)', '_request_viewing(uuid, timestamptz[], timestamptz[], text)', '_confirm_viewing(uuid, timestamptz, text)',
    '_decline_viewing(uuid, text)', '_reschedule_viewing(uuid, timestamptz[], timestamptz[], text, text)', '_cancel_viewing(uuid, text)',
    '_finish_viewing(uuid, text)', 'fn_viewings_follow_listing()',
    '_viewing_rows(uuid, uuid[], text, text, timestamptz, integer)', '_my_viewings(text, text, integer, timestamptz)', '_my_viewing(uuid)',
    '_my_viewings_by_ids(uuid[])', '_viewing_notify(uuid, text, uuid)', '_viewing_tick(integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    '_viewing_min_lead()', '_viewing_max_ahead()',
    '_request_viewing(uuid, timestamptz[], timestamptz[], text)', '_confirm_viewing(uuid, timestamptz, text)', '_decline_viewing(uuid, text)',
    '_reschedule_viewing(uuid, timestamptz[], timestamptz[], text, text)', '_cancel_viewing(uuid, text)', '_finish_viewing(uuid, text)',
    '_my_viewings(text, text, integer, timestamptz)', '_my_viewing(uuid)', '_my_viewings_by_ids(uuid[])'
  ] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END
$grants$;
