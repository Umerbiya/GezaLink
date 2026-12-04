-- v2 S4.6: subscriptions (spec monetization §5, decision D9).
--
-- A plan (S4.1) a user pays for by month or year. What it gives is an entitlement (S4.3) like anything else paid, so the listing and
-- boost code never look at a subscription: they ask for a slot or a boost and are handed one.
--
--   1. subscriptions, subscription_payments: the tables, the guard entity `subscription`, row security, the entitlements FK.
--   2. Slots. A subscriber may hold `listing_quota` live listings (pending_review, active, paused, under_offer) backed by a
--      `subscription` slot. `_sub_sync_slots` keeps (available slots + live backed listings) = quota: it mints up to it, every slot
--      valid until the period ends, and withdraws surplus. A trigger on `listings` runs it when a backed listing leaves the live
--      statuses, so a rented or expired listing frees its place.
--   3. Credits. `_sub_mint_credits` mints the plan's monthly boost credits, one window of a month at a time, valid until the
--      window ends (they do not roll over). A yearly period is twelve windows.
--   4. The three ways an order starts or extends one (`_apply_order_subscriptions`, called from `_attach_order_listings` on
--      confirmation): a start, a renewal (extends from `current_period_end`, no gap), an upgrade (starts now, the rest of the old period
--      comes back as credits). A refund ends the subscription (`_revoke_order_entitlements` is wrapped).
--   5. The lister's doors: `_cancel_my_subscription` (at period end, or take it back), `_downgrade_my_subscription` (at period end),
--      `_peek_subscription_product` (what a subscribe or an upgrade would buy, and why not), `_has_active_subscription`.
--   6. The cron body `_subscription_tick`: period end -> past_due (grace, listings stay live, the badge goes) or cancelled; grace end
--      -> lapsed (listings beyond what single slots cover are paused, newest-ranked first); a downgrade takes effect; the next credit
--      window is minted. Renewal orders (T-7, T-1) are created in TypeScript (they need the quote and the reference generator); the
--      SQL here lists what is due (`_subscription_renewals_due`) and marks it done (`_mark_subscription_renewal`).
--   7. The member badge: `_profile_member_badge` and the `profile_badges` view.
--   8. `_release_listing_slot`: a rejected listing that held a subscription slot gives no credit (the quota is its own refund).
--
-- Writes are SQL doors only: `authenticated` has no INSERT / UPDATE / DELETE grant on either table, and every status move sets the
-- transaction-local `gezalink.transition = 'subscription'` the guard trigger asks for.

-- 1. the tables ----------------------------------------------------------------------------------------------------------------
CREATE TYPE public."SubscriptionStatus" AS ENUM ('active', 'past_due', 'lapsed', 'cancelled');

-- `current_period_end` is the paid-through date: a renewal moves it, and it is what a backed listing's `expires_at` follows.
-- `current_period_start` is where the last paid stretch began (informational: a renewal paid early starts "in the future").
-- `credits_window_end` is the end of the last month credits were minted for; the cron mints the next window when it has passed.
-- `pending_plan_id` / `pending_plan_at` are a downgrade waiting for the period end it was asked at.
-- `grace_until` is set while `past_due` (period end + 7 days) and kept on a lapsed row as the record of when grace ended; `ended_at` and
-- `end_reason` are set when it ends. No CHECK ties either to `status`: the status guard's own probe (`assertTransitionGuarded`) writes the
-- bare status under the door flag, and the doors are the only writers that set them together.
-- `renewal_notified_*_for` hold the `current_period_end` the T-7 / T-1 pass already handled, so a renewal (a new end) is handled again.
CREATE TABLE public.subscriptions (
  id                       uuid                   PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  uuid                   NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  plan_id                  uuid                   NOT NULL REFERENCES public.plans (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  pending_plan_id          uuid                   REFERENCES public.plans (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  pending_plan_at          timestamptz,
  billing_period           "BillingPeriod"        NOT NULL,
  status                   "SubscriptionStatus"   NOT NULL DEFAULT 'active',
  current_period_start     timestamptz            NOT NULL,
  current_period_end       timestamptz            NOT NULL,
  credits_window_end       timestamptz            NOT NULL,
  grace_until              timestamptz,
  cancel_at_period_end     boolean                NOT NULL DEFAULT false,
  order_item_id            uuid                   REFERENCES public.order_items (id) ON UPDATE CASCADE ON DELETE SET NULL,
  renewal_notified_7d_for  timestamptz,
  renewal_notified_1d_for  timestamptz,
  ended_at                 timestamptz,
  end_reason               text,
  created_at               timestamptz            NOT NULL DEFAULT clock_timestamp(),
  updated_at               timestamptz            NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ck_subscriptions_period CHECK (current_period_end > current_period_start),
  CONSTRAINT ck_subscriptions_pending CHECK ((pending_plan_id IS NULL) = (pending_plan_at IS NULL))
);
COMMENT ON TABLE public.subscriptions IS 'A user''s plan (spec monetization §5). One live (active or past_due) row per user. Written only by the doors of the S4.6 migration; status moves under the guard entity `subscription`. A badge is derived from an ACTIVE row, never stored.';
-- the spec's "one active subscription per user": past_due is still the same subscription (the user is paying it late)
CREATE UNIQUE INDEX subscriptions_one_live_per_user ON public.subscriptions (user_id) WHERE status IN ('active', 'past_due');
CREATE INDEX subscriptions_status_current_period_end_idx ON public.subscriptions (status, current_period_end);
CREATE INDEX subscriptions_user_id_created_at_idx ON public.subscriptions (user_id, created_at DESC);

-- every application of a paid order line to a subscription: the history "My plan" shows and the key that makes a repeat a no-op
CREATE TABLE public.subscription_payments (
  id               uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id  uuid         NOT NULL REFERENCES public.subscriptions (id) ON UPDATE CASCADE ON DELETE CASCADE,
  order_item_id    uuid         NOT NULL REFERENCES public.order_items (id) ON UPDATE CASCADE ON DELETE CASCADE,
  action           text         NOT NULL,
  period_from      timestamptz  NOT NULL,
  period_to        timestamptz  NOT NULL,
  created_at       timestamptz  NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT subscription_payments_order_item_id_key UNIQUE (order_item_id),
  CONSTRAINT ck_subscription_payments_action CHECK (action IN ('start', 'renew', 'upgrade'))
);
COMMENT ON TABLE public.subscription_payments IS 'Which order line started, extended or upgraded which subscription, and for what stretch. UNIQUE per order line: confirming twice applies once.';
CREATE INDEX subscription_payments_subscription_id_created_at_idx ON public.subscription_payments (subscription_id, created_at DESC);

-- the renewal order of a subscription is found by what its line says (written by server code, `meta` is immutable once written)
CREATE INDEX order_items_subscription_idx ON public.order_items ((meta ->> 'subscription_id')) WHERE meta ? 'subscription_id';

-- the entitlements FK S4.3 left for this phase
ALTER TABLE public.entitlements
  ADD CONSTRAINT entitlements_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions (id) ON UPDATE CASCADE ON DELETE RESTRICT;
CREATE INDEX entitlements_subscription_idx ON public.entitlements (subscription_id) WHERE subscription_id IS NOT NULL;

-- the guard: active -> past_due | cancelled; past_due -> active (paid late) | lapsed | cancelled; lapsed and cancelled are terminal
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('subscription', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('subscription', 'active',   'past_due'),
  ('subscription', 'active',   'cancelled'),
  ('subscription', 'past_due', 'active'),
  ('subscription', 'past_due', 'lapsed'),
  ('subscription', 'past_due', 'cancelled');
CREATE TRIGGER trg_subscriptions_transition_guard
  BEFORE UPDATE OF status ON public.subscriptions
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('subscription', 'status');

ALTER TABLE public.subscriptions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.subscriptions, public.subscription_payments TO service_role;
-- a user reads their own plan and its history; Admin and Finance read all (the user detail page). Nobody writes but the doors.
GRANT SELECT ON public.subscriptions, public.subscription_payments TO authenticated;
CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public._actor_role_in(ARRAY['admin', 'finance']));
CREATE POLICY subscription_payments_select ON public.subscription_payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.id = subscription_id AND s.user_id = auth.uid())
         OR public._actor_role_in(ARRAY['admin', 'finance']));

