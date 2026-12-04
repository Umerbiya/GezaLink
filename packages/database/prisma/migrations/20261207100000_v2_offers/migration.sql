-- v2 S5.2: offers (spec engagement §2, decisions D12, Q6, Q7).
--
-- A seeker makes an offer on a listing inside their thread with the lister; the two can counter each other up to a cap; the lister (or the
-- seeker, on a counter) accepts, which puts the listing `under_offer` and declines every rival in the SAME transaction. What is in this file:
--
--   1. configuration: `offer_response_hours` (72), and `offer_counter_cap` now defaults to 3 (each way).
--   2. the tables `offers` and `offer_events`, the foreign key from `messages.ref_offer_id`, and the one-open-offer unique index.
--   3. the guard entity `offer` (seven statuses, eleven edges, `enforce`). Terminal: declined, withdrawn, expired, rescinded.
--   4. row security: the two people of an offer read it; every write is a SQL door (`authenticated` has no write grant).
--   5. the doors: submit, counter, accept, decline, withdraw, rescind (the seeker's). Each one writes an `offer_events` row and posts an `offer`
--      card into the thread (`_offer_log`), in the transaction of the move.
--   6. the listing follows the offer and the offer follows the listing: accept moves the listing to `under_offer`; a listing that leaves
--      `under_offer` for `active` (the lister's `reopenListing`, or the seeker's rescind) rescinds the accepted offer; a listing that is
--      rented, sold, expired, removed or archived declines every open offer. All of it in triggers and doors, never in a second statement
--      of the client.
--   7. the reads that cross `listings` and `profiles` (`authenticated` cannot read either): "my offers", one offer.
--   8. the expiry (service role, the `offer-expiry` cron).
--
-- The amount is checked against the listing's price in a band of -50% to +20% (`_offer_amount_ok`); outside it the door raises
-- `offer_amount_out_of_range`. A rent offer carries the monthly rent, a move-in date and a lease term; a sale offer carries the price and
-- an optional financing note (decision Q7). A seeker may have one open offer per listing and as many listings as they like (decision Q6).

-- 1. configuration --------------------------------------------------------------------------------------------------------------
-- `offer_counter_cap`: how many times EACH side may counter one offer. The column predates v2 with a default of 10; the spec says 3, so the
-- default moves (a row an admin already saved keeps its value). `offer_response_hours`: how long an offer waits for the other side's move.
ALTER TABLE public.system_configuration
  ALTER COLUMN offer_counter_cap SET DEFAULT 3,
  ADD COLUMN offer_response_hours integer NOT NULL DEFAULT 72,
  ADD CONSTRAINT ck_sysconfig_offer_response_hours CHECK (offer_response_hours BETWEEN 1 AND 720);

CREATE OR REPLACE FUNCTION public._cfg(p_key text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v numeric;
BEGIN
  -- the whitelist is the point: a typo must be an error, not a silent default. Later stages add their keys here.
  IF p_key NOT IN ('offer_counter_cap', 'offer_response_hours', 'spot_check_rate', 'badge_fast_reply_hours', 'badge_fast_reply_min_threads', 'vat_rate',
                   'billing_enforce', 'free_window_duration_days', 'premium_slots_per_page', 'featured_slots_per_city') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'offer_response_hours' THEN s.offer_response_hours::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate
                    WHEN 'badge_fast_reply_hours' THEN s.badge_fast_reply_hours
                    WHEN 'badge_fast_reply_min_threads' THEN s.badge_fast_reply_min_threads::numeric
                    WHEN 'vat_rate' THEN s.vat_rate
                    WHEN 'billing_enforce' THEN (CASE WHEN s.billing_enforce THEN 1 ELSE 0 END)::numeric
                    WHEN 'free_window_duration_days' THEN s.free_window_duration_days::numeric
                    WHEN 'premium_slots_per_page' THEN s.premium_slots_per_page::numeric
                    WHEN 'featured_slots_per_city' THEN s.featured_slots_per_city::numeric END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 3 WHEN 'offer_response_hours' THEN 72 WHEN 'spot_check_rate' THEN 0.2
                               WHEN 'badge_fast_reply_hours' THEN 4 WHEN 'badge_fast_reply_min_threads' THEN 5
                               WHEN 'vat_rate' THEN 0.15 WHEN 'billing_enforce' THEN 0
                               WHEN 'free_window_duration_days' THEN 30
                               WHEN 'premium_slots_per_page' THEN 3 WHEN 'featured_slots_per_city' THEN 4 END);
END
$function$;

-- 2. tables ---------------------------------------------------------------------------------------------------------------------
CREATE TYPE "OfferStatus" AS ENUM ('pending', 'countered', 'accepted', 'declined', 'withdrawn', 'expired', 'rescinded');
CREATE TYPE "OfferEventKind" AS ENUM ('submitted', 'countered', 'accepted', 'declined', 'withdrawn', 'expired', 'rescinded');

-- `last_actor_id` is who made the last move: the other side is the one whose turn it is (accept, decline and counter belong to them).
-- `counter_count` is the number of counters of both sides together; the cap is per side and is read from `offer_events`.
-- `asking_price` is the listing's price when the offer was made, so the card still reads right after the lister changes the price.
CREATE TABLE public.offers (
  id                 uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id         uuid           NOT NULL REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  conversation_id    uuid           NOT NULL REFERENCES public.conversations (id) ON UPDATE CASCADE ON DELETE CASCADE,
  seeker_id          uuid           NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  lister_id          uuid           NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  status             "OfferStatus"  NOT NULL DEFAULT 'pending',
  amount             numeric(15,2)  NOT NULL,
  currency           text           NOT NULL DEFAULT 'ETB',
  purpose            "ListingPurpose" NOT NULL,
  asking_price       numeric(15,2)  NOT NULL,
  move_in_date       date,
  lease_term_months  integer,
  financing_note     text,
  message            text,
  counter_count      integer        NOT NULL DEFAULT 0,
  last_actor_id      uuid           NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE CASCADE,
  decline_reason     text,
  expires_at         timestamptz    NOT NULL,
  created_at         timestamptz    NOT NULL DEFAULT clock_timestamp(),
  updated_at         timestamptz    NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT offers_two_people CHECK (seeker_id <> lister_id),
  CONSTRAINT offers_last_actor CHECK (last_actor_id IN (seeker_id, lister_id)),
  CONSTRAINT offers_amount_positive CHECK (amount > 0 AND asking_price > 0),
  CONSTRAINT offers_currency CHECK (currency = 'ETB'),
  CONSTRAINT offers_counter_count CHECK (counter_count >= 0),
  CONSTRAINT offers_message_length CHECK (message IS NULL OR char_length(message) <= 500),
  CONSTRAINT offers_financing_note_length CHECK (financing_note IS NULL OR char_length(financing_note) <= 300),
  CONSTRAINT offers_decline_reason_length CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300),
  -- rent carries a move-in date and a lease term and no financing note; sale carries neither date nor term (spec §2, decision Q7)
  CONSTRAINT offers_purpose_fields CHECK (
    CASE purpose
      WHEN 'rent' THEN move_in_date IS NOT NULL AND lease_term_months BETWEEN 1 AND 120 AND financing_note IS NULL
      ELSE move_in_date IS NULL AND lease_term_months IS NULL
    END)
);
COMMENT ON TABLE public.offers IS 'An offer on a listing (spec engagement §2). The status is written only by the doors of the S5.2 migration under the guard entity `offer`; a participant reads it through row security.';
-- One OPEN offer per seeker per listing (decision Q6); the same seeker may have open offers on other listings.
CREATE UNIQUE INDEX offers_one_open_key ON public.offers (listing_id, seeker_id) WHERE status IN ('pending', 'countered');
CREATE INDEX offers_seeker_id_updated_at_idx ON public.offers (seeker_id, updated_at DESC);
CREATE INDEX offers_lister_id_updated_at_idx ON public.offers (lister_id, updated_at DESC);
CREATE INDEX offers_listing_id_status_idx ON public.offers (listing_id, status);
CREATE INDEX offers_conversation_id_idx ON public.offers (conversation_id);
CREATE INDEX offers_due_idx ON public.offers (expires_at) WHERE status IN ('pending', 'countered');

