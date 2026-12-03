-- v2 S4.3: entitlements (docs/nov_30/spec/monetization.md §3, §6; docs/nov_30/implementation_plan/stage-4-monetization.md S4.3).
--
-- "Entitlements are the single gate for anything paid." An order, a grant, a subscription and the migration only CREATE
-- entitlement rows; the listing and boost code only CONSUME them. Nothing here is written by `authenticated` directly:
-- every write is one of the SECURITY DEFINER doors below, and the one status column is behind the guard trigger
-- (entity `entitlement`, mode `enforce` from day one).
--
-- What is here:
--   1. system_configuration.billing_enforce / free_window_duration_days, and `_cfg` for both (spec §6, decision D19).
--   2. entitlements and entitlement_ledger (append only), their enums, constraints and row security.
--   3. the status guard: edges and trigger.
--   4. the doors:
--        _grant_entitlement          Admin / Finance, for another user, with a logged reason (matrix key entitlement.grant)
--        _consume_listing_slot       the lister, at submit and renew. FIFO; with billing off it mints a `grant` slot
--        _consume_boost              the lister, for a listing they own (S4.5 calls it)
--        _release_listing_slot       the lister or a moderator: a rejected listing's slot comes back as a `credit` (decision Q3)
--        _attached_listing_slot      what slot a listing holds (the moderator's approval reads it to date the listing)
--        _expire_entitlements        the cron
--        _mint_order_entitlements    called by `_move_order` in the transaction that confirms an order
--        _revoke_order_entitlements  called by `_move_order` when an order is refunded: unspent stock goes
--   5. `_move_order` re-created with the S4.3 seam filled in (the only change is the two calls above).
--   6. staff reads (`_staff_user_entitlements`, `_staff_entitlement_ledger`): Admin and Finance only.
--   7. the migration slots: every listing that was live at the cut-over consumed a `migration` slot (S2.3's handoff table).
--
-- Concurrency. `_take_entitlement` picks a candidate without a lock, then claims it with `UPDATE ... WHERE id = $1 AND
-- status = 'available'`. A second transaction that picked the same row waits on the first one's row lock, re-reads the row after
-- the first commits, finds it no longer available and goes round again for the next one. (A `SELECT ... FOR UPDATE ... LIMIT 1`
-- would instead return nothing at that moment, and `SKIP LOCKED` would report "none left" while a rolled-back claim frees the
-- row again; neither is acceptable for a payment gate.) A listing holds at most one consumed slot (a partial UNIQUE index), and
-- `_consume_listing_slot` takes the listing's row lock first, so two submits of the same listing cannot both pass.

-- 1. configuration -------------------------------------------------------------------------------------------------------------
-- `billing_enforce` is the free-launch-window switch (D19): false until Stage 7. `free_window_duration_days` is how long the slot
-- minted on the fly while it is false lasts. Append-only like every other setting (a new version is a new row).
ALTER TABLE public.system_configuration
  ADD COLUMN billing_enforce            boolean NOT NULL DEFAULT false,
  ADD COLUMN free_window_duration_days  integer NOT NULL DEFAULT 30,
  ADD CONSTRAINT ck_sysconfig_free_window_days CHECK (free_window_duration_days BETWEEN 1 AND 365);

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
  IF p_key NOT IN ('offer_counter_cap', 'spot_check_rate', 'badge_fast_reply_hours', 'badge_fast_reply_min_threads', 'vat_rate',
                   'billing_enforce', 'free_window_duration_days') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT CASE p_key WHEN 'offer_counter_cap' THEN s.offer_counter_cap::numeric
                    WHEN 'spot_check_rate' THEN s.spot_check_rate
                    WHEN 'badge_fast_reply_hours' THEN s.badge_fast_reply_hours
                    WHEN 'badge_fast_reply_min_threads' THEN s.badge_fast_reply_min_threads::numeric
                    WHEN 'vat_rate' THEN s.vat_rate
                    WHEN 'billing_enforce' THEN (CASE WHEN s.billing_enforce THEN 1 ELSE 0 END)::numeric
                    WHEN 'free_window_duration_days' THEN s.free_window_duration_days::numeric END
    INTO v FROM public.system_configuration s ORDER BY s.created_at DESC LIMIT 1;
  RETURN coalesce(v, CASE p_key WHEN 'offer_counter_cap' THEN 10 WHEN 'spot_check_rate' THEN 0.2
                               WHEN 'badge_fast_reply_hours' THEN 4 WHEN 'badge_fast_reply_min_threads' THEN 5
                               WHEN 'vat_rate' THEN 0.15 WHEN 'billing_enforce' THEN 0
                               WHEN 'free_window_duration_days' THEN 30 END);
END
$function$;

-- 2. the tables ----------------------------------------------------------------------------------------------------------------
CREATE TYPE public."EntitlementKind"   AS ENUM ('listing_slot', 'boost_premium', 'boost_featured', 'refresh');
CREATE TYPE public."EntitlementSource" AS ENUM ('order', 'subscription', 'grant', 'migration', 'credit');
CREATE TYPE public."EntitlementStatus" AS ENUM ('available', 'consumed', 'expired', 'revoked');

-- `category` and `purpose` narrow a listing_slot: NULL means any (a goodwill grant, a migrated slot of an unknown category). A
-- posting-fee order mints slots with both set, so a rent slot cannot be spent on a sale listing (the two are priced apart).
-- `valid_until` is the last moment an AVAILABLE row can be consumed; NULL means it does not run out (stock a buyer paid for, and
-- credits). For a consumed row it records the listing's own end where that is known (the migration slots).
-- `source_ordinal` numbers the rows one order item mints (a quantity of 3, a pack of 10 refreshes): the spec has
-- `source_order_item_id UNIQUE`, which would allow one row per item, so the unique key is (item, ordinal).
-- `created_at` is the wall clock (`clock_timestamp()`): it is the last tie-break of the spending order, so rows minted in one
-- transaction (a pack of five refreshes) keep their order.
-- `subscription_id` has no foreign key yet: `subscriptions` is S4.6, which adds it.
CREATE TABLE public.entitlements (
  id                      uuid                   PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid                   NOT NULL REFERENCES public.profiles (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  kind                    "EntitlementKind"      NOT NULL,
  category                "ListingCategory",
  purpose                 "ListingPurpose",
  duration_days           integer,
  source                  "EntitlementSource"    NOT NULL,
  source_order_item_id    uuid                   REFERENCES public.order_items (id) ON UPDATE CASCADE ON DELETE SET NULL,
  source_ordinal          integer                NOT NULL DEFAULT 1,
  subscription_id         uuid,
  status                  "EntitlementStatus"    NOT NULL DEFAULT 'available',
  consumed_by_listing_id  uuid                   REFERENCES public.listings (id) ON UPDATE CASCADE ON DELETE SET NULL,
  consumed_at             timestamptz,
  valid_until             timestamptz,
  created_at              timestamptz            NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT ck_entitlements_shape CHECK (
       (kind = 'listing_slot' AND duration_days IS NOT NULL AND duration_days > 0)
    OR (kind IN ('boost_premium', 'boost_featured') AND duration_days IS NOT NULL AND duration_days > 0 AND category IS NULL AND purpose IS NULL)
    OR (kind = 'refresh' AND duration_days IS NULL AND category IS NULL AND purpose IS NULL)),
  CONSTRAINT ck_entitlements_order_link CHECK (source_order_item_id IS NULL OR source = 'order'),
  CONSTRAINT ck_entitlements_subscription_link CHECK (subscription_id IS NULL OR source = 'subscription'),
  CONSTRAINT ck_entitlements_ordinal CHECK (source_ordinal >= 1),
  CONSTRAINT entitlements_source_order_item_id_source_ordinal_key UNIQUE (source_order_item_id, source_ordinal)
);
COMMENT ON TABLE public.entitlements IS 'One unit of something paid for or given: a listing slot, a boost, a refresh (spec monetization §3). Created by an order confirmation, a grant, a subscription period or the migration; consumed by the listing and boost code; never written by a user directly. Status moves only through the doors in the S4.3 migration (guard entity `entitlement`).';
-- a listing holds at most one consumed slot: the database half of "no double consumption"
CREATE UNIQUE INDEX entitlements_one_slot_per_listing ON public.entitlements (consumed_by_listing_id)
  WHERE kind = 'listing_slot' AND status = 'consumed';
CREATE INDEX entitlements_user_stock_idx ON public.entitlements (user_id, kind, valid_until NULLS LAST, created_at) WHERE status = 'available';
CREATE INDEX entitlements_user_id_created_at_idx ON public.entitlements (user_id, created_at DESC);
CREATE INDEX entitlements_expiry_idx ON public.entitlements (valid_until) WHERE status = 'available' AND valid_until IS NOT NULL;
CREATE INDEX entitlements_listing_idx ON public.entitlements (consumed_by_listing_id) WHERE consumed_by_listing_id IS NOT NULL;

-- Append-only audit of every entitlement event. `at` is the wall clock (`clock_timestamp()`), not the transaction's `now()`, so the
-- events of one transaction (a mint, a consume) keep their order. `listing_id` is not in the spec's column list; it is here because the row's own
-- `consumed_by_listing_id` is what a release leaves behind, and the ledger is where "which listing, when" has to survive.
CREATE TABLE public.entitlement_ledger (
  id              uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  entitlement_id  uuid         NOT NULL REFERENCES public.entitlements (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  event           text         NOT NULL,
  actor_id        uuid,
  listing_id      uuid,
  at              timestamptz  NOT NULL DEFAULT clock_timestamp(),
  note            text,
  CONSTRAINT ck_entitlement_ledger_event CHECK (event IN ('granted', 'consumed', 'released', 'expired', 'revoked'))
);
COMMENT ON TABLE public.entitlement_ledger IS 'Append-only history of every entitlement event (spec monetization §3). A trigger refuses UPDATE, DELETE and TRUNCATE for every role.';
CREATE INDEX entitlement_ledger_entitlement_id_at_idx ON public.entitlement_ledger (entitlement_id, at);

CREATE OR REPLACE FUNCTION public._entitlement_ledger_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'ledger_immutable' USING ERRCODE = 'P0001',
    HINT = 'The entitlement ledger is append only.';
END
$function$;
CREATE TRIGGER trg_entitlement_ledger_immutable BEFORE UPDATE OR DELETE ON public.entitlement_ledger
  FOR EACH ROW EXECUTE FUNCTION public._entitlement_ledger_immutable();
CREATE TRIGGER trg_entitlement_ledger_no_truncate BEFORE TRUNCATE ON public.entitlement_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION public._entitlement_ledger_immutable();

ALTER TABLE public.entitlements       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entitlement_ledger ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.entitlements TO service_role;
GRANT SELECT, INSERT ON public.entitlement_ledger TO service_role;

-- a user reads their own stock and its history; nobody but the doors writes
GRANT SELECT ON public.entitlements TO authenticated;
CREATE POLICY entitlements_select_own ON public.entitlements FOR SELECT TO authenticated
  USING (user_id = auth.uid());
GRANT SELECT ON public.entitlement_ledger TO authenticated;
CREATE POLICY entitlement_ledger_select_own ON public.entitlement_ledger FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.entitlements e WHERE e.id = entitlement_id AND e.user_id = auth.uid()));

-- 3. the status guard ----------------------------------------------------------------------------------------------------------
-- consumed -> expired is a renewal replacing the slot a listing held; consumed -> revoked is a rejection handing it back as a
-- credit; available -> revoked is a refund (or a future staff revoke). expired and revoked are terminal.
INSERT INTO public.workflow_guard_mode (entity, mode) VALUES ('entitlement', 'enforce');
INSERT INTO public.workflow_transitions (entity, from_status, to_status) VALUES
  ('entitlement', 'available', 'consumed'),
  ('entitlement', 'available', 'expired'),
  ('entitlement', 'available', 'revoked'),
  ('entitlement', 'consumed',  'expired'),
  ('entitlement', 'consumed',  'revoked');

CREATE TRIGGER trg_entitlements_transition_guard
  BEFORE UPDATE OF status ON public.entitlements
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('entitlement', 'status');

-- 4. the doors -----------------------------------------------------------------------------------------------------------------
-- Internal helper: one ledger row. Not callable by a request role.
CREATE OR REPLACE FUNCTION public._ent_log(p_entitlement uuid, p_event text, p_actor uuid, p_listing uuid, p_note text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.entitlement_ledger (entitlement_id, event, actor_id, listing_id, note)
  VALUES (p_entitlement, p_event, p_actor, p_listing, p_note)
$function$;

-- Internal helper: FIFO by valid_until (a row that runs out sooner goes first; NULL, which never runs out, goes last), then by
-- source priority credit > migration > grant > subscription > order, then oldest first. Claims the winner for `p_listing`.
-- Returns no row when the user holds nothing that matches.
CREATE OR REPLACE FUNCTION public._take_entitlement(
  p_user uuid, p_kind "EntitlementKind", p_category "ListingCategory", p_purpose "ListingPurpose", p_listing uuid, p_actor uuid)
 RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id    uuid;
  v_src   public."EntitlementSource";
  v_days  integer;
  v_round integer := 0;
  v_claimed integer;
BEGIN
  LOOP
    v_round := v_round + 1;
    IF v_round > 25 THEN
      -- a user spending more than 25 rows from under themselves in one call is a bug, not contention
      RAISE EXCEPTION 'entitlement_busy' USING ERRCODE = 'P0001';
    END IF;

    SELECT e.id INTO v_id
      FROM public.entitlements e
     WHERE e.user_id = p_user AND e.kind = p_kind AND e.status = 'available'
       AND (e.valid_until IS NULL OR e.valid_until > now())
       AND (p_kind <> 'listing_slot'
            OR ((e.category IS NULL OR e.category = p_category) AND (e.purpose IS NULL OR e.purpose = p_purpose)))
     ORDER BY e.valid_until NULLS LAST,
              CASE e.source WHEN 'credit' THEN 1 WHEN 'migration' THEN 2 WHEN 'grant' THEN 3 WHEN 'subscription' THEN 4 ELSE 5 END,
              e.created_at, e.id
     LIMIT 1;
    IF v_id IS NULL THEN
      RETURN;
    END IF;

    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements e
       SET status = 'consumed', consumed_by_listing_id = p_listing, consumed_at = now()
     WHERE e.id = v_id AND e.status = 'available' AND (e.valid_until IS NULL OR e.valid_until > now())
    RETURNING e.source, e.duration_days INTO v_src, v_days;
    GET DIAGNOSTICS v_claimed = ROW_COUNT;
    PERFORM set_config('gezalink.transition', '', true);

    IF v_claimed = 1 THEN
      PERFORM public._ent_log(v_id, 'consumed', p_actor, p_listing, NULL);
      RETURN QUERY SELECT v_id, v_src::text, v_days;
      RETURN;
    END IF;
    -- someone else took it between the pick and the claim: pick again
  END LOOP;
END
$function$;

-- grant ------------------------------------------------------------------------------------------------------------------------
-- Admin or Finance, for a user other than themselves (separation of duties: staff do not hand themselves stock), with a reason that
-- is written to the ledger and to the audit log (spec §3: "the grant is logged"). `p_quantity` rows are minted, each its own unit.
CREATE OR REPLACE FUNCTION public._grant_entitlement(
  p_user uuid, p_kind "EntitlementKind", p_category "ListingCategory", p_purpose "ListingPurpose",
  p_duration_days integer, p_quantity integer, p_valid_until timestamptz, p_note text)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_staff  boolean;
  v_status text;
  v_role   text;
  v_note   text := btrim(coalesce(p_note, ''));
  v_ids    uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT (p.role::text = ANY (ARRAY['admin', 'finance'])), p.status::text INTO v_staff, v_status
    FROM public.profiles p WHERE p.id = v_uid AND p.deleted_at IS NULL;
  IF NOT coalesce(v_staff, false) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_status <> 'active' THEN
    RAISE EXCEPTION 'account_suspended';
  END IF;
  IF p_user = v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT p.role::text INTO v_role FROM public.profiles p
   WHERE p.id = p_user AND p.deleted_at IS NULL AND p.status::text <> 'deleted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- staff cannot list or buy, so stock for one could never be spent
  IF v_role <> 'user' THEN
    RAISE EXCEPTION 'invalid_target';
  END IF;

  IF v_note = '' OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 50 THEN
    RAISE EXCEPTION 'invalid_quantity';
  END IF;
  IF p_kind = 'refresh' THEN
    IF p_duration_days IS NOT NULL THEN RAISE EXCEPTION 'invalid_duration'; END IF;
  ELSIF p_duration_days IS NULL OR p_duration_days < 1 OR p_duration_days > 365 THEN
    RAISE EXCEPTION 'invalid_duration';
  END IF;
  IF p_kind <> 'listing_slot' AND (p_category IS NOT NULL OR p_purpose IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid_category';
  END IF;
  IF p_valid_until IS NOT NULL AND p_valid_until <= now() THEN
    RAISE EXCEPTION 'invalid_valid_until';
  END IF;

  WITH ins AS (
    INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source, valid_until)
    SELECT p_user, p_kind, p_category, p_purpose, p_duration_days, 'grant', p_valid_until
      FROM generate_series(1, p_quantity)
    RETURNING id
  )
  SELECT array_agg(id) INTO v_ids FROM ins;

  PERFORM public._ent_log(i, 'granted', v_uid, NULL, v_note) FROM unnest(v_ids) AS i;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('entitlement_granted', 'entitlement', v_ids[1], v_uid,
          jsonb_build_object('user_id', p_user, 'kind', p_kind, 'category', p_category, 'purpose', p_purpose,
                             'duration_days', p_duration_days, 'quantity', p_quantity, 'valid_until', p_valid_until),
          v_note);
  RETURN QUERY SELECT unnest(v_ids);
END
$function$;

-- consume a listing slot -------------------------------------------------------------------------------------------------------
-- The lister takes one slot for a listing they own that is about to enter review (draft, rejected, expired) or is waiting for the
-- posting fee (pending_payment). The listing's own row is locked first, so a second submit of the same listing waits, then finds
-- the listing no longer submittable. A slot the listing held before (a renewal) is closed out as `expired`.
-- No usable stock: with billing off (the free window) a `grant` slot is minted and spent on the spot, `free_window_duration_days`
-- long; with billing on it is `listing_slot_unavailable`, and the caller opens an order (S4.4).
CREATE OR REPLACE FUNCTION public._consume_listing_slot(p_listing uuid)
 RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_l     record;
  v_old   uuid;
  v_taken record;
  v_new   uuid;
  v_days  integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.id, l.owner_id, l.status::text AS status, l.category, l.purpose, l.deleted_at INTO v_l
    FROM public.listings l WHERE l.id = p_listing FOR UPDATE;
  IF NOT FOUND OR v_l.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_l.status NOT IN ('draft', 'rejected', 'expired', 'pending_payment') THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;

  -- the slot of an earlier run of this listing (an expired listing being renewed) has done its work
  FOR v_old IN
    SELECT e.id FROM public.entitlements e
     WHERE e.consumed_by_listing_id = p_listing AND e.kind = 'listing_slot' AND e.status = 'consumed' FOR UPDATE
  LOOP
    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'expired' WHERE id = v_old;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(v_old, 'expired', v_uid, p_listing, 'replaced by a new slot');
  END LOOP;

  SELECT t.* INTO v_taken FROM public._take_entitlement(v_uid, 'listing_slot', v_l.category, v_l.purpose, p_listing, v_uid) t;
  IF v_taken.entitlement_id IS NOT NULL THEN
    RETURN QUERY SELECT v_taken.entitlement_id, v_taken.source, v_taken.duration_days;
    RETURN;
  END IF;

  IF public._cfg('billing_enforce') <> 0 THEN
    RAISE EXCEPTION 'listing_slot_unavailable';
  END IF;

  v_days := public._cfg('free_window_duration_days')::integer;
  INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source, status, consumed_by_listing_id, consumed_at)
  VALUES (v_uid, 'listing_slot', v_l.category, v_l.purpose, v_days, 'grant', 'consumed', p_listing, now())
  RETURNING id INTO v_new;
  PERFORM public._ent_log(v_new, 'granted', NULL, p_listing, 'free launch window');
  PERFORM public._ent_log(v_new, 'consumed', v_uid, p_listing, NULL);
  RETURN QUERY SELECT v_new, 'grant'::text, v_days;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'slot_already_consumed' USING ERRCODE = 'P0001';
END
$function$;

-- consume a boost --------------------------------------------------------------------------------------------------------------
-- The lister spends one boost (or refresh) entitlement on a listing they own. Whether the listing may be boosted at all (status,
-- the 24 h refresh limit) is S4.5's rule, asked before this is called. Paid, so there is no free-window mint.
CREATE OR REPLACE FUNCTION public._consume_boost(p_kind "EntitlementKind", p_listing uuid)
 RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
  v_del   timestamptz;
  v_taken record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  IF p_kind NOT IN ('boost_premium', 'boost_featured', 'refresh') THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  SELECT l.owner_id, l.deleted_at INTO v_owner, v_del FROM public.listings l WHERE l.id = p_listing FOR SHARE;
  IF NOT FOUND OR v_del IS NOT NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT t.* INTO v_taken FROM public._take_entitlement(v_uid, p_kind, NULL, NULL, p_listing, v_uid) t;
  IF v_taken.entitlement_id IS NULL THEN
    RAISE EXCEPTION 'boost_unavailable';
  END IF;
  RETURN QUERY SELECT v_taken.entitlement_id, v_taken.source, v_taken.duration_days;
END
$function$;

-- release (credit back) --------------------------------------------------------------------------------------------------------
-- Q3: a listing rejected by moderation gets a credit, not cash. The slot it held is withdrawn (`revoked`, ledger `released`) and a
-- new `credit` row of the same category, purpose and duration is minted for the lister, so a resubmission spends it first (credits
-- go before every other source). Callable by the lister and by the staff who reject. Nothing held = nothing to give back.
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

  INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source)
  VALUES (v_old.user_id, 'listing_slot', v_old.category, v_old.purpose, v_old.duration_days, 'credit')
  RETURNING id INTO v_new;

  PERFORM set_config('gezalink.transition', 'entitlement', true);
  UPDATE public.entitlements SET status = 'revoked' WHERE id = v_old.id;
  PERFORM set_config('gezalink.transition', '', true);

  PERFORM public._ent_log(v_old.id, 'released', v_uid, p_listing, p_reason || ': credited as ' || v_new::text);
  PERFORM public._ent_log(v_new, 'granted', v_uid, p_listing, 'credit for ' || p_reason);
  RETURN QUERY SELECT v_new;
END
$function$;

-- the slot a listing holds ------------------------------------------------------------------------------------------------------
-- Read by the moderator's approval (and the auto-publish) to date the listing. Owner and staff only.
CREATE OR REPLACE FUNCTION public._attached_listing_slot(p_listing uuid)
 RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_owner uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id INTO v_owner FROM public.listings l WHERE l.id = p_listing;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN QUERY
  SELECT e.id, e.source::text, e.duration_days
    FROM public.entitlements e
   WHERE e.consumed_by_listing_id = p_listing AND e.kind = 'listing_slot' AND e.status = 'consumed'
   ORDER BY e.consumed_at DESC NULLS LAST LIMIT 1;
END
$function$;

-- expiry (the cron) ------------------------------------------------------------------------------------------------------------
-- Available stock whose `valid_until` has passed. A consumed row is never touched: the listing it backs has its own clock.
CREATE OR REPLACE FUNCTION public._expire_entitlements()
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
     WHERE e.status = 'available' AND e.valid_until IS NOT NULL AND e.valid_until <= now()
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, note)
    SELECT m.id, 'expired', 'valid_until passed' FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$function$;