-- 2. small helpers --------------------------------------------------------------------------------------------------------------
-- A calendar month or year, in UTC, so a period does not move with a session's time zone.
CREATE OR REPLACE FUNCTION public._sub_add_period(p_from timestamptz, p_period "BillingPeriod")
 RETURNS timestamptz
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT ((p_from AT TIME ZONE 'UTC') + CASE p_period WHEN 'monthly' THEN interval '1 month' ELSE interval '1 year' END) AT TIME ZONE 'UTC'
$function$;

-- Spec §5: "grace_days (default 7)". A constant for now: it is not a `system_configuration` column yet, and the lapse notice says 7.
CREATE OR REPLACE FUNCTION public._sub_grace_days()
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$ SELECT 7 $function$;

CREATE OR REPLACE FUNCTION public._sub_notice(p_user uuid, p_key text, p_entity uuid, p_vars jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object('key', p_key, 'recipient_id', p_user, 'entity_id', p_entity, 'vars', p_vars))
$function$;

-- The live listings a subscription backs (its consumed slots).
CREATE OR REPLACE FUNCTION public._sub_backed_listings(p_sub uuid)
 RETURNS TABLE(listing_id uuid, entitlement_id uuid, status text, category "ListingCategory", purpose "ListingPurpose", ranked_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT l.id, e.id, l.status::text, l.category, l.purpose, l.ranked_at
    FROM public.entitlements e
    JOIN public.listings l ON l.id = e.consumed_by_listing_id
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'consumed'
     AND l.deleted_at IS NULL AND l.status IN ('pending_review', 'active', 'paused', 'under_offer')
$function$;

-- Withdraws every unspent entitlement of a subscription of the given kinds (a slot, or any boost credit): `expired`, with a ledger row.
CREATE OR REPLACE FUNCTION public._sub_expire_available(p_sub uuid, p_slots_only boolean, p_note text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'entitlement', true);
  WITH moved AS (
    UPDATE public.entitlements e SET status = 'expired'
     WHERE e.subscription_id = p_sub AND e.status = 'available' AND (NOT p_slots_only OR e.kind = 'listing_slot')
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note) SELECT m.id, 'expired', p_note FROM moved m RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$function$;

-- Every open order a subscription's line points at that the buyer can still cancel: cancelled (a plan change makes it wrong).
CREATE OR REPLACE FUNCTION public._sub_cancel_open_orders(p_sub uuid, p_action text, p_note text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'order', true);
  WITH moved AS (
    UPDATE public.orders o SET status = 'cancelled', cancelled_at = now()
     WHERE o.status = 'awaiting_payment'
       AND EXISTS (SELECT 1 FROM public.order_items oi
                    WHERE oi.order_id = o.id AND oi.meta ->> 'subscription_id' = p_sub::text AND oi.meta ->> 'action' = p_action)
    RETURNING o.id, o.user_id
  ), logged AS (
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    SELECT 'order_cancelled', 'order', m.id, m.user_id, jsonb_build_object('status', 'awaiting_payment'),
           jsonb_build_object('status', 'cancelled'), p_note FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$function$;

-- The renewal order a subscription already has open (the buyer can still pay or fix it), or NULL.
CREATE OR REPLACE FUNCTION public._sub_open_renewal_order(p_sub uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT o.id FROM public.orders o
   WHERE o.status IN ('awaiting_payment', 'payment_submitted', 'rejected')
     AND EXISTS (SELECT 1 FROM public.order_items oi
                  WHERE oi.order_id = o.id AND oi.meta ->> 'subscription_id' = p_sub::text AND oi.meta ->> 'action' = 'renew')
   ORDER BY o.created_at DESC LIMIT 1
$function$;

-- 3. slots ---------------------------------------------------------------------------------------------------------------------
-- Keeps (available slots + live backed listings) = quota while the subscription is active; otherwise nothing is on offer. Every slot
-- is valid until `current_period_end`, and the consumed ones follow it too, so a period that is extended extends them.
CREATE OR REPLACE FUNCTION public._sub_sync_slots(p_sub uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s       public.subscriptions%ROWTYPE;
  v_quota integer;
  v_live  integer;
  v_avail integer;
  v_want  integer;
  v_days  integer;
  v_ids   uuid[];
BEGIN
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF s.status <> 'active' THEN
    PERFORM public._sub_expire_available(p_sub, true, 'subscription is not active');
    RETURN 0;
  END IF;

  SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = s.plan_id;
  SELECT count(*)::integer INTO v_live FROM public._sub_backed_listings(p_sub);
  SELECT count(*)::integer INTO v_avail FROM public.entitlements e
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'available';
  v_want := greatest(v_quota - v_live, 0);
  v_days := greatest(1, ceil(extract(epoch FROM (s.current_period_end - now())) / 86400)::integer);

  UPDATE public.entitlements e SET valid_until = s.current_period_end, duration_days = v_days
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'available'
     AND (e.valid_until IS DISTINCT FROM s.current_period_end OR e.duration_days IS DISTINCT FROM v_days);

  IF v_avail < v_want THEN
    WITH ins AS (
      INSERT INTO public.entitlements (user_id, kind, duration_days, source, subscription_id, valid_until)
      SELECT s.user_id, 'listing_slot', v_days, 'subscription', p_sub, s.current_period_end FROM generate_series(1, v_want - v_avail)
      RETURNING id
    )
    SELECT array_agg(id) INTO v_ids FROM ins;
    PERFORM public._ent_log(i, 'granted', NULL, NULL, 'subscription slot') FROM unnest(v_ids) AS i;
  ELSIF v_avail > v_want THEN
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    WITH moved AS (
      UPDATE public.entitlements e SET status = 'expired'
       WHERE e.id IN (SELECT x.id FROM public.entitlements x
                       WHERE x.subscription_id = p_sub AND x.kind = 'listing_slot' AND x.status = 'available'
                       ORDER BY x.created_at DESC, x.id LIMIT v_avail - v_want)
      RETURNING e.id
    )
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note) SELECT m.id, 'expired', 'above the plan quota' FROM moved m;
    PERFORM set_config('gezalink.transition', '', true);
  END IF;
  RETURN v_want;
END
$function$;

-- A backed listing's end follows the paid-through date: the slot it consumed and the listing itself. `pending_review` has no date yet.
CREATE OR REPLACE FUNCTION public._sub_set_expiry(p_sub uuid, p_to timestamptz)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  UPDATE public.listings l SET expires_at = p_to, updated_at = now()
   WHERE l.id IN (SELECT b.listing_id FROM public._sub_backed_listings(p_sub) b WHERE b.status IN ('active', 'paused', 'under_offer'))
     AND l.expires_at IS DISTINCT FROM p_to;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.entitlements e SET valid_until = p_to
   WHERE e.subscription_id = p_sub AND e.kind = 'listing_slot' AND e.status = 'consumed' AND e.valid_until IS DISTINCT FROM p_to;
  RETURN n;
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_listings_sync_sub_slots()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sub uuid;
BEGIN
  SELECT e.subscription_id INTO v_sub FROM public.entitlements e
   WHERE e.consumed_by_listing_id = NEW.id AND e.kind = 'listing_slot' AND e.status = 'consumed' AND e.subscription_id IS NOT NULL
   LIMIT 1;
  IF v_sub IS NOT NULL THEN
    PERFORM public._sub_sync_slots(v_sub);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER trg_listings_sync_sub_slots AFTER UPDATE OF status ON public.listings
  FOR EACH ROW WHEN (OLD.status IN ('pending_review', 'active', 'paused', 'under_offer')
                     AND NEW.status NOT IN ('pending_review', 'active', 'paused', 'under_offer'))
  EXECUTE FUNCTION public.fn_listings_sync_sub_slots();

-- What a lapse (or a downgrade, or a refund) does to the listings a subscription backs. The oldest-ranked `p_keep` stay on the
-- subscription. The rest lose it: a single slot the user still holds takes over where there is one, and otherwise an `active`
-- listing is paused (newest-ranked first, because they go last in the ordering below) and every one is dated now, so the expiry cron
-- moves it to `expired` and the lister renews it (a slot, or a posting fee). A listing still in review keeps its slot: it cannot be
-- paused, and its date is the slot's. Returns how many listings were paused.
CREATE OR REPLACE FUNCTION public._sub_trim_listings(p_sub uuid, p_keep integer, p_note text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s       public.subscriptions%ROWTYPE;
  r       record;
  v_n     integer := 0;
  v_paused integer := 0;
  v_taken record;
BEGIN
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub;
  IF NOT FOUND THEN RETURN 0; END IF;
  PERFORM public._sub_expire_available(p_sub, true, p_note);

  FOR r IN
    SELECT b.* FROM public._sub_backed_listings(p_sub) b ORDER BY b.ranked_at ASC NULLS LAST, b.listing_id
  LOOP
    v_n := v_n + 1;
    IF v_n <= p_keep OR r.status = 'pending_review' THEN CONTINUE; END IF;

    -- the slot the listing held has done its work; the unique index allows one consumed slot per listing
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'expired' WHERE id = r.entitlement_id;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(r.entitlement_id, 'expired', NULL, r.listing_id, p_note);

    SELECT t.* INTO v_taken FROM public._take_entitlement(s.user_id, 'listing_slot', r.category, r.purpose, r.listing_id, NULL) t;
    IF v_taken.entitlement_id IS NOT NULL THEN
      UPDATE public.listings SET expires_at = now() + make_interval(days => v_taken.duration_days), updated_at = now()
       WHERE id = r.listing_id;
    ELSE
      IF r.status = 'active' THEN
        PERFORM set_config('gezalink.transition', 'listing', true);
        UPDATE public.listings SET status = 'paused', updated_at = now() WHERE id = r.listing_id;
        PERFORM set_config('gezalink.transition', '', true);
        INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
        VALUES ('listing_paused_by_plan', 'listing', r.listing_id, NULL, jsonb_build_object('status', 'active'),
                jsonb_build_object('status', 'paused'), p_note);
        v_paused := v_paused + 1;
      END IF;
      UPDATE public.listings SET expires_at = now(), updated_at = now() WHERE id = r.listing_id;
    END IF;
  END LOOP;
  RETURN v_paused;
END
$function$;

-- 4. credits -------------------------------------------------------------------------------------------------------------------
-- Mints the plan's monthly boost credits for every window that has begun and not been minted yet. A window is a month, cut at the
-- period end; its credits are valid until the window ends. A window that already ended (a cron that was down) is skipped, not minted.
CREATE OR REPLACE FUNCTION public._sub_mint_credits(p_sub uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s       public.subscriptions%ROWTYPE;
  v_cred  jsonb;
  v_end   timestamptz;
  v_made  integer := 0;
  v_ids   uuid[];
  v_n     integer;
  v_kind  text;
  v_dur   integer;
BEGIN
  LOOP
    SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
    EXIT WHEN NOT FOUND OR s.status <> 'active' OR s.credits_window_end >= s.current_period_end OR s.credits_window_end > now();
    v_end := least(public._sub_add_period(s.credits_window_end, 'monthly'), s.current_period_end);
    IF v_end > now() THEN
      SELECT pl.monthly_boost_credits INTO v_cred FROM public.plans pl WHERE pl.id = s.plan_id;
      FOREACH v_kind IN ARRAY ARRAY['premium', 'featured', 'refresh'] LOOP
        v_n := coalesce((v_cred ->> v_kind)::integer, 0);
        CONTINUE WHEN v_n < 1;
        v_dur := CASE WHEN v_kind = 'refresh' THEN NULL ELSE 7 END;
        WITH ins AS (
          INSERT INTO public.entitlements (user_id, kind, duration_days, source, subscription_id, valid_until)
          SELECT s.user_id, CASE v_kind WHEN 'premium' THEN 'boost_premium' WHEN 'featured' THEN 'boost_featured' ELSE 'refresh' END::"EntitlementKind",
                 v_dur, 'subscription', p_sub, v_end
            FROM generate_series(1, v_n)
          RETURNING id
        )
        SELECT array_agg(id) INTO v_ids FROM ins;
        PERFORM public._ent_log(i, 'granted', NULL, NULL, 'monthly credit') FROM unnest(v_ids) AS i;
        v_made := v_made + v_n;
      END LOOP;
    END IF;
    UPDATE public.subscriptions SET credits_window_end = v_end, updated_at = clock_timestamp() WHERE id = p_sub;
  END LOOP;
  RETURN v_made;
END
$function$;

-- 5. ending one ----------------------------------------------------------------------------------------------------------------
-- active | past_due -> lapsed | cancelled. Everything unspent goes (slots and credits), the buyer's open renewal order is cancelled,
-- and with `p_trim` the listings it backed are dealt with (see `_sub_trim_listings`). Returns how many listings were paused.
CREATE OR REPLACE FUNCTION public._sub_end(p_sub uuid, p_to "SubscriptionStatus", p_reason text, p_trim boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from   public."SubscriptionStatus";
  v_paused integer := 0;
BEGIN
  SELECT status INTO v_from FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND OR v_from NOT IN ('active', 'past_due') THEN RETURN 0; END IF;
  PERFORM set_config('gezalink.transition', 'subscription', true);
  UPDATE public.subscriptions SET status = p_to, ended_at = now(), end_reason = p_reason, pending_plan_id = NULL, pending_plan_at = NULL,
         updated_at = clock_timestamp()
   WHERE id = p_sub;
  PERFORM set_config('gezalink.transition', '', true);

  PERFORM public._sub_expire_available(p_sub, false, 'subscription ' || p_reason);
  PERFORM public._sub_cancel_open_orders(p_sub, 'renew', 'subscription ' || p_reason);
  IF p_trim THEN
    v_paused := public._sub_trim_listings(p_sub, 0, 'subscription ' || p_reason);
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('subscription_' || p_to::text, 'subscription', p_sub, NULL, jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reason', p_reason, 'paused', v_paused), p_reason);
  RETURN v_paused;
END
$function$;

-- 6. what a confirmed order does ----------------------------------------------------------------------------------------------------
-- The credit of an upgrade (spec §5: "the remaining value of the old plan is credited as listing-slot and boost credits pro rata, simple,
-- no cash"). Listing slots: the unexpired share of the old period, rounded down, of the old plan's quota, as `credit` slots valid until
-- the new period ends. Boosts: every credit the old month left unspent is carried over as a `credit` of the same kind, valid for the new
-- month (their value is the part of the period that is left, and a count of unspent ones is exact where a fraction of the plan's
-- allowance would pay out boosts that were already used).
CREATE OR REPLACE FUNCTION public._sub_prorata_credits(p_old_sub uuid, p_user uuid, p_fraction numeric, p_until timestamptz)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_quota integer;
  v_n     integer;
  v_made  integer := 0;
  v_ids   uuid[];
BEGIN
  SELECT coalesce(pl.listing_quota, 0) INTO v_quota
    FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id WHERE s.id = p_old_sub;
  v_n := floor(v_quota * p_fraction)::integer;
  IF v_n > 0 THEN
    WITH ins AS (
      INSERT INTO public.entitlements (user_id, kind, duration_days, source, valid_until)
      SELECT p_user, 'listing_slot', 30, 'credit', p_until FROM generate_series(1, v_n) RETURNING id
    )
    SELECT array_agg(id) INTO v_ids FROM ins;
    PERFORM public._ent_log(i, 'granted', NULL, NULL, 'upgrade credit') FROM unnest(v_ids) AS i;
    v_made := v_n;
  END IF;

  WITH moved AS (
    UPDATE public.entitlements e SET source = 'credit', subscription_id = NULL, valid_until = p_until
     WHERE e.subscription_id = p_old_sub AND e.status = 'available' AND e.kind IN ('boost_premium', 'boost_featured', 'refresh')
       AND (e.valid_until IS NULL OR e.valid_until > now())
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note) SELECT m.id, 'granted', 'carried over at upgrade' FROM moved m RETURNING 1
  )
  SELECT v_made + count(*)::integer INTO v_made FROM moved;
  RETURN v_made;
END
$function$;

-- Confirmation of an order that holds a subscription line: start, renew or upgrade. Every fact is read from the database (the line's
-- product names the plan and the period; `meta` only says which kind of line it is), so a forged `meta` can only fail.
-- A renewal or an upgrade that no longer has a live subscription to apply to (it lapsed while the order waited) is a start: the
-- buyer paid for the plan and gets it.
CREATE OR REPLACE FUNCTION public._apply_order_subscriptions(p_order uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item   record;
  v_action text;
  s        public.subscriptions%ROWTYPE;
  v_old    public.subscriptions%ROWTYPE;
  v_new    uuid;
  v_end    timestamptz;
  v_from   timestamptz;
  v_frac   numeric;
  v_len    interval;
  v_acct   text;
  v_allowed boolean;
  v_quota_old integer;
  v_quota_new integer;
  n        integer := 0;
BEGIN
  FOR v_item IN
    SELECT oi.id, oi.meta, cp.plan_id, cp.billing_period, o.user_id
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      JOIN public.catalog_prices pr ON pr.id = oi.price_id
      JOIN public.catalog_products cp ON cp.id = pr.product_id
     WHERE oi.order_id = p_order AND cp.kind = 'subscription'
     ORDER BY oi.created_at, oi.id
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.subscription_payments sp WHERE sp.order_item_id = v_item.id);
    v_action := coalesce(v_item.meta ->> 'action', 'start');

    IF v_action IN ('renew', 'upgrade') THEN
      SELECT * INTO s FROM public.subscriptions x
       WHERE x.id = nullif(v_item.meta ->> 'subscription_id', '')::uuid AND x.user_id = v_item.user_id FOR UPDATE;
      IF NOT FOUND OR s.status NOT IN ('active', 'past_due') THEN
        v_action := 'start';
      ELSIF v_action = 'renew' THEN
        IF s.plan_id <> v_item.plan_id AND s.pending_plan_id IS DISTINCT FROM v_item.plan_id THEN
          RAISE EXCEPTION 'subscription_plan_mismatch';
        END IF;
        v_from := s.current_period_end;
        v_end := public._sub_add_period(v_from, s.billing_period);
        IF v_end <= now() THEN
          v_from := now();
          v_end := public._sub_add_period(v_from, s.billing_period);
        END IF;
        IF s.status = 'past_due' THEN
          PERFORM set_config('gezalink.transition', 'subscription', true);
          UPDATE public.subscriptions SET status = 'active', grace_until = NULL WHERE id = s.id;
          PERFORM set_config('gezalink.transition', '', true);
        END IF;
        UPDATE public.subscriptions SET current_period_start = v_from, current_period_end = v_end, cancel_at_period_end = false,
               updated_at = clock_timestamp()
         WHERE id = s.id;
        PERFORM public._sub_set_expiry(s.id, v_end);
        PERFORM public._sub_sync_slots(s.id);
        PERFORM public._sub_mint_credits(s.id);
        INSERT INTO public.subscription_payments (subscription_id, order_item_id, action, period_from, period_to)
        VALUES (s.id, v_item.id, 'renew', v_from, v_end);
        INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
        VALUES ('subscription_renewed', 'subscription', s.id, p_actor, jsonb_build_object('period_end', v_end, 'was_past_due', s.status = 'past_due'));
        n := n + 1;
        CONTINUE;
      ELSE
        -- upgrade: the plan must be a bigger one, and only an active subscription can move
        SELECT coalesce(pl.listing_quota, 0) INTO v_quota_old FROM public.plans pl WHERE pl.id = s.plan_id;
        SELECT coalesce(pl.listing_quota, 0) INTO v_quota_new FROM public.plans pl WHERE pl.id = v_item.plan_id;
        IF s.status <> 'active' OR v_quota_new <= v_quota_old THEN
          RAISE EXCEPTION 'subscription_not_upgradable';
        END IF;
        v_old := s;
        v_len := public._sub_add_period(v_old.current_period_end, v_old.billing_period) - v_old.current_period_end;
        v_frac := greatest(0, least(1, extract(epoch FROM (v_old.current_period_end - now())) / nullif(extract(epoch FROM v_len), 0)));
        v_end := public._sub_add_period(now(), v_item.billing_period);

        PERFORM set_config('gezalink.transition', 'subscription', true);
        UPDATE public.subscriptions SET status = 'cancelled', ended_at = now(), end_reason = 'upgraded', pending_plan_id = NULL,
               pending_plan_at = NULL, updated_at = clock_timestamp()
         WHERE id = v_old.id;
        PERFORM set_config('gezalink.transition', '', true);
        PERFORM public._sub_expire_available(v_old.id, true, 'subscription upgraded');
        PERFORM public._sub_cancel_open_orders(v_old.id, 'renew', 'subscription upgraded');

        INSERT INTO public.subscriptions (user_id, plan_id, billing_period, current_period_start, current_period_end, credits_window_end, order_item_id)
        VALUES (v_old.user_id, v_item.plan_id, v_item.billing_period, now(), v_end, now(), v_item.id)
        RETURNING id INTO v_new;
        -- the listings the old plan backed stay live on the new one, to the new end
        UPDATE public.entitlements SET subscription_id = v_new WHERE subscription_id = v_old.id AND kind = 'listing_slot' AND status = 'consumed';
        PERFORM public._sub_set_expiry(v_new, v_end);
        PERFORM public._sub_sync_slots(v_new);
        PERFORM public._sub_mint_credits(v_new);
        PERFORM public._sub_prorata_credits(v_old.id, v_old.user_id, v_frac, v_end);
        INSERT INTO public.subscription_payments (subscription_id, order_item_id, action, period_from, period_to)
        VALUES (v_new, v_item.id, 'upgrade', now(), v_end);
        INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
        VALUES ('subscription_upgraded', 'subscription', v_new, p_actor,
                jsonb_build_object('from_plan', v_old.plan_id, 'to_plan', v_item.plan_id, 'old_subscription', v_old.id, 'credited_fraction', round(v_frac, 4)));
        n := n + 1;
        CONTINUE;
      END IF;
    END IF;

    -- a start
    IF EXISTS (SELECT 1 FROM public.subscriptions x WHERE x.user_id = v_item.user_id AND x.status IN ('active', 'past_due')) THEN
      RAISE EXCEPTION 'subscription_already_active';
    END IF;
    SELECT p.account_type::text INTO v_acct FROM public.profiles p WHERE p.id = v_item.user_id;
    SELECT (v_acct IS NOT NULL AND v_acct = ANY (pl.allowed_account_types::text[])) INTO v_allowed FROM public.plans pl WHERE pl.id = v_item.plan_id;
    IF NOT coalesce(v_allowed, false) THEN
      RAISE EXCEPTION 'plan_not_allowed_for_account';
    END IF;
    v_end := public._sub_add_period(now(), v_item.billing_period);
    INSERT INTO public.subscriptions (user_id, plan_id, billing_period, current_period_start, current_period_end, credits_window_end, order_item_id)
    VALUES (v_item.user_id, v_item.plan_id, v_item.billing_period, now(), v_end, now(), v_item.id)
    RETURNING id INTO v_new;
    PERFORM public._sub_sync_slots(v_new);
    PERFORM public._sub_mint_credits(v_new);
    INSERT INTO public.subscription_payments (subscription_id, order_item_id, action, period_from, period_to)
    VALUES (v_new, v_item.id, 'start', now(), v_end);
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    VALUES ('subscription_started', 'subscription', v_new, p_actor, jsonb_build_object('plan', v_item.plan_id, 'period_end', v_end));
    n := n + 1;
  END LOOP;
  RETURN n;
END
$function$;

-- `_move_order` calls `_attach_order_listings` on a confirmation: it now also applies the subscription lines.
ALTER FUNCTION public._attach_order_listings(uuid, uuid) RENAME TO _attach_order_stock_lines;
CREATE OR REPLACE FUNCTION public._attach_order_listings(p_order uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public._attach_order_stock_lines(p_order, p_actor) + public._apply_order_subscriptions(p_order, p_actor)
$function$;

-- A refund ends the subscription the order started, extended or upgraded (stock minted by it goes with it).
ALTER FUNCTION public._revoke_order_entitlements(uuid, uuid) RENAME TO _revoke_order_stock;
CREATE OR REPLACE FUNCTION public._revoke_order_entitlements(p_order uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
  r record;
BEGIN
  n := public._revoke_order_stock(p_order, p_actor);
  FOR r IN
    SELECT DISTINCT sp.subscription_id FROM public.subscription_payments sp
      JOIN public.order_items oi ON oi.id = sp.order_item_id WHERE oi.order_id = p_order
  LOOP
    PERFORM public._sub_end(r.subscription_id, 'cancelled', 'refunded', true);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$function$;

-- 7. the lister's doors ------------------------------------------------------------------------------------------------------------
-- The product a subscribe (`start`) or an upgrade would buy, or why not. The caller is the buyer.
CREATE OR REPLACE FUNCTION public._peek_subscription_product(p_plan uuid, p_period "BillingPeriod", p_action text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_plan  public.plans%ROWTYPE;
  v_acct  text;
  s       public.subscriptions%ROWTYPE;
  v_quota integer;
  v_prod  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  IF p_action NOT IN ('start', 'upgrade') THEN RAISE EXCEPTION 'invalid_input'; END IF;
  SELECT * INTO v_plan FROM public.plans WHERE id = p_plan;
  IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found' USING ERRCODE = 'P0002'; END IF;
  IF NOT v_plan.is_active THEN RAISE EXCEPTION 'plan_not_available'; END IF;
  SELECT p.account_type::text INTO v_acct FROM public.profiles p WHERE p.id = v_uid;
  IF v_acct IS NULL OR NOT (v_acct = ANY (v_plan.allowed_account_types::text[])) THEN RAISE EXCEPTION 'plan_not_allowed_for_account'; END IF;

  SELECT * INTO s FROM public.subscriptions x WHERE x.user_id = v_uid AND x.status IN ('active', 'past_due');
  IF p_action = 'start' THEN
    IF FOUND THEN RAISE EXCEPTION 'subscription_already_active'; END IF;
  ELSE
    SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = s.plan_id;
    IF NOT FOUND OR s.status <> 'active' OR coalesce(v_plan.listing_quota, 0) <= v_quota OR p_period IS DISTINCT FROM s.billing_period THEN
      RAISE EXCEPTION 'subscription_not_upgradable';
    END IF;
  END IF;

  SELECT cp.id INTO v_prod FROM public.catalog_products cp
   WHERE cp.kind = 'subscription' AND cp.plan_id = p_plan AND cp.billing_period = p_period AND cp.is_active;
  IF v_prod IS NULL THEN RAISE EXCEPTION 'product_not_available'; END IF;
  RETURN v_prod;
END
$function$;

-- cancel at the end of the paid period, or take the cancellation back
CREATE OR REPLACE FUNCTION public._cancel_my_subscription(p_sub uuid, p_cancel boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  s     public.subscriptions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.user_id <> v_uid THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF s.status NOT IN ('active', 'past_due') THEN RAISE EXCEPTION 'subscription_not_active'; END IF;
  IF s.cancel_at_period_end = p_cancel THEN RETURN false; END IF;

  UPDATE public.subscriptions SET cancel_at_period_end = p_cancel, updated_at = clock_timestamp() WHERE id = p_sub;
  IF p_cancel THEN
    PERFORM public._sub_cancel_open_orders(p_sub, 'renew', 'subscription set to cancel');
  ELSE
    -- the renewal reminders start again for this end
    UPDATE public.subscriptions SET renewal_notified_7d_for = NULL, renewal_notified_1d_for = NULL WHERE id = p_sub;
  END IF;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES (CASE WHEN p_cancel THEN 'subscription_cancel_scheduled' ELSE 'subscription_cancel_withdrawn' END, 'subscription', p_sub, v_uid,
          jsonb_build_object('period_end', s.current_period_end));
  RETURN true;
END
$function$;

-- a downgrade takes effect at the end of the paid period; NULL takes a waiting one back
CREATE OR REPLACE FUNCTION public._downgrade_my_subscription(p_sub uuid, p_plan uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  s       public.subscriptions%ROWTYPE;
  v_plan  public.plans%ROWTYPE;
  v_acct  text;
  v_quota integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = 'P0002'; END IF;
  IF s.user_id <> v_uid THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF s.status <> 'active' THEN RAISE EXCEPTION 'subscription_not_active'; END IF;

  IF p_plan IS NOT NULL THEN
    SELECT * INTO v_plan FROM public.plans WHERE id = p_plan;
    IF NOT FOUND THEN RAISE EXCEPTION 'plan_not_found' USING ERRCODE = 'P0002'; END IF;
    IF NOT v_plan.is_active THEN RAISE EXCEPTION 'plan_not_available'; END IF;
    SELECT p.account_type::text INTO v_acct FROM public.profiles p WHERE p.id = v_uid;
    IF v_acct IS NULL OR NOT (v_acct = ANY (v_plan.allowed_account_types::text[])) THEN RAISE EXCEPTION 'plan_not_allowed_for_account'; END IF;
    SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = s.plan_id;
    IF coalesce(v_plan.listing_quota, 0) >= v_quota THEN RAISE EXCEPTION 'subscription_not_downgradable'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_products cp WHERE cp.kind = 'subscription' AND cp.plan_id = p_plan
                      AND cp.billing_period = s.billing_period AND cp.is_active) THEN
      RAISE EXCEPTION 'product_not_available';
    END IF;
  END IF;

  UPDATE public.subscriptions SET pending_plan_id = p_plan, pending_plan_at = CASE WHEN p_plan IS NULL THEN NULL ELSE s.current_period_end END,
         renewal_notified_7d_for = NULL, renewal_notified_1d_for = NULL, updated_at = clock_timestamp()
   WHERE id = p_sub;
  -- the renewal order that waits was priced for the old plan: it is cancelled and the next pass opens one at the right price
  PERFORM public._sub_cancel_open_orders(p_sub, 'renew', 'subscription plan change');
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES (CASE WHEN p_plan IS NULL THEN 'subscription_downgrade_withdrawn' ELSE 'subscription_downgrade_scheduled' END, 'subscription', p_sub, v_uid,
          jsonb_build_object('plan', p_plan, 'at', s.current_period_end));
  RETURN true;
END
$function$;

-- the seam `modules/listings` reads (auto-publish eligibility): an ACTIVE subscription, never a past_due one
CREATE OR REPLACE FUNCTION public._has_active_subscription(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id = p_profile AND s.status = 'active')
$function$;

-- 8. the cron ------------------------------------------------------------------------------------------------------------------------
-- One pass, in this order, so a subscription that is both past its period end and past its grace goes straight to lapsed:
--   period end      active, period over: cancel_at_period_end -> cancelled; else -> past_due, grace_until = end + 7 days, the
--                   backed listings stay live to the grace end, nothing new can take a slot, the badge is hidden (it reads `active`)
--   grace end       past_due, grace over -> lapsed: listings beyond what single slots cover are paused
--   plan change     a downgrade whose period end has come: the new plan, the listings beyond its quota trimmed like a lapse
--   credits         the next month's boost credits where a window has begun
-- Renewal orders and the T-7 / T-1 notices are made by `_subscription_renewals_due` and the TypeScript that reads it.
CREATE OR REPLACE FUNCTION public._subscription_tick()
 RETURNS TABLE(past_due integer, lapsed integer, cancelled integer, plan_changes integer, credit_windows integer, listings_paused integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r        record;
  v_pd     integer := 0;
  v_lp     integer := 0;
  v_ca     integer := 0;
  v_pc     integer := 0;
  v_cw     integer := 0;
  v_paused integer := 0;
  v_p      integer;
  v_grace  timestamptz;
  v_quota  integer;
BEGIN
  FOR r IN SELECT s.id, s.user_id, s.cancel_at_period_end, s.current_period_end FROM public.subscriptions s
            WHERE s.status = 'active' AND s.current_period_end <= now() ORDER BY s.current_period_end, s.id FOR UPDATE
  LOOP
    IF r.cancel_at_period_end THEN
      PERFORM public._sub_end(r.id, 'cancelled', 'cancelled', false);
      PERFORM public._sub_notice(r.user_id, 'subscription.cancelled', r.id, '{}'::jsonb);
      v_ca := v_ca + 1;
    ELSE
      v_grace := r.current_period_end + make_interval(days => public._sub_grace_days());
      PERFORM set_config('gezalink.transition', 'subscription', true);
      UPDATE public.subscriptions SET status = 'past_due', grace_until = v_grace, updated_at = clock_timestamp() WHERE id = r.id;
      PERFORM set_config('gezalink.transition', '', true);
      PERFORM public._sub_set_expiry(r.id, v_grace);
      PERFORM public._sub_sync_slots(r.id);
      INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
      VALUES ('subscription_past_due', 'subscription', r.id, NULL, jsonb_build_object('status', 'active'),
              jsonb_build_object('status', 'past_due', 'grace_until', v_grace));
      PERFORM public._sub_notice(r.user_id, 'subscription.past_due', r.id, jsonb_build_object('grace_days', public._sub_grace_days()));
      v_pd := v_pd + 1;
    END IF;
  END LOOP;

  FOR r IN SELECT s.id, s.user_id FROM public.subscriptions s
            WHERE s.status = 'past_due' AND s.grace_until <= now() ORDER BY s.grace_until, s.id FOR UPDATE
  LOOP
    v_p := public._sub_end(r.id, 'lapsed', 'lapsed', true);
    PERFORM public._sub_notice(r.user_id, 'subscription.lapsed', r.id, jsonb_build_object('paused', v_p));
    v_lp := v_lp + 1;
    v_paused := v_paused + v_p;
  END LOOP;

  FOR r IN SELECT s.id, s.user_id, s.pending_plan_id FROM public.subscriptions s
            WHERE s.status = 'active' AND s.pending_plan_id IS NOT NULL AND s.pending_plan_at <= now() ORDER BY s.pending_plan_at, s.id FOR UPDATE
  LOOP
    UPDATE public.subscriptions SET plan_id = r.pending_plan_id, pending_plan_id = NULL, pending_plan_at = NULL, updated_at = clock_timestamp()
     WHERE id = r.id;
    SELECT coalesce(pl.listing_quota, 0) INTO v_quota FROM public.plans pl WHERE pl.id = r.pending_plan_id;
    v_p := public._sub_trim_listings(r.id, v_quota, 'subscription downgraded');
    PERFORM public._sub_sync_slots(r.id);
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    VALUES ('subscription_downgraded', 'subscription', r.id, NULL, jsonb_build_object('plan', r.pending_plan_id, 'paused', v_p));
    v_pc := v_pc + 1;
    v_paused := v_paused + v_p;
  END LOOP;

  FOR r IN SELECT s.id FROM public.subscriptions s
            WHERE s.status = 'active' AND s.credits_window_end <= now() AND s.credits_window_end < s.current_period_end ORDER BY s.id
  LOOP
    PERFORM public._sub_mint_credits(r.id);
    v_cw := v_cw + 1;
  END LOOP;

  RETURN QUERY SELECT v_pd, v_lp, v_ca, v_pc, v_cw, v_paused;
END
$function$;

-- Which subscriptions need a renewal order opened or a reminder sent now. `window` is '7d' (the end is within a week, not within a
-- day), '1d' (within a day) or 'past_due' (in grace with nothing to pay: the earlier order expired). `plan_id` is the plan the order
-- is for: a downgrade that waits prices the order it comes after.
CREATE OR REPLACE FUNCTION public._subscription_renewals_due()
 RETURNS TABLE(subscription_id uuid, user_id uuid, plan_id uuid, billing_period "BillingPeriod", current_period_end timestamptz,
               due_window text, open_order_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT s.id, s.user_id, coalesce(s.pending_plan_id, s.plan_id), s.billing_period, s.current_period_end, w.due_window,
         public._sub_open_renewal_order(s.id)
    FROM public.subscriptions s
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN s.status = 'active' AND NOT s.cancel_at_period_end AND s.current_period_end > now() + interval '1 day'
             AND s.current_period_end <= now() + interval '7 days' AND s.renewal_notified_7d_for IS DISTINCT FROM s.current_period_end THEN '7d'
        WHEN s.status = 'active' AND NOT s.cancel_at_period_end AND s.current_period_end > now()
             AND s.current_period_end <= now() + interval '1 day' AND s.renewal_notified_1d_for IS DISTINCT FROM s.current_period_end THEN '1d'
        WHEN s.status = 'past_due' AND public._sub_open_renewal_order(s.id) IS NULL THEN 'past_due'
      END AS due_window
    ) w
   WHERE w.due_window IS NOT NULL
   ORDER BY s.current_period_end, s.id
$function$;

-- Marks a window handled and sends its reminder. The 1d pass also marks the 7d one (a pass that was late is not reminded twice).
CREATE OR REPLACE FUNCTION public._mark_subscription_renewal(p_sub uuid, p_window text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s public.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.subscriptions WHERE id = p_sub FOR UPDATE;
  IF NOT FOUND OR p_window NOT IN ('7d', '1d') THEN RETURN false; END IF;
  IF p_window = '7d' THEN
    UPDATE public.subscriptions SET renewal_notified_7d_for = s.current_period_end WHERE id = p_sub;
  ELSE
    UPDATE public.subscriptions SET renewal_notified_7d_for = s.current_period_end, renewal_notified_1d_for = s.current_period_end WHERE id = p_sub;
  END IF;
  PERFORM public._sub_notice(s.user_id, 'subscription.renewal_due', p_sub,
                             jsonb_build_object('days', CASE p_window WHEN '7d' THEN 7 ELSE 1 END));
  RETURN true;
END
$function$;

-- 9. the member badge ----------------------------------------------------------------------------------------------------------------
-- A paid badge ends with payment: only an ACTIVE subscription shows it (past_due, lapsed and cancelled do not). Status family (D17).
CREATE OR REPLACE FUNCTION public._profile_member_badge(p_profile uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT pl.badge FROM public.subscriptions s JOIN public.plans pl ON pl.id = s.plan_id
   WHERE s.user_id = p_profile AND s.status = 'active' AND pl.badge IS NOT NULL
   LIMIT 1
$function$;

-- The S3.4 view with `pro_member` / `agency_member` joined in, ahead of the activity badges.
CREATE OR REPLACE VIEW public.profile_badges AS
 SELECT p.id AS profile_id,
    public._profile_trust_badges(p.id) AS trust_badges,
    ARRAY( SELECT s.badge
           FROM ( SELECT public._profile_member_badge(p.id) AS badge, 0 AS ord
                  WHERE public._profile_member_badge(p.id) IS NOT NULL
                UNION ALL
                  SELECT 'responds_quickly'::text, 1
                  WHERE coalesce(a.responds_quickly, false)
                UNION ALL
                  SELECT 'member_since'::text, 2) s
          ORDER BY s.ord) AS status_badges,
    (EXTRACT(year FROM p.created_at))::integer AS member_since
   FROM public.profiles p
     LEFT JOIN public.profile_activity_stats a ON a.profile_id = p.id
  WHERE p.status = 'active' AND p.deleted_at IS NULL
    AND (p.id = auth.uid()
         OR EXISTS (SELECT 1 FROM public.agency_profiles ag WHERE ag.profile_id = p.id)
         OR EXISTS (SELECT 1 FROM public.listings l
                     WHERE l.owner_id = p.id AND public.listing_is_discoverable(l.status, l.deleted_at)));

-- 10. a rejected quota listing gives no credit -----------------------------------------------------------------------------------------
-- S4.3's release (decision Q3: "credit, not cash"). A slot that came from a subscription is withdrawn WITHOUT a credit: the quota is
-- the listing's own refund (the sync below hands the place back), and a credit on top of it would make every rejection free stock.
CREATE OR REPLACE FUNCTION public._release_listing_slot(p_listing uuid, p_reason text DEFAULT 'listing_rejected')
 RETURNS TABLE(credit_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_old   public.entitlements%ROWTYPE;
  v_new   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT e.* INTO v_old FROM public.entitlements e
   WHERE e.consumed_by_listing_id = p_listing AND e.kind = 'listing_slot' AND e.status = 'consumed'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_old.source <> 'subscription' THEN
    INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source)
    VALUES (v_old.user_id, 'listing_slot', v_old.category, v_old.purpose, v_old.duration_days, 'credit')
    RETURNING id INTO v_new;
  END IF;

  PERFORM set_config('gezalink.transition', 'entitlement', true);
  UPDATE public.entitlements SET status = 'revoked' WHERE id = v_old.id;
  PERFORM set_config('gezalink.transition', '', true);

  IF v_new IS NULL THEN
    PERFORM public._ent_log(v_old.id, 'released', v_uid, p_listing, p_reason || ': subscription slot returned to the quota');
    PERFORM public._sub_sync_slots(v_old.subscription_id);
    RETURN;
  END IF;
  PERFORM public._ent_log(v_old.id, 'released', v_uid, p_listing, p_reason || ': credited as ' || v_new::text);
  PERFORM public._ent_log(v_new, 'granted', v_uid, p_listing, 'credit for ' || p_reason);
  RETURN QUERY SELECT v_new;
END
$function$;

-- 11. the end of a slot ------------------------------------------------------------------------------------------------------------------
-- A moderator dates a listing at approval from the slot it holds, and `entitlements` is readable only by its owner: this is the one
-- column they may read, for the slots of listings they can act on. Owner and staff only; anyone else gets nothing.
CREATE OR REPLACE FUNCTION public._entitlement_valid_until(p_entitlement uuid)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT e.valid_until FROM public.entitlements e
   WHERE e.id = p_entitlement
     AND (e.user_id = auth.uid() OR coalesce(public.current_profile_role(), '') IN ('admin', 'moderator', 'finance'))
$function$;

-- 12. privileges ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT ON public.profile_badges TO anon, authenticated, service_role;

DO $$
DECLARE
  f text;
BEGIN
  -- the lister's doors and the reads they make: a signed-in caller (each checks who they are)
  FOREACH f IN ARRAY ARRAY[
    'public._peek_subscription_product(uuid, public."BillingPeriod", text)',
    'public._cancel_my_subscription(uuid, boolean)',
    'public._downgrade_my_subscription(uuid, uuid)',
    'public._has_active_subscription(uuid)',
    'public._entitlement_valid_until(uuid)',
    'public._release_listing_slot(uuid, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  -- the member badge is read through the view, which anon may select
  EXECUTE 'REVOKE ALL ON FUNCTION public._profile_member_badge(uuid) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public._profile_member_badge(uuid) TO anon, authenticated, service_role';
  -- everything else is internal: the doors above call it, the cron and the confirmation run it, no request role does
  FOREACH f IN ARRAY ARRAY[
    'public._sub_add_period(timestamptz, public."BillingPeriod")',
    'public._sub_grace_days()',
    'public._sub_notice(uuid, text, uuid, jsonb)',
    'public._sub_backed_listings(uuid)',
    'public._sub_expire_available(uuid, boolean, text)',
    'public._sub_cancel_open_orders(uuid, text, text)',
    'public._sub_open_renewal_order(uuid)',
    'public._sub_sync_slots(uuid)',
    'public._sub_set_expiry(uuid, timestamptz)',
    'public.fn_listings_sync_sub_slots()',
    'public._sub_trim_listings(uuid, integer, text)',
    'public._sub_mint_credits(uuid)',
    'public._sub_end(uuid, public."SubscriptionStatus", text, boolean)',
    'public._sub_prorata_credits(uuid, uuid, numeric, timestamptz)',
    'public._apply_order_subscriptions(uuid, uuid)',
    'public._attach_order_stock_lines(uuid, uuid)',
    'public._attach_order_listings(uuid, uuid)',
    'public._subscription_tick()',
    'public._subscription_renewals_due()',
    'public._mark_subscription_renewal(uuid, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
  -- called only from `_move_order`, like the stock function it wraps (S4.3)
  FOREACH f IN ARRAY ARRAY['public._revoke_order_stock(uuid, uuid)', 'public._revoke_order_entitlements(uuid, uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END
$$;