-- The history of an offer: every move, with the amount and the note it carried. `actor_id` is NULL for the system (a rival declined by an
-- acceptance, an expiry, a listing that closed).
CREATE TABLE public.offer_events (
  id        uuid              PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id  uuid              NOT NULL REFERENCES public.offers (id) ON UPDATE CASCADE ON DELETE CASCADE,
  actor_id  uuid              REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE SET NULL,
  event     "OfferEventKind"  NOT NULL,
  amount    numeric(15,2),
  note      text,
  at        timestamptz       NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT offer_events_note_length CHECK (note IS NULL OR char_length(note) <= 500)
);
CREATE INDEX offer_events_offer_id_at_idx ON public.offer_events (offer_id, at);
CREATE INDEX offer_events_offer_id_actor_id_event_idx ON public.offer_events (offer_id, actor_id, event);

-- A thread's `offer` cards point at their offer (S5.1 left the column a plain uuid until this table existed).
ALTER TABLE public.messages
  ADD CONSTRAINT messages_ref_offer_id_fkey FOREIGN KEY (ref_offer_id) REFERENCES public.offers (id) ON UPDATE CASCADE ON DELETE CASCADE;
CREATE INDEX messages_ref_offer_id_idx ON public.messages (ref_offer_id) WHERE ref_offer_id IS NOT NULL;

