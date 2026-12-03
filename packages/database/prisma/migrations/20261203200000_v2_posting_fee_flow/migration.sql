-- v2 S4.4: the posting fee in the listing flow (spec monetization §2 and §3, listing-lifecycle §1).
--
-- S4.3 left two seams: with `billing_enforce` on and no stock, `consumeListingSlot` refuses with `listing_slot_unavailable`, and
-- nothing opened an order; and a confirmed order minted stock that nothing attached to the listing that was waiting for it.
-- This migration closes both, and fixes one latent defect of S4.2:
--
--   1. `_next_entitlement`      the pick (FIFO by valid_until, then source priority, then oldest) as a read of its own, so the
--                               claim (`_take_entitlement`) and the preview (`_peek_listing_slot`) can never disagree.
--   2. `_peek_listing_slot`     what the lister's next submit would use, without using it (wizard step 7, "Review & publish").
--   3. `_attach_order_listings` the confirm half of "pending_payment -> pending_review": the slot an order bought is claimed for
--                               the listing that order was opened for, the listing moves, and a `listing.review` job is queued.
--   4. `_move_order`            calls it on confirm; a buyer's cancel sends the listing back to draft; only the notices a buyer
--                               needs are queued (a buyer is not told about their own receipt or cancellation).
--   5. `_expire_orders`         FIX: it set the transition flag of the ORDER guard and then wrote LISTING statuses, which the
--                               listing guard refuses. It had never run against a pending_payment listing (S4.2's deviation 6).
--   6. `_publish_renewed_listing`  an expired listing renewed with unchanged content skips the review (spec §1, "renewListing").
--   7. `_remind_listing_expiry` the T-7d and T-1d reminders as notice jobs, once per expiry date, for every live status.
--
-- Nothing here changes a table's shape except two reminder markers on `listings`.

-- 1. the pick -------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._next_entitlement(
  p_user uuid, p_kind "EntitlementKind", p_category "ListingCategory", p_purpose "ListingPurpose")
 RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT e.id, e.source::text, e.duration_days
    FROM public.entitlements e
   WHERE e.user_id = p_user AND e.kind = p_kind AND e.status = 'available'
     AND (e.valid_until IS NULL OR e.valid_until > now())
     AND (p_kind <> 'listing_slot'
          OR ((e.category IS NULL OR e.category = p_category) AND (e.purpose IS NULL OR e.purpose = p_purpose)))
   ORDER BY e.valid_until NULLS LAST,
            CASE e.source WHEN 'credit' THEN 1 WHEN 'migration' THEN 2 WHEN 'grant' THEN 3 WHEN 'subscription' THEN 4 ELSE 5 END,
            e.created_at, e.id
   LIMIT 1
$function$;

-- `_take_entitlement` as S4.3 wrote it, with the pick replaced by `_next_entitlement` (the only change).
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

    SELECT n.entitlement_id INTO v_id FROM public._next_entitlement(p_user, p_kind, p_category, p_purpose) n;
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

-- 2. the preview ----------------------------------------------------------------------------------------------------------------
-- What `_consume_listing_slot` would spend for this listing right now, and nothing is spent. The lister (or staff, who read it
-- to explain a listing) only. No row means "no stock": the caller then reads `billing_enforce` to tell a free-window mint from
-- a payment.
CREATE OR REPLACE FUNCTION public._peek_listing_slot(p_listing uuid)
 RETURNS TABLE(entitlement_id uuid, source text, duration_days integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_l   record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthenticated';
  END IF;
  SELECT l.owner_id, l.category, l.purpose INTO v_l FROM public.listings l WHERE l.id = p_listing AND l.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_l.owner_id <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  RETURN QUERY SELECT n.entitlement_id, n.source, n.duration_days
    FROM public._next_entitlement(v_l.owner_id, 'listing_slot', v_l.category, v_l.purpose) n;
END
$function$;

-- 3. the confirm half of the posting-fee flow ------------------------------------------------------------------------------------
-- For each posting-fee line of the order whose target listing is waiting in `pending_payment`: the slot the line minted is claimed
-- for that listing (ordinal 1), the slot the listing held before (a renewal) is closed out, the listing moves to `pending_review`,
-- and a `listing.review` job is queued so the automated checks run as the lister (the checks' own door admits the lister and staff,
-- not Finance, who is the session that confirms). A listing that is no longer waiting (cancelled, archived, removed, or already
-- paid for by another order) leaves the slot in stock: it is the buyer's, and a later submit spends it.
CREATE OR REPLACE FUNCTION public._attach_order_listings(p_order uuid, p_actor uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item  record;
  v_l     record;
  v_ent   uuid;
  v_old   uuid;
  v_ref   text;
  n       integer := 0;
BEGIN
  SELECT o.reference INTO v_ref FROM public.orders o WHERE o.id = p_order;
  FOR v_item IN
    SELECT oi.id AS item_id, oi.target_listing_id, coalesce(oi.meta ->> 'trigger', 'submit') AS trigger
      FROM public.order_items oi
     WHERE oi.order_id = p_order AND oi.product_kind = 'posting_fee' AND oi.target_listing_id IS NOT NULL
     ORDER BY oi.id
  LOOP
    SELECT l.id, l.owner_id, l.status::text AS status INTO v_l
      FROM public.listings l WHERE l.id = v_item.target_listing_id AND l.deleted_at IS NULL FOR UPDATE;
    CONTINUE WHEN NOT FOUND OR v_l.status <> 'pending_payment';

    SELECT e.id INTO v_ent FROM public.entitlements e
     WHERE e.source_order_item_id = v_item.item_id AND e.source_ordinal = 1 AND e.kind = 'listing_slot' AND e.status = 'available'
       AND e.user_id = v_l.owner_id
     FOR UPDATE;
    CONTINUE WHEN v_ent IS NULL;

    -- the slot of an earlier run of this listing has done its work (the same close-out `_consume_listing_slot` does)
    FOR v_old IN
      SELECT e.id FROM public.entitlements e
       WHERE e.consumed_by_listing_id = v_l.id AND e.kind = 'listing_slot' AND e.status = 'consumed' FOR UPDATE
    LOOP
      PERFORM set_config('gezalink.transition', 'entitlement', true);
      UPDATE public.entitlements SET status = 'expired' WHERE id = v_old;
      PERFORM set_config('gezalink.transition', '', true);
      PERFORM public._ent_log(v_old, 'expired', p_actor, v_l.id, 'replaced by a new slot');
    END LOOP;

    PERFORM set_config('gezalink.transition', 'entitlement', true);
    UPDATE public.entitlements SET status = 'consumed', consumed_by_listing_id = v_l.id, consumed_at = now() WHERE id = v_ent;
    PERFORM set_config('gezalink.transition', '', true);
    PERFORM public._ent_log(v_ent, 'consumed', p_actor, v_l.id, 'order ' || v_ref);

    PERFORM set_config('gezalink.transition', 'listing', true);
    UPDATE public.listings SET status = 'pending_review', updated_at = now() WHERE id = v_l.id;
    PERFORM set_config('gezalink.transition', '', true);

    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    VALUES ('listing_payment_confirmed', 'listing', v_l.id, p_actor, jsonb_build_object('status', 'pending_payment'),
            jsonb_build_object('status', 'pending_review', 'order_id', p_order, 'entitlement_id', v_ent), v_ref);

    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('listing.review', jsonb_build_object('listing_id', v_l.id, 'owner_id', v_l.owner_id, 'order_id', p_order,
                                                 'trigger', CASE WHEN v_item.trigger IN ('submit', 'resubmit', 'renew') THEN v_item.trigger ELSE 'submit' END));
    n := n + 1;
  END LOOP;
  RETURN n;
END
$function$;

-- 3b. the edge a lister whose credit is gone needs ------------------------------------------------------------------------------
-- A rejected listing resubmits on the credit its rejection handed back (decision Q3). A lister who spent that credit elsewhere
-- resubmits into a payment like anyone else, so `rejected -> pending_payment` joins the table (the spec's door list says "same as
-- submit"). Seeded like every other edge; the guard mode of `listing` is already `enforce`.
INSERT INTO public.workflow_transitions (entity, from_status, to_status)
VALUES ('listing', 'rejected', 'pending_payment')
ON CONFLICT DO NOTHING;

-- 4. _move_order ----------------------------------------------------------------------------------------------------------------
-- The S4.3 door with three changes: the confirm calls `_attach_order_listings`; a buyer's cancel returns the listing that was
-- waiting on the order to `draft`; and a notice is queued only for what the buyer did not do themselves (`confirmed`, `rejected`,
-- `refunded`): S4.2 queued `order.payment_submitted` and `order.cancelled` too, which have no template and would be retried and
-- parked, and tell a buyer nothing they did not just do.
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
    -- S4.4: and the listing that was waiting for it gets its slot and goes to review
    PERFORM public._attach_order_listings(p_id, v_uid);
  END IF;

  -- S4.4: the buyer withdrew the order, so the listing that was waiting on it is a draft again
  IF p_to = 'cancelled' THEN
    PERFORM set_config('gezalink.transition', 'listing', true);
    UPDATE public.listings l SET status = 'draft', updated_at = now()
     WHERE l.status = 'pending_payment' AND l.deleted_at IS NULL
       AND l.id IN (SELECT oi.target_listing_id FROM public.order_items oi
                     WHERE oi.order_id = p_id AND oi.product_kind = 'posting_fee' AND oi.target_listing_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.order_items o2 JOIN public.orders od ON od.id = o2.order_id
                        WHERE o2.target_listing_id = l.id AND o2.product_kind = 'posting_fee' AND od.id <> p_id
                          AND od.status IN ('awaiting_payment', 'payment_submitted'));
    PERFORM set_config('gezalink.transition', '', true);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('order_' || p_to::text, 'order', p_id, v_uid, jsonb_build_object('status', v_from),
          jsonb_build_object('status', p_to, 'reference', v_row.reference, 'user_id', v_row.user_id, 'reason_code', p_reason_code),
          p_note);

  IF p_to IN ('confirmed', 'rejected', 'refunded') THEN
    INSERT INTO public.job_outbox (kind, payload)
    VALUES ('notification.send', jsonb_build_object(
      'key', 'order.' || p_to::text, 'recipient_id', v_row.user_id, 'entity_id', p_id,
      'vars', jsonb_build_object('reference', v_row.reference, 'reason_code', p_reason_code)));
  END IF;
  RETURN true;
END
$function$;

-- 5. _expire_orders (the fix) -----------------------------------------------------------------------------------------------------
-- The orders and the listings are two entities with two guards, so each UPDATE sets its own transition flag; S4.2 set the order flag
-- for both and the listing guard would have refused the second. A listing goes back to draft only when no other order of its own is
-- still open.
CREATE OR REPLACE FUNCTION public._expire_orders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ids uuid[];
BEGIN
  PERFORM set_config('gezalink.transition', 'order', true);
  WITH moved AS (
    UPDATE public.orders o SET status = 'expired'
     WHERE o.status = 'awaiting_payment' AND o.expires_at < now()
    RETURNING o.id, o.user_id, o.reference
  ), audited AS (
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
    SELECT 'order_expired', 'order', m.id, NULL, jsonb_build_object('status', 'awaiting_payment'),
           jsonb_build_object('status', 'expired', 'reference', m.reference)
      FROM moved m
    RETURNING 1
  ), told AS (
    INSERT INTO public.job_outbox (kind, payload)
    SELECT 'notification.send', jsonb_build_object('key', 'order.expired', 'recipient_id', m.user_id, 'entity_id', m.id,
             'vars', jsonb_build_object('reference', m.reference))
      FROM moved m
    RETURNING 1
  )
  SELECT coalesce(array_agg(m.id), '{}') INTO v_ids FROM moved m;
  PERFORM set_config('gezalink.transition', '', true);

  IF cardinality(v_ids) > 0 THEN
    PERFORM set_config('gezalink.transition', 'listing', true);
    UPDATE public.listings l SET status = 'draft', updated_at = now()
     WHERE l.status = 'pending_payment' AND l.deleted_at IS NULL
       AND l.id IN (SELECT oi.target_listing_id FROM public.order_items oi
                     WHERE oi.order_id = ANY (v_ids) AND oi.product_kind = 'posting_fee' AND oi.target_listing_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.order_items o2 JOIN public.orders od ON od.id = o2.order_id
                        WHERE o2.target_listing_id = l.id AND o2.product_kind = 'posting_fee'
                          AND od.status IN ('awaiting_payment', 'payment_submitted'));
    PERFORM set_config('gezalink.transition', '', true);
  END IF;
  RETURN cardinality(v_ids);
END
$function$;

-- 6. an unchanged renewal skips the review -----------------------------------------------------------------------------------------
-- spec listing-lifecycle §1: "renewListing ... no re-review if content is unchanged (straight to active)". A paid renewal reaches
-- `pending_review` through `_attach_order_listings`, so the edge to `active` for it has to exist for the lister: this is it, and it
-- answers `false` for anything that is not a renewal of content a moderator already approved (a hash match AND a first publish on record). The
-- lister's own `_move_listing` cannot take pending_review -> active, and must not.
CREATE OR REPLACE FUNCTION public._publish_renewed_listing(p_id uuid, p_expires_at timestamptz)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_l    record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  SELECT l.id, l.owner_id, l.status, l.published_at, l.reviewed_hash, public._listing_content_hash(l) AS hash_now
    INTO v_l FROM public.listings l WHERE l.id = p_id AND l.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_l.owner_id <> v_uid AND coalesce(public.current_profile_role(), '') NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_l.status <> 'pending_review' THEN RETURN false; END IF;
  -- not a renewal of approved content (or a lister with a recent take-down): false, and the caller sends it to the normal review
  IF v_l.published_at IS NULL OR v_l.reviewed_hash IS NULL OR v_l.reviewed_hash IS DISTINCT FROM v_l.hash_now THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.listings r WHERE r.owner_id = v_l.owner_id AND r.status = 'removed'
                AND r.updated_at > now() - interval '90 days') THEN
    RETURN false;
  END IF;

  PERFORM set_config('gezalink.transition', 'listing', true);
  UPDATE public.listings SET status = 'active', ranked_at = now(), activated_at = now(), last_renewed_at = now(),
         expires_at = coalesce(p_expires_at, expires_at), updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('listing_renewed', 'listing', p_id, v_uid, jsonb_build_object('status', 'pending_review'),
          jsonb_build_object('status', 'active'), 'paid renewal, content unchanged');
  RETURN true;
END
$function$;

-- 7. T-7d and T-1d reminders ------------------------------------------------------------------------------------------------------
-- A listing is reminded once per expiry date: the marker holds the `expires_at` it was last reminded for, so a renewal (a new date)
-- is reminded again and a second run of the cron the same day is not. Every live status counts (a paused listing's clock keeps
-- running too). The window is the day before the date, as the S2.3 cron had it; `p_days` is 7 or 1.
ALTER TABLE public.listings
  ADD COLUMN expiry_reminded_7d_for timestamptz,
  ADD COLUMN expiry_reminded_1d_for timestamptz;

CREATE OR REPLACE FUNCTION public._remind_listing_expiry(p_days integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  n integer;
BEGIN
  IF p_days NOT IN (1, 7) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  IF p_days = 7 THEN
    WITH due AS (
      UPDATE public.listings l SET expiry_reminded_7d_for = l.expires_at
       WHERE l.status IN ('active', 'paused', 'under_offer') AND l.deleted_at IS NULL
         AND l.expires_at >= now() + interval '6 days' AND l.expires_at < now() + interval '7 days'
         AND l.expiry_reminded_7d_for IS DISTINCT FROM l.expires_at
      RETURNING l.id, l.owner_id, l.title
    ), told AS (
      INSERT INTO public.job_outbox (kind, payload)
      SELECT 'notification.send', jsonb_build_object('key', 'listing.slot_expiring', 'recipient_id', d.owner_id, 'entity_id', d.id,
               'vars', jsonb_build_object('listing_title', d.title, 'days', 7))
        FROM due d
      RETURNING 1
    )
    SELECT count(*)::integer INTO n FROM due;
  ELSE
    WITH due AS (
      UPDATE public.listings l SET expiry_reminded_1d_for = l.expires_at
       WHERE l.status IN ('active', 'paused', 'under_offer') AND l.deleted_at IS NULL
         AND l.expires_at >= now() AND l.expires_at < now() + interval '1 day'
         AND l.expiry_reminded_1d_for IS DISTINCT FROM l.expires_at
      RETURNING l.id, l.owner_id, l.title
    ), told AS (
      INSERT INTO public.job_outbox (kind, payload)
      SELECT 'notification.send', jsonb_build_object('key', 'listing.slot_expiring', 'recipient_id', d.owner_id, 'entity_id', d.id,
               'vars', jsonb_build_object('listing_title', d.title, 'days', 1))
        FROM due d
      RETURNING 1
    )
    SELECT count(*)::integer INTO n FROM due;
  END IF;
  RETURN n;
END
$function$;

-- 8. grants ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  f text;
BEGIN
  -- the doors a request role may run (each checks who the caller is)
  FOREACH f IN ARRAY ARRAY[
    'public._peek_listing_slot(uuid)',
    'public._publish_renewed_listing(uuid, timestamptz)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
  -- the cron
  EXECUTE 'REVOKE ALL ON FUNCTION public._remind_listing_expiry(integer) FROM PUBLIC, anon, authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public._remind_listing_expiry(integer) TO service_role';
  -- called only from other doors
  FOREACH f IN ARRAY ARRAY[
    'public._next_entitlement(uuid, public."EntitlementKind", public."ListingCategory", public."ListingPurpose")',
    'public._attach_order_listings(uuid, uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END
$$;