-- the order's stock -------------------------------------------------------------------------------------------------------------
-- What a confirmed order is worth, row by row (spec §1's table). A subscription line mints nothing here: S4.6 turns it into an
-- active period and its monthly credits. `ON CONFLICT DO NOTHING` on (item, ordinal) means a second call for the same order adds
-- nothing, so the database half of idempotent fulfilment does not depend on the guard having refused the second confirm.
CREATE OR REPLACE FUNCTION public._mint_order_entitlements(p_order uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  WITH lines AS (
    SELECT oi.id AS item_id, o.user_id, oi.quantity, cp.kind AS product_kind, cp.category, cp.purpose, cp.duration_days, cp.pack_size,
           CASE cp.kind WHEN 'posting_fee' THEN 'listing_slot' WHEN 'boost_premium' THEN 'boost_premium'
                        WHEN 'boost_featured' THEN 'boost_featured' WHEN 'boost_refresh' THEN 'refresh' END AS ent_kind,
           CASE cp.kind WHEN 'boost_refresh' THEN oi.quantity * coalesce(cp.pack_size, 1) ELSE oi.quantity END AS units
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      JOIN public.catalog_prices pr ON pr.id = oi.price_id
      JOIN public.catalog_products cp ON cp.id = pr.product_id
     WHERE oi.order_id = p_order AND cp.kind IN ('posting_fee', 'boost_premium', 'boost_featured', 'boost_refresh')
  ), ins AS (
    INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source, source_order_item_id, source_ordinal)
    SELECT l.user_id, l.ent_kind::"EntitlementKind",
           CASE WHEN l.ent_kind = 'listing_slot' THEN l.category END,
           CASE WHEN l.ent_kind = 'listing_slot' THEN l.purpose END,
           CASE WHEN l.ent_kind = 'refresh' THEN NULL ELSE l.duration_days END,
           'order', l.item_id, g
      FROM lines l CROSS JOIN LATERAL generate_series(1, l.units) AS g
    ON CONFLICT (source_order_item_id, source_ordinal) DO NOTHING
    RETURNING id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, actor_id, note)
    SELECT i.id, 'granted', p_actor, 'order ' || (SELECT o.reference FROM public.orders o WHERE o.id = p_order) FROM ins i
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM ins;
  RETURN n;
END
$function$;

-- A refund takes back what has not been spent. A consumed slot or boost stays: the listing already used it, and a cash refund
-- of a used posting is Finance's judgement (decision Q3), not the system's.
CREATE OR REPLACE FUNCTION public._revoke_order_entitlements(p_order uuid, p_actor uuid)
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
    UPDATE public.entitlements e SET status = 'revoked'
     WHERE e.status = 'available'
       AND e.source_order_item_id IN (SELECT oi.id FROM public.order_items oi WHERE oi.order_id = p_order)
    RETURNING e.id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, actor_id, note)
    SELECT m.id, 'revoked', p_actor, 'order refunded' FROM moved m
    RETURNING 1
  )
  SELECT count(*)::integer INTO n FROM moved;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN n;