-- 3. the guard entity -----------------------------------------------------------------------------------------------------------
-- pending -> countered | accepted | declined | withdrawn | expired; countered -> accepted | declined | withdrawn | expired (a counter of a counter
-- keeps the status, so it is not an edge); accepted -> rescinded. declined, withdrawn, expired and rescinded are terminal.
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('offer', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('offer', 'pending',   'countered'),
  ('offer', 'pending',   'accepted'),
  ('offer', 'pending',   'declined'),
  ('offer', 'pending',   'withdrawn'),
  ('offer', 'pending',   'expired'),
  ('offer', 'countered', 'accepted'),
  ('offer', 'countered', 'declined'),
  ('offer', 'countered', 'withdrawn'),
  ('offer', 'countered', 'expired'),
  ('offer', 'accepted',  'rescinded');
CREATE TRIGGER trg_offers_transition_guard
  BEFORE UPDATE OF status ON public.offers
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('offer', 'status');

-- 4. row security and grants ----------------------------------------------------------------------------------------------------
ALTER TABLE public.offers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offer_events ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.offers, public.offer_events TO service_role;
-- The two people of an offer read it; nobody writes but the doors. Staff read an offer through no door at all (a moderator sees a thread
-- only while it has an open report, and then only the thread).
GRANT SELECT ON public.offers, public.offer_events TO authenticated;
CREATE POLICY offers_select ON public.offers FOR SELECT TO authenticated
  USING (auth.uid() IN (seeker_id, lister_id));
CREATE POLICY offer_events_select ON public.offer_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.offers o WHERE o.id = offer_id AND auth.uid() IN (o.seeker_id, o.lister_id)));

-- 5. helpers --------------------------------------------------------------------------------------------------------------------
-- The band of spec §2: -50% to +20% of the listing's price, ends included.
CREATE OR REPLACE FUNCTION public._offer_amount_ok(p_price numeric, p_amount numeric)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT p_amount IS NOT NULL AND p_price IS NOT NULL AND p_amount >= round(p_price * 0.5, 2) AND p_amount <= round(p_price * 1.2, 2)
$function$;