END
$function$;

-- 5. _move_order: the S4.3 seam ------------------------------------------------------------------------------------------------
-- Identical to the S4.2 door except for two calls: confirming an order mints its stock, refunding it takes the unspent stock back,
-- both in the transaction of the status move.
CREATE OR REPLACE FUNCTION public._move_order(
  p_id uuid, p_to "OrderStatus", p_reason_code text DEFAULT NULL, p_note text DEFAULT NULL)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_row    public.orders%ROWTYPE;
  v_from   public."OrderStatus";
  v_staff  boolean;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT * INTO v_row FROM public.orders o WHERE o.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_to IN ('confirmed', 'rejected', 'refunded') THEN
    -- the staff edges: not the buyer, and never the buyer's own order (separation of duties, spec §2, both walls)
    SELECT (p.role::text = ANY (ARRAY['admin', 'finance'])), p.status::text INTO v_staff, v_status
      FROM public.profiles p WHERE p.id = v_uid AND p.deleted_at IS NULL;
    IF NOT coalesce(v_staff, false) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    IF v_status <> 'active' THEN
      RAISE EXCEPTION 'account_suspended';
    END IF;
    IF v_row.user_id = v_uid THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    v_from := CASE p_to WHEN 'confirmed' THEN 'payment_submitted' WHEN 'rejected' THEN 'payment_submitted' WHEN 'refunded' THEN 'confirmed' END;
    IF p_to = 'rejected' AND (p_reason_code IS NULL OR btrim(p_reason_code) = '') THEN
      RAISE EXCEPTION 'reason_required';
    END IF;
  ELSIF p_to IN ('payment_submitted', 'cancelled') THEN
    -- the buyer's own edges
    IF v_row.user_id <> v_uid THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    v_from := CASE WHEN p_to = 'cancelled' THEN 'awaiting_payment'
                   WHEN v_row.status = 'rejected' THEN 'rejected' ELSE 'awaiting_payment' END;
  ELSE
    RAISE EXCEPTION 'invalid_status';
  END IF;

  IF v_row.status IS DISTINCT FROM v_from THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('order %s: %s -> %s', p_id, v_row.status, p_to);
  END IF;

  PERFORM set_config('gezalink.transition', 'order', true);
  UPDATE public.orders SET
    status           = p_to,
    confirmed_at     = CASE WHEN p_to = 'confirmed' THEN now() ELSE confirmed_at END,
    confirmed_by     = CASE WHEN p_to = 'confirmed' THEN v_uid ELSE confirmed_by END,
    rejected_at      = CASE WHEN p_to = 'rejected' THEN now() ELSE rejected_at END,
    rejection_reason = CASE WHEN p_to = 'rejected' THEN p_reason_code ELSE rejection_reason END,
    cancelled_at     = CASE WHEN p_to = 'cancelled' THEN now() ELSE cancelled_at END,
    refunded_at      = CASE WHEN p_to = 'refunded' THEN now() ELSE refunded_at END
  WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  IF p_to IN ('confirmed', 'rejected') THEN
    UPDATE public.payments SET status = CASE p_to WHEN 'confirmed' THEN 'succeeded'::"PaymentStatus" ELSE 'failed'::"PaymentStatus" END
     WHERE id = (SELECT pay.id FROM public.payments pay WHERE pay.order_id = p_id AND pay.status = 'pending'
                  ORDER BY pay.created_at DESC LIMIT 1);
  ELSIF p_to = 'refunded' THEN
    INSERT INTO public.payments (order_id, provider, amount, status, provider_ref)
    VALUES (p_id, v_row.provider, -v_row.total, 'refunded', p_note);
    -- S4.3: unspent stock goes back; what a listing already used stays used
    PERFORM public._revoke_order_entitlements(p_id, v_uid);
  END IF;

  -- S4.3: the order's stock is minted here, in the transaction of the status move. A second confirm never gets this far
  -- (illegal_transition above), and UNIQUE (source_order_item_id, source_ordinal) makes a repeat a no-op row by row.
  IF p_to = 'confirmed' THEN
    PERFORM public._mint_order_entitlements(p_id, v_uid);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('order_' || p_to::text, 'order', p_id, v_uid, jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reference', v_row.reference, 'user_id', v_row.user_id, 'reason_code', p_reason_code),
          p_note);

  INSERT INTO public.job_outbox (kind, payload)
  VALUES ('notification.send', jsonb_build_object(
    'key', 'order.' || p_to::text, 'recipient_id', v_row.user_id, 'entity_id', p_id,
    'vars', jsonb_build_object('reference', v_row.reference, 'reason_code', p_reason_code)));
  RETURN true;
END
$function$;

-- 6. staff reads ---------------------------------------------------------------------------------------------------------------
-- `authenticated` has no grant that shows another user's stock, so Admin and Finance read it here (the `moderation_queue` shape).
CREATE OR REPLACE FUNCTION public._staff_user_entitlements(p_profile uuid, p_limit integer DEFAULT 200)
 RETURNS TABLE(
  id uuid, kind text, category text, purpose text, duration_days integer, source text, status text,
  consumed_by_listing_id uuid, listing_title text, consumed_at timestamptz, valid_until timestamptz, created_at timestamptz,
  order_reference text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT e.id, e.kind::text, e.category::text, e.purpose::text, e.duration_days, e.source::text, e.status::text,
         e.consumed_by_listing_id, l.title, e.consumed_at, e.valid_until, e.created_at, o.reference
    FROM public.entitlements e
    LEFT JOIN public.listings l ON l.id = e.consumed_by_listing_id
    LEFT JOIN public.order_items oi ON oi.id = e.source_order_item_id
    LEFT JOIN public.orders o ON o.id = oi.order_id
   WHERE e.user_id = p_profile
   ORDER BY e.created_at DESC, e.id
   LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
END
$function$;

CREATE OR REPLACE FUNCTION public._staff_entitlement_ledger(p_profile uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(
  id uuid, entitlement_id uuid, event text, actor_id uuid, actor_name text, listing_id uuid, at timestamptz, note text,
  kind text, source text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public._require_staff(ARRAY['admin', 'finance']);
  RETURN QUERY
  SELECT g.id, g.entitlement_id, g.event, g.actor_id, a.full_name, g.listing_id, g.at, g.note, e.kind::text, e.source::text
    FROM public.entitlement_ledger g
    JOIN public.entitlements e ON e.id = g.entitlement_id
    LEFT JOIN public.profiles a ON a.id = g.actor_id
   WHERE e.user_id = p_profile
   ORDER BY g.at DESC, g.id
   LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END
$function$;

-- 7. the migration slots -------------------------------------------------------------------------------------------------------
-- S2.3 (rule G1) recorded every listing that was `active` at the cut-over in `archive_v1.v2_handoff_migration_slots`. Each one
-- already consumed a slot: a `migration` entitlement, already consumed by that listing, `valid_until` the listing's grace end
-- (cut-over + 60 days, decision Q4). Turning billing on does not touch a live listing: its slot simply runs out and the normal
-- renewal flow takes over (spec §6).
--
-- A database built from the baseline (CI, a fresh install) has no `archive_v1`, so there is nothing to move. A handoff row whose
-- owner or listing no longer exists, or a second row for one listing, is left behind; the notice says how many.
DO $move$
DECLARE
  v_src   integer;
  v_moved integer;
BEGIN
  IF to_regclass('archive_v1.v2_handoff_migration_slots') IS NULL THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_src FROM archive_v1.v2_handoff_migration_slots;

  WITH ins AS (
    INSERT INTO public.entitlements (user_id, kind, category, purpose, duration_days, source, status, consumed_by_listing_id, consumed_at, valid_until)
    SELECT h.owner_id, 'listing_slot', c.category, NULL, 60, 'migration', 'consumed', h.listing_id, now(), h.valid_until
      FROM archive_v1.v2_handoff_migration_slots h
      JOIN public.listings l ON l.id = h.listing_id
      JOIN public.profiles p ON p.id = h.owner_id
      CROSS JOIN LATERAL (SELECT CASE WHEN h.category IN ('residential', 'commercial', 'land') THEN h.category::"ListingCategory" END AS category) c
    ON CONFLICT DO NOTHING
    RETURNING id, consumed_by_listing_id
  ), logged AS (
    INSERT INTO public.entitlement_ledger (entitlement_id, event, listing_id, note)
    SELECT i.id, ev.event, i.consumed_by_listing_id, 'v2 migration G1'
      FROM ins i CROSS JOIN (VALUES ('granted'), ('consumed')) AS ev(event)
    RETURNING 1
  )
  SELECT count(*) INTO v_moved FROM ins;
  RAISE NOTICE 'v2_entitlements: % handoff migration-slot rows -> % consumed entitlements (% left behind)', v_src, v_moved, v_src - v_moved;
END
$move$;

-- 8. Privileges on the functions -----------------------------------------------------------------------------------------------
DO $$
DECLARE
  f text;
BEGIN
  -- the doors a request role may run (each checks who the caller is)
  FOREACH f IN ARRAY ARRAY[
    'public._grant_entitlement(uuid, public."EntitlementKind", public."ListingCategory", public."ListingPurpose", integer, integer, timestamptz, text)',
    'public._consume_listing_slot(uuid)',
    'public._consume_boost(public."EntitlementKind", uuid)',
    'public._release_listing_slot(uuid, text)',
    'public._attached_listing_slot(uuid)',
    'public._staff_user_entitlements(uuid, integer)',
    'public._staff_entitlement_ledger(uuid, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  -- the cron
  EXECUTE 'REVOKE ALL ON FUNCTION public._expire_entitlements() FROM PUBLIC, anon, authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public._expire_entitlements() TO service_role';
  -- called only from other doors
  FOREACH f IN ARRAY ARRAY[
    'public._ent_log(uuid, text, uuid, uuid, text)',
    'public._take_entitlement(uuid, public."EntitlementKind", public."ListingCategory", public."ListingPurpose", uuid, uuid)',
    'public._mint_order_entitlements(uuid, uuid)',
    'public._revoke_order_entitlements(uuid, uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END
$$;