-- The only writer of `offers.status`: sets the guard's flag around one update, so the trigger sees a sanctioned writer and checks the edge.
CREATE OR REPLACE FUNCTION public._offer_set_status(p_id uuid, p_to "OfferStatus", p_reason text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_prev text := coalesce(current_setting('gezalink.transition', true), '');
BEGIN
  PERFORM set_config('gezalink.transition', 'offer', true);
  UPDATE public.offers SET status = p_to, decline_reason = coalesce(p_reason, decline_reason), updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM set_config('gezalink.transition', v_prev, true);
END
$function$;

-- One step of an offer's life: the history row and the card in the thread (a message of kind `offer`, whose `system_vars` is the step:
-- `event`, `amount`, `note`). The card is written whatever the thread's status: a closed or blocked thread still shows how an offer ended. The
-- other person is told the way any new message tells them (the push job); a system step (no actor) tells both.
CREATE OR REPLACE FUNCTION public._offer_log(p_offer uuid, p_actor uuid, p_event "OfferEventKind", p_amount numeric DEFAULT NULL, p_note text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o   public.offers;
  v_msg uuid;
  v_at  timestamptz := clock_timestamp();
BEGIN
  SELECT o.* INTO v_o FROM public.offers o WHERE o.id = p_offer;
  INSERT INTO public.offer_events (offer_id, actor_id, event, amount, note, at) VALUES (p_offer, p_actor, p_event, p_amount, p_note, v_at);
  INSERT INTO public.messages (conversation_id, sender_id, kind, ref_offer_id, system_vars, created_at)
  VALUES (v_o.conversation_id, p_actor, 'offer', p_offer,
          jsonb_strip_nulls(jsonb_build_object('event', p_event::text, 'amount', p_amount, 'note', p_note)), v_at)
  RETURNING id INTO v_msg;
  UPDATE public.conversations SET last_message_at = v_at, updated_at = v_at WHERE id = v_o.conversation_id;
  IF p_actor IS NOT NULL THEN
    UPDATE public.conversation_participants SET last_read_message_id = v_msg WHERE conversation_id = v_o.conversation_id AND profile_id = p_actor;
  END IF;
  UPDATE public.conversation_participants SET archived = false
   WHERE conversation_id = v_o.conversation_id AND profile_id IS DISTINCT FROM p_actor AND archived;
  INSERT INTO public.job_outbox (kind, payload)
  SELECT 'message.push', jsonb_build_object('conversation_id', v_o.conversation_id, 'message_id', v_msg, 'recipient_id', cp.profile_id, 'sender_id', p_actor)
    FROM public.conversation_participants cp
   WHERE cp.conversation_id = v_o.conversation_id AND cp.profile_id IS DISTINCT FROM p_actor;
  RETURN v_msg;
END
$function$;

-- The offer of the caller, locked, or `offer_not_found`: an offer that exists but is not yours looks exactly like one that does not.
CREATE OR REPLACE FUNCTION public._offer_for_update(p_offer uuid, p_uid uuid)
 RETURNS public.offers
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v public.offers;
BEGIN
  SELECT o.* INTO v FROM public.offers o WHERE o.id = p_offer AND p_uid IN (o.seeker_id, o.lister_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$function$;

CREATE OR REPLACE FUNCTION public._offer_response_interval()
 RETURNS interval
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$ SELECT make_interval(hours => public._cfg('offer_response_hours')::integer) $function$;

-- 6. the doors ------------------------------------------------------------------------------------------------------------------
-- Make an offer. Opens the caller's thread with the lister when there is none (the same idempotent open as "message the lister"). The order
-- of the refusals is the order the seeker would fix them in.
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
  IF NOT public._has_verified_phone(v_uid) THEN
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

-- Counter: the side whose turn it is names a new amount. Each side may counter `offer_counter_cap` times (the cap is per side, so a seeker
-- who has countered three times cannot, and the lister who has not yet still can).
CREATE OR REPLACE FUNCTION public._counter_offer(p_offer uuid, p_amount numeric, p_note text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_o    public.offers;
  v_l    record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_o.last_actor_id = v_uid THEN
    RAISE EXCEPTION 'offer_not_your_turn';
  END IF;
  IF public._pair_blocked(v_o.seeker_id, v_o.lister_id) THEN
    RAISE EXCEPTION 'conversation_blocked';
  END IF;
  SELECT l.status, l.deleted_at, l.price INTO v_l FROM public.listings l WHERE l.id = v_o.listing_id;
  IF v_l.deleted_at IS NOT NULL OR v_l.status <> 'active' THEN
    RAISE EXCEPTION 'listing_unavailable';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount = v_o.amount OR (v_note IS NOT NULL AND char_length(v_note) > 500) THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  IF NOT public._offer_amount_ok(v_l.price, p_amount) THEN
    RAISE EXCEPTION 'offer_amount_out_of_range';
  END IF;
  IF (SELECT count(*) FROM public.offer_events e WHERE e.offer_id = p_offer AND e.actor_id = v_uid AND e.event = 'countered')
       >= public._cfg('offer_counter_cap')::integer THEN
    RAISE EXCEPTION 'offer_counter_cap_reached';
  END IF;

  IF v_o.status = 'pending' THEN
    PERFORM public._offer_set_status(p_offer, 'countered');
  END IF;
  UPDATE public.offers SET amount = p_amount, counter_count = counter_count + 1, last_actor_id = v_uid,
                           expires_at = clock_timestamp() + public._offer_response_interval(), updated_at = clock_timestamp()
   WHERE id = p_offer;
  PERFORM public._offer_log(p_offer, v_uid, 'countered', p_amount, v_note);
END
$function$;

-- Accept the offer on the table (the side that did NOT make the last move). In ONE transaction: the offer is accepted, the listing becomes
-- `under_offer` (decision D12: still visible, with a badge) and every other open offer on the listing is declined by the system, with a
-- card in its thread. The listing is locked first and the offers after it, so two acceptances on the same listing queue instead of
-- deadlocking, and the second finds the listing already `under_offer`.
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
  IF NOT public._has_verified_phone(v_uid) THEN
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

-- Decline the offer on the table (the side that did not make the last move): the lister a new offer or a counter, the seeker a counter.
CREATE OR REPLACE FUNCTION public._decline_offer(p_offer uuid, p_reason text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := public._chat_uid();
  v_o      public.offers;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_o.last_actor_id = v_uid THEN
    RAISE EXCEPTION 'offer_not_your_turn';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  PERFORM public._offer_set_status(p_offer, 'declined', v_reason);
  UPDATE public.offers SET last_actor_id = v_uid WHERE id = p_offer;
  PERFORM public._offer_log(p_offer, v_uid, 'declined', NULL, v_reason);
END
$function$;

-- The seeker takes their offer back, whoever's turn it is. (A blocked pair may still withdraw and decline: that is cleaning up, not dealing.)
CREATE OR REPLACE FUNCTION public._withdraw_offer(p_offer uuid, p_note text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._chat_uid();
  v_o    public.offers;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.seeker_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_o.status NOT IN ('pending', 'countered') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  PERFORM public._offer_set_status(p_offer, 'withdrawn');
  UPDATE public.offers SET last_actor_id = v_uid WHERE id = p_offer;
  PERFORM public._offer_log(p_offer, v_uid, 'withdrawn', NULL, v_note);
END
$function$;

-- The seeker backs out of an offer they had accepted (spec §2: "seeker withdraw-after-accept"): the listing goes back to `active`, and the
-- trigger below turns the accepted offer into `rescinded`. The lister's side of this is `reopenListing`, which takes the same trigger.
CREATE OR REPLACE FUNCTION public._rescind_offer(p_offer uuid, p_note text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := public._chat_uid();
  v_listing uuid;
  v_status  text;
  v_o       public.offers;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  SELECT o.listing_id INTO v_listing FROM public.offers o WHERE o.id = p_offer AND v_uid IN (o.seeker_id, o.lister_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT l.status::text INTO v_status FROM public.listings l WHERE l.id = v_listing FOR UPDATE;
  v_o := public._offer_for_update(p_offer, v_uid);
  IF v_o.seeker_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_o.status <> 'accepted' OR v_status <> 'under_offer' THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_offer';
  END IF;
  PERFORM set_config('gezalink.offer_note', coalesce(v_note, ''), true);
  IF NOT public._transition_listing(v_listing, 'active', 'under_offer') THEN
    RAISE EXCEPTION 'offer_not_open';
  END IF;
  PERFORM set_config('gezalink.offer_note', '', true);
END
$function$;

-- The listing and its offers move together. A listing that leaves `under_offer` for `active` rescinds the accepted offer, whoever moved it
-- (the lister's `reopenListing`, the seeker's `_rescind_offer`, a moderator); a listing that closes (rented, sold, expired, removed,
-- archived) declines the offers still open on it. The accepted offer of a listing that was rented or sold stays as the record (spec §2).
-- The actor of the event is the caller when they are one of the two people of the offer, and the system otherwise.
CREATE OR REPLACE FUNCTION public.fn_offers_follow_listing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o     record;
  v_actor uuid;
  v_note  text := nullif(current_setting('gezalink.offer_note', true), '');
BEGIN
  IF OLD.status = 'under_offer' AND NEW.status = 'active' THEN
    FOR v_o IN SELECT o.id, o.seeker_id, o.lister_id FROM public.offers o WHERE o.listing_id = NEW.id AND o.status = 'accepted' ORDER BY o.id FOR UPDATE LOOP
      v_actor := CASE WHEN auth.uid() IN (v_o.seeker_id, v_o.lister_id) THEN auth.uid() END;
      PERFORM public._offer_set_status(v_o.id, 'rescinded');
      PERFORM public._offer_log(v_o.id, v_actor, 'rescinded', NULL, v_note);
    END LOOP;
  ELSIF NEW.status IN ('rented', 'sold', 'expired', 'removed', 'archived') THEN
    FOR v_o IN SELECT o.id FROM public.offers o WHERE o.listing_id = NEW.id AND o.status IN ('pending', 'countered') ORDER BY o.id FOR UPDATE LOOP
      PERFORM public._offer_set_status(v_o.id, 'declined', 'listing_unavailable');
      PERFORM public._offer_log(v_o.id, NULL, 'declined', NULL, 'listing_unavailable');
    END LOOP;
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_offers_follow_listing
  AFTER UPDATE OF status ON public.listings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_offers_follow_listing();

-- 7. reads that cross `listings` and `profiles` ---------------------------------------------------------------------------------
-- One row per offer of the caller: the shape of "My offers" (box `made`), "Offers received" (box `received`), one offer's page and the live
-- offer behind each card of a thread (`p_offers`: those ids only).
CREATE OR REPLACE FUNCTION public._offer_rows(p_uid uuid, p_offers uuid[], p_box text, p_status text, p_before timestamptz, p_limit integer)
 RETURNS TABLE(
   offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer,
   financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamptz,
   created_at timestamptz, updated_at timestamptz,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[],
   my_counters integer, counter_cap integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT o.id, o.conversation_id, l.id, l.title, l.price, l.purpose::text, l.status::text,
         (SELECT lm.storage_url FROM public.listing_media lm WHERE lm.listing_id = l.id AND lm.media_type = 'image' AND lm.status = 'ready'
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
$function$;

CREATE OR REPLACE FUNCTION public._my_offers(p_box text DEFAULT 'made', p_status text DEFAULT NULL, p_limit integer DEFAULT 30, p_before timestamptz DEFAULT NULL)
 RETURNS TABLE(
   offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer,
   financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamptz,
   created_at timestamptz, updated_at timestamptz,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[],
   my_counters integer, counter_cap integer)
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
  IF p_box NOT IN ('made', 'received') OR (p_status IS NOT NULL AND p_status NOT IN ('open', 'accepted', 'closed')) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  RETURN QUERY SELECT * FROM public._offer_rows(v_uid, NULL, p_box, p_status, p_before, p_limit);
END
$function$;

CREATE OR REPLACE FUNCTION public._my_offer(p_offer uuid)
 RETURNS TABLE(
   offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer,
   financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamptz,
   created_at timestamptz, updated_at timestamptz,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[],
   my_counters integer, counter_cap integer)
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
  RETURN QUERY SELECT * FROM public._offer_rows(v_uid, ARRAY[p_offer], NULL, NULL, NULL, 1);
END
$function$;

-- The live offers behind the cards of one page of a thread (at most 100 ids), as the caller sees them.
CREATE OR REPLACE FUNCTION public._my_offers_by_ids(p_ids uuid[])
 RETURNS TABLE(
   offer_id uuid, conversation_id uuid, listing_id uuid, listing_title text, listing_price numeric, listing_purpose text, listing_status text,
   listing_photo text, my_role text, status text, amount numeric, asking_price numeric, purpose text, move_in_date date, lease_term_months integer,
   financing_note text, message text, counter_count integer, last_actor_id uuid, decline_reason text, expires_at timestamptz,
   created_at timestamptz, updated_at timestamptz,
   counterpart_id uuid, counterpart_name text, counterpart_avatar text, counterpart_trust_badges text[], counterpart_status_badges text[],
   my_counters integer, counter_cap integer)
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
  RETURN QUERY SELECT * FROM public._offer_rows(v_uid, coalesce(p_ids, '{}'), NULL, NULL, NULL, 100);
END
$function$;

-- 8. expiry (service role: the `offer-expiry` cron) -----------------------------------------------------------------------------
-- An open offer whose other side did not move in `offer_response_hours` expires. Rows another transaction holds are skipped (the next run
-- takes them), so the cron never waits behind a seeker who is countering.
CREATE OR REPLACE FUNCTION public._expire_offers(p_limit integer DEFAULT 500)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o record;
  v_n integer := 0;
BEGIN
  FOR v_o IN
    SELECT o.id FROM public.offers o
     WHERE o.status IN ('pending', 'countered') AND o.expires_at <= clock_timestamp()
     ORDER BY o.expires_at LIMIT least(greatest(coalesce(p_limit, 500), 1), 2000) FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public._offer_set_status(v_o.id, 'expired');
    PERFORM public._offer_log(v_o.id, NULL, 'expired', NULL, NULL);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$function$;

-- 9. grants ---------------------------------------------------------------------------------------------------------------------
-- The doors and the caller-scoped reads: `authenticated` (each starts by asking who the caller is) and the service role. The internals and
-- the expiry are the service role's alone.
DO $grants$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    '_offer_amount_ok(numeric, numeric)', '_offer_set_status(uuid, "OfferStatus", text)',
    '_offer_log(uuid, uuid, "OfferEventKind", numeric, text)', '_offer_for_update(uuid, uuid)', '_offer_response_interval()',
    '_submit_offer(uuid, numeric, date, integer, text, text)', '_counter_offer(uuid, numeric, text)', '_accept_offer(uuid)',
    '_decline_offer(uuid, text)', '_withdraw_offer(uuid, text)', '_rescind_offer(uuid, text)', 'fn_offers_follow_listing()',
    '_offer_rows(uuid, uuid[], text, text, timestamptz, integer)', '_my_offers(text, text, integer, timestamptz)', '_my_offer(uuid)',
    '_my_offers_by_ids(uuid[])', '_expire_offers(integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    '_offer_amount_ok(numeric, numeric)', '_submit_offer(uuid, numeric, date, integer, text, text)', '_counter_offer(uuid, numeric, text)',
    '_accept_offer(uuid)', '_decline_offer(uuid, text)', '_withdraw_offer(uuid, text)', '_rescind_offer(uuid, text)',
    '_my_offers(text, text, integer, timestamptz)', '_my_offer(uuid)', '_my_offers_by_ids(uuid[])'
  ] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END
$grants$;
