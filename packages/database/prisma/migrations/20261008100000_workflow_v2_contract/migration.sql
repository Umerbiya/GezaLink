-- Stage 5, Phase 5.3 (docs/new/implementation_plan/stage-5.md): the contract migration.
--
-- Drops every legacy structure the expand phases left beside the new model, and tightens the
-- constraints that were nullable during the expand. Apply it in the same release as the portal +
-- apps/api builds from this branch (they reference only the final names), after 5.2's cutover
-- migration and the 5.1 final backfill. Rehearse it on the replica first; this is not reversible
-- except from the backup, apart from `legacy_crm_archive`, which keeps every dropped row and column.
--
--   0. Preflight        refuses to run if a row would lose data that has no archive snapshot, if a
--                       NOT NULL / CHECK that is about to be added would fail, or if a retired role
--                       is still in use. Everything below is one transaction.
--   1. OfferActorRole   label rename tenant -> customer, owner -> property (no row rewrite).
--                       RPC OUTPUT keeps 'tenant' / 'owner' (see below), through two tiny helpers.
--   2. Functions        the compat RPCs (Stage 4.3 gate) and the legacy functions nothing calls.
--   3. offers           tenant_id, assigned_advisor_id, lead_id, legacy status dropped; status_v2 -> status.
--   4. showing_requests client_id, lead_id, assigned_subcity_admin_id, assigned_broker_id,
--                       owner_confirmed, legacy status/outcome dropped; v2 -> canonical;
--                       assigned_rep_id -> executor_id; three CHECKs.
--   5. agreements / deals / lister tasks   lead_id dropped; agreements.offer_id NOT NULL.
--   6. Legacy tables and enums, UserRole rebuilt without call_center_agent / direct_owner.
--   7. Guard triggers and indexes re-created on the canonical column names; RLS policies re-pointed
--      at customers.profile_id.
--   8. Function bodies  every function that named a dropped column / type / label, re-created from
--                       the replica's own definition with the renames applied (plpgsql resolves names
--                       at run time: a rename that skipped one would pass here and fail on first call).
--
-- Deliberate deviations from the plan text (runbook.md § Phase 5.3 has the reasoning):
--   * RPC output keeps 'tenant' / 'owner' for viewer_role / actor_role / last_actor_role. The 1.1.0
--     mobile builds that are the forced-update floor read exactly those strings; emitting the new
--     labels would break every shipped build. Drop `_offer_actor_label` at the next floor raise.
--   * get_my_appointments / get_broker_showing / list_broker_slots still emit the JSON keys
--     `status_v2` / `outcome_v2` (aliases of the canonical columns) because 1.1.0 reads them first.
--   * `active_leads` on the broker listing card becomes `open_offers` (open offers on the listing).
--     1.1.0 builds hide the line when the key is absent.
--   * `audit_logs` is not touched (the legacy AuditAction values stay in the enum).
--   * `legacy_record_map` and `legacy_crm_archive` are permanent and are not dropped.

-- ---------------------------------------------------------------------------
-- 0. Preflight
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  n bigint;
  t text;
BEGIN
  SELECT count(*) INTO n FROM public.profiles WHERE role::text IN ('call_center_agent', 'direct_owner');
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % profiles still hold a retired role (apply 5.2 first)', n; END IF;
  SELECT count(*) INTO n FROM public.agreement_events WHERE actor_role::text IN ('call_center_agent', 'direct_owner');
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % agreement_events rows carry a retired role', n; END IF;

  SELECT count(*) INTO n FROM public.offers WHERE customer_id IS NULL OR requirement_id IS NULL OR status_v2 IS NULL;
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % offers lack a customer / requirement / v2 state (re-run the 5.1 backfill)', n; END IF;
  SELECT count(*) INTO n FROM public.showing_requests WHERE customer_id IS NULL OR requirement_id IS NULL OR status_v2 IS NULL;
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % showings lack a customer / requirement / v2 state (re-run the 5.1 backfill)', n; END IF;
  SELECT count(*) INTO n FROM public.agreements WHERE offer_id IS NULL;
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % agreements have no offer', n; END IF;
  SELECT count(*) INTO n FROM public.lister_verification_tasks WHERE lead_id IS NOT NULL AND requirement_id IS NULL;
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % lister tasks are still lead-only', n; END IF;
  SELECT count(*) INTO n FROM public.listing_transactions WHERE offer_id IS NULL AND closed_at >= '2026-10-03 16:00:00+00';
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % post-Stage-2 deals have no offer', n; END IF;

  -- The three showing CHECKs this migration adds.
  SELECT count(*) INTO n FROM public.showing_requests
   WHERE (status_v2 IN ('confirmed', 'in_progress', 'completed', 'no_show') AND (assigned_rep_id IS NULL OR scheduled_at IS NULL))
      OR (status_v2 = 'cancelled' AND cancel_reason IS NULL)
      OR (status_v2 IN ('in_progress', 'completed', 'no_show') AND executed_by_id IS NULL);
  IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % showings would violate the new executor / cancel_reason / executed_by CHECKs', n; END IF;

  -- Nothing may be dropped that the archive does not hold.
  FOREACH t IN ARRAY ARRAY['leads', 'contact_attempts', 'property_requests', 'callbacks', 'offer_advisor_actions',
                           'lead_submission_log', 'customer_identities', 'customer_contact_points'] LOOP
    EXECUTE format(
      'SELECT count(*) FROM public.%I x WHERE x.id NOT IN (SELECT source_id FROM public.legacy_crm_archive WHERE source_table = %L)', t, t)
      INTO n;
    IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % rows of % have no legacy_crm_archive snapshot', n, t; END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['offers', 'showing_requests', 'agreements', 'listing_transactions', 'lister_verification_tasks'] LOOP
    EXECUTE format(
      'SELECT count(*) FROM public.%I x WHERE x.id NOT IN (SELECT source_id FROM public.legacy_crm_archive WHERE source_table = %L)', t, t || '.legacy_columns')
      INTO n;
    IF n > 0 THEN RAISE EXCEPTION '5.3 preflight: % rows of % have no dropped-column snapshot', n, t; END IF;
  END LOOP;

  -- Not fatal: an agreement photographed through the 3-arg overload has no bound code, and with that
  -- overload gone close_broker_deal_v2 answers code_not_bound for it. Re-photograph it with its serial.
  SELECT count(*) INTO n FROM public.agreements a
   WHERE a.status = 'photo_uploaded' AND a.transaction_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.agreement_codes c WHERE c.agreement_id = a.id);
  IF n > 0 THEN
    RAISE WARNING '5.3 preflight: % photographed agreement(s) have no bound code and cannot be closed until re-photographed with a serial', n;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. OfferActorRole labels + the two output/input helpers
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'OfferActorRole' AND e.enumlabel = 'tenant') THEN
    ALTER TYPE public."OfferActorRole" RENAME VALUE 'tenant' TO 'customer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
              WHERE t.typname = 'OfferActorRole' AND e.enumlabel = 'owner') THEN
    ALTER TYPE public."OfferActorRole" RENAME VALUE 'owner' TO 'property';
  END IF;
END
$$;

-- 'tenant' / 'owner' (what _offer_party and the portal's p_on_behalf_of speak) -> the enum.
CREATE OR REPLACE FUNCTION public._offer_actor_role(p_side text)
 RETURNS "OfferActorRole"
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT (CASE p_side
            WHEN 'tenant'   THEN 'customer'
            WHEN 'customer' THEN 'customer'
            WHEN 'owner'    THEN 'property'
            WHEN 'property' THEN 'property'
          END)::public."OfferActorRole"
$function$;

-- The enum -> the 'tenant' / 'owner' strings the shipped mobile builds read.
CREATE OR REPLACE FUNCTION public._offer_actor_label(p_role "OfferActorRole")
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT CASE p_role WHEN 'customer' THEN 'tenant' WHEN 'property' THEN 'owner' END
$function$;

-- RLS cannot read customers (authenticated has no grant), so the participant test goes through this.
CREATE OR REPLACE FUNCTION public._is_my_customer(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = p_customer AND c.profile_id = auth.uid())
$function$;

-- ---------------------------------------------------------------------------
-- 2. Functions that go (Stage 4.3 gate passed; nothing else calls them)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_contact_attempt(uuid, text, text);
DROP FUNCTION IF EXISTS public.close_broker_deal(uuid, jsonb);
DROP FUNCTION IF EXISTS public.register_agreement_photo(uuid, text, text);          -- 3-arg overload; the 4-arg form stays
DROP FUNCTION IF EXISTS public.list_deal_payment_accounts(uuid);                    -- lead-keyed twin of ..._v2
DROP FUNCTION IF EXISTS public.get_deal_commission_preview(uuid, numeric, text);    -- lead-keyed twin of ..._v2
DROP FUNCTION IF EXISTS public.get_my_applications();                               -- lead feed, no caller since 2026-07-23
DROP FUNCTION IF EXISTS public._attach_or_create_offer_lead(uuid);
DROP FUNCTION IF EXISTS public.resolve_offer_advisor(uuid, uuid);
DROP FUNCTION IF EXISTS public.adopt_guest_activity();
DROP FUNCTION IF EXISTS public.expire_contact_attempts();
DROP FUNCTION IF EXISTS public._require_call_center_agent();
DROP FUNCTION IF EXISTS public.fn_offer_legacy_status() CASCADE;   -- takes trg_offer_legacy_status with it
DROP FUNCTION IF EXISTS public._offer_legacy_status("OfferStatusV2", timestamptz, "OfferCloseReason");

-- ---------------------------------------------------------------------------
-- 3. Policies and guard triggers that name columns about to move
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS offers_participant_select ON public.offers;
DROP POLICY IF EXISTS offer_events_participant_select ON public.offer_events;
DROP TRIGGER IF EXISTS trg_offer_transition_guard ON public.offers;
DROP TRIGGER IF EXISTS trg_showing_transition_guard ON public.showing_requests;

-- ---------------------------------------------------------------------------
-- 4. offers
-- ---------------------------------------------------------------------------
ALTER TABLE public.offers
  DROP COLUMN tenant_id,
  DROP COLUMN assigned_advisor_id,
  DROP COLUMN lead_id,
  DROP COLUMN status;                       -- takes its indexes, incl. offers_one_active_per_tenant_listing_idx
DROP TYPE public."OfferStatus";
ALTER TYPE public."OfferStatusV2" RENAME TO "OfferStatus";
ALTER TABLE public.offers RENAME COLUMN status_v2 TO status;
ALTER TABLE public.offers
  ALTER COLUMN customer_id SET NOT NULL,
  ALTER COLUMN requirement_id SET NOT NULL,
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'submitted';
CREATE INDEX offers_listing_id_status_idx ON public.offers (listing_id, status);
CREATE INDEX offers_customer_id_status_idx ON public.offers (customer_id, status);

-- ---------------------------------------------------------------------------
-- 5. showing_requests
-- ---------------------------------------------------------------------------
ALTER TABLE public.showing_requests
  DROP COLUMN client_id,
  DROP COLUMN lead_id,
  DROP COLUMN assigned_subcity_admin_id,
  DROP COLUMN assigned_broker_id,
  DROP COLUMN owner_confirmed,
  DROP COLUMN status,
  DROP COLUMN outcome;
DROP TYPE public."ShowingStatus";
DROP TYPE public."ShowingOutcome";
ALTER TYPE public."ShowingStatusV2" RENAME TO "ShowingStatus";
ALTER TYPE public."ShowingOutcomeV2" RENAME TO "ShowingOutcome";
ALTER TABLE public.showing_requests RENAME COLUMN status_v2 TO status;
ALTER TABLE public.showing_requests RENAME COLUMN outcome_v2 TO outcome;
ALTER TABLE public.showing_requests RENAME COLUMN assigned_rep_id TO executor_id;
ALTER TABLE public.showing_requests RENAME CONSTRAINT fk_showing_rep TO fk_showing_executor;
ALTER TABLE public.showing_requests
  ALTER COLUMN customer_id SET NOT NULL,
  ALTER COLUMN requirement_id SET NOT NULL,
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN status SET DEFAULT 'requested';
CREATE INDEX showing_requests_listing_id_status_idx ON public.showing_requests (listing_id, status);
CREATE INDEX showing_requests_executor_id_status_idx ON public.showing_requests (executor_id, status);

ALTER TABLE public.showing_requests ADD CONSTRAINT ck_showing_scheduled_has_executor
  CHECK (status NOT IN ('confirmed', 'in_progress', 'completed', 'no_show') OR (executor_id IS NOT NULL AND scheduled_at IS NOT NULL));
ALTER TABLE public.showing_requests ADD CONSTRAINT ck_showing_cancel_reason
  CHECK (status <> 'cancelled' OR cancel_reason IS NOT NULL);
ALTER TABLE public.showing_requests ADD CONSTRAINT ck_showing_executed_by
  CHECK (status NOT IN ('in_progress', 'completed', 'no_show') OR executed_by_id IS NOT NULL);

-- ---------------------------------------------------------------------------
-- 6. agreements / deals / lister tasks
-- ---------------------------------------------------------------------------
ALTER TABLE public.agreements DROP COLUMN lead_id;
ALTER TABLE public.agreements ALTER COLUMN offer_id SET NOT NULL;
ALTER TABLE public.listing_transactions DROP COLUMN lead_id;
ALTER TABLE public.listing_transactions VALIDATE CONSTRAINT ck_deal_offer_required;
ALTER TABLE public.lister_verification_tasks DROP COLUMN lead_id;

-- ---------------------------------------------------------------------------
-- 7. Legacy tables and enums (legacy_record_map / legacy_crm_archive are permanent)
-- ---------------------------------------------------------------------------
DROP TABLE public.leads, public.contact_attempts, public.property_requests, public.callbacks,
           public.offer_advisor_actions, public.lead_submission_log,
           public.customer_contact_points, public.customer_identities;
DROP TYPE public."LeadStatus", public."LeadSource", public."LeadClosureReason", public."ContactAttemptStatus",
          public."PropertyRequestStatus", public."CallbackReason", public."CallbackStatus", public."OfferAdvisorActionType";

-- UserRole without call_center_agent / direct_owner. The label list is read from the live enum so a
-- database whose label order differs (or that never lost direct_owner) rebuilds in its own order.
DO $$
DECLARE
  labels text;
BEGIN
  SELECT string_agg(quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder) INTO labels
    FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
   WHERE t.typname = 'UserRole' AND t.typnamespace = 'public'::regnamespace
     AND e.enumlabel NOT IN ('call_center_agent', 'direct_owner');
  ALTER TABLE public.profiles ALTER COLUMN role DROP DEFAULT;
  EXECUTE format('CREATE TYPE public."UserRole_new" AS ENUM (%s)', labels);
  ALTER TABLE public.profiles ALTER COLUMN role TYPE public."UserRole_new" USING role::text::public."UserRole_new";
  ALTER TABLE public.agreement_events ALTER COLUMN actor_role TYPE public."UserRole_new" USING actor_role::text::public."UserRole_new";
  DROP TYPE public."UserRole";
  ALTER TYPE public."UserRole_new" RENAME TO "UserRole";
  ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'tenant';
END
$$;

-- ---------------------------------------------------------------------------
-- 8. Guard triggers, re-created against the canonical column; RLS re-pointed at the customer's profile
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_offer_transition_guard
  BEFORE UPDATE OF status ON public.offers
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('offer', 'status');
CREATE TRIGGER trg_showing_transition_guard
  BEFORE UPDATE OF status ON public.showing_requests
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_guard_status_transition('showing', 'status');

CREATE POLICY offers_participant_select ON public.offers
  FOR SELECT TO authenticated
  USING (
    public._is_my_customer(customer_id)
    OR auth.uid() = (SELECT COALESCE(l.local_broker_id, l.owner_id) FROM public.listings l WHERE l.id = offers.listing_id)
  );
CREATE POLICY offer_events_participant_select ON public.offer_events
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
     WHERE o.id = offer_events.offer_id
       AND (public._is_my_customer(o.customer_id) OR auth.uid() = COALESCE(l.local_broker_id, l.owner_id))
  ));

-- ---------------------------------------------------------------------------
-- 9. Function bodies (generated from the replica's definitions; see the header)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._agreement_capturers(p_offer uuid)
 RETURNS TABLE(profile_id uuid, basis text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o record;
BEGIN
  SELECT o.id, o.status, o.backup_queued_at, o.requirement_id, o.listing_id INTO v_o
    FROM public.offers o WHERE o.id = p_offer;
  IF v_o.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' OR v_o.backup_queued_at IS NOT NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT DISTINCT x.profile_id, x.basis
    FROM (
      SELECT r.current_advisor_id AS profile_id, 'advisor'::text AS basis
        FROM public.property_requirements r WHERE r.id = v_o.requirement_id
      UNION ALL
      SELECT s.executed_by_id, 'showing_executor'
        FROM public.showing_requests s
       WHERE s.requirement_id = v_o.requirement_id AND s.listing_id = v_o.listing_id
         AND s.status = 'completed' AND s.executed_by_id IS NOT NULL
      UNION ALL
      SELECT public._designated_closer(v_o.listing_id), 'closer'
    ) x
    JOIN public.profiles p ON p.id = x.profile_id
   WHERE p.assignment_status = 'active'
     AND p.deleted_at IS NULL
     AND p.role NOT IN ('super_admin', 'intake_agent')
   ORDER BY x.basis, x.profile_id;
END
$function$
;

CREATE OR REPLACE FUNCTION public._apply_offer_response(p_offer uuid, p_role "OfferActorRole", p_action text, p_amount numeric, p_actor uuid, p_agent uuid DEFAULT NULL::uuid, p_call_record uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_o            record;
  v_awaited      public."OfferActorRole";
  v_new          public."OfferStatus";
  v_reason       public."OfferCloseReason";
  v_recipient    uuid;
  v_event_actor  uuid;
  v_name         text;
  v_rounds       integer;
  v_max_rounds   constant integer := 10;
BEGIN
  SELECT o.id, o.listing_id, o.status, o.customer_id,
         c.profile_id AS customer_profile,
         l.price, l.is_single_unit, coalesce(l.local_broker_id, l.owner_id) AS responder
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer
     FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  IF v_o.status IS NULL OR v_o.status NOT IN ('draft', 'submitted', 'countered') THEN
    RAISE EXCEPTION 'offer_closed' USING ERRCODE = 'P0001';
  END IF;
  IF v_o.status = 'draft' THEN
    RAISE EXCEPTION 'not_your_turn' USING ERRCODE = 'P0001';
  END IF;

  v_awaited := CASE v_o.status WHEN 'submitted' THEN 'property'::public."OfferActorRole"
                                  ELSE 'customer'::public."OfferActorRole" END;
  IF p_role <> v_awaited THEN RAISE EXCEPTION 'not_your_turn' USING ERRCODE = 'P0001'; END IF;

  v_recipient := CASE WHEN p_role = 'customer' THEN v_o.responder
                      ELSE v_o.customer_profile END;
  -- On behalf, the thread reads as the represented party acted ("tagged
  -- call_center"), not as the staff member.
  v_event_actor := CASE WHEN p_agent IS NULL THEN p_actor
                        WHEN p_role = 'customer' THEN v_o.customer_profile
                        ELSE v_o.responder END;

  IF p_action = 'counter' THEN
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
    IF p_amount < v_o.price * 0.5 THEN RAISE EXCEPTION 'offer_too_low' USING ERRCODE = 'P0001'; END IF;
    IF p_amount > v_o.price * 5 THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_rounds FROM public.offer_events WHERE offer_id = p_offer AND type = 'counter';
    IF v_rounds >= v_max_rounds THEN RAISE EXCEPTION 'counter_limit_reached' USING ERRCODE = 'P0001'; END IF;

    -- A counter hands the move to the other side.
    v_new := CASE WHEN p_role = 'customer' THEN 'submitted' ELSE 'countered' END;
    UPDATE public.offers
       SET current_amount = p_amount, last_actor_role = p_role, ghost_at = NULL, updated_at = now()
     WHERE id = p_offer;
    PERFORM public._transition_offer(p_offer, v_new, p_actor);

  ELSIF p_action = 'accept' THEN
    -- Tier 1: accepting neither auto-declines rivals nor hard-locks the listing.
    -- Rivals negotiate in parallel until a tenant signs (Phase 2.8).
    v_new := 'accepted';
    UPDATE public.offers
       SET last_actor_role = p_role, is_single_unit = v_o.is_single_unit, ghost_at = NULL, updated_at = now()
     WHERE id = p_offer;
    PERFORM public._transition_offer(p_offer, v_new, p_actor);
    IF v_o.is_single_unit THEN
      UPDATE public.listings SET status = 'under_offer', updated_at = now()
       WHERE id = v_o.listing_id AND status = 'active';
    END IF;

  ELSIF p_action = 'decline' THEN
    v_new := 'rejected';
    v_reason := CASE WHEN p_role = 'property' THEN 'rejected_by_property' ELSE 'rejected_by_customer' END;
    UPDATE public.offers
       SET last_actor_role = p_role, ghost_at = NULL, updated_at = now()
     WHERE id = p_offer;
    PERFORM public._transition_offer(p_offer, v_new, p_actor, v_reason);

  ELSE
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
  VALUES (p_offer, v_event_actor, p_role, p_action::public."OfferEventType",
          CASE WHEN p_action = 'counter' THEN p_amount END,
          CASE WHEN p_agent IS NULL THEN 'self' ELSE 'call_center' END::public."OfferActorType",
          p_agent, p_call_record);

  SELECT full_name INTO v_name FROM public.profiles WHERE id = v_event_actor;
  IF v_recipient IS NOT NULL THEN
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (
    v_recipient, 'offer_' || p_action,
    jsonb_build_object('offer_id', p_offer, 'listing_id', v_o.listing_id, 'amount', p_amount),
    CASE p_action WHEN 'accept' THEN 'Offer accepted' WHEN 'decline' THEN 'Offer declined' ELSE 'New counter-offer' END,
    CASE p_action
      WHEN 'counter' THEN coalesce(v_name, 'The other party') || ' countered at ' || to_char(p_amount, 'FM999,999,999') || ' ETB'
      WHEN 'accept'  THEN coalesce(v_name, 'The other party') || ' accepted the offer'
      ELSE                coalesce(v_name, 'The other party') || ' declined the offer'
    END,
    '/offers/' || p_offer);
  END IF;

  -- The advisor follows the negotiation; the actor and the notified party are skipped.
  PERFORM public._notify_offer_advisor(
    p_offer, 'offer_' || p_action || '_advisor',
    CASE p_action WHEN 'accept' THEN 'Offer accepted' WHEN 'decline' THEN 'Offer declined' ELSE 'New counter-offer' END,
    'An offer on your customer''s requirement was ' || CASE p_action WHEN 'counter' THEN 'countered' WHEN 'accept' THEN 'accepted' ELSE 'declined' END || '.',
    ARRAY[p_actor, p_agent, v_recipient]);

  RETURN jsonb_build_object(
    'state', v_new::text,
    'recipient_id', v_recipient);
END
$function$
;

CREATE OR REPLACE FUNCTION public._assign_showing_executor(p_showing uuid, p_executor uuid, p_actor uuid, p_slot_start timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_s      record;
  v_slot   record;
  v_start  timestamptz;
  v_end    timestamptz;
  v_title  text;
BEGIN
  IF p_executor IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT s.id, s.status, s.executor_id, s.requirement_id, s.listing_id, s.scheduled_at
    INTO v_s
    FROM public.showing_requests s WHERE s.id = p_showing FOR UPDATE;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Same "started" test as trg_showing_executor_rules.
  IF v_s.status::text NOT IN ('requested', 'confirmed') THEN
    RAISE EXCEPTION 'executor_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', p_showing);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public._executor_candidates(v_s.requirement_id, v_s.listing_id) c
                  WHERE c.profile_id = p_executor) THEN
    RAISE EXCEPTION 'executor_not_eligible' USING ERRCODE = 'P0001', DETAIL = format('profile %s', p_executor);
  END IF;

  -- The slot: moved to the new executor's calendar (and time, if given).
  SELECT cs.id, cs.start_at, cs.end_at INTO v_slot
    FROM public.calendar_slots cs WHERE cs.showing_request_id = p_showing FOR UPDATE;
  v_start := coalesce(p_slot_start, v_slot.start_at, v_s.scheduled_at);
  IF v_start IS NOT NULL THEN
    v_end := v_start + coalesce(v_slot.end_at - v_slot.start_at, interval '3 hours');
    BEGIN
      IF v_slot.id IS NOT NULL THEN
        UPDATE public.calendar_slots
           SET owner_id = p_executor, start_at = v_start, end_at = v_end, updated_at = now()
         WHERE id = v_slot.id;
      ELSE
        INSERT INTO public.calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
        VALUES (p_executor, 'showing_scheduled', v_start, v_end, p_showing);
      END IF;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'slot_taken' USING ERRCODE = 'P0003';
    END;
  END IF;

  IF v_s.executor_id IS NOT DISTINCT FROM p_executor
     AND v_start IS NOT DISTINCT FROM v_s.scheduled_at THEN
    RETURN;
  END IF;

  -- gezalink.actor feeds trg_showing_executor_audit; reset after the UPDATE.
  PERFORM set_config('gezalink.actor', coalesce(p_actor::text, ''), true);
  UPDATE public.showing_requests
     SET executor_id           = p_executor,
         scheduled_at              = coalesce(v_start, scheduled_at),
         updated_at                = now()
   WHERE id = p_showing;
  PERFORM set_config('gezalink.actor', '', true);

  IF v_s.executor_id IS DISTINCT FROM p_executor THEN
    SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
    IF p_executor IS DISTINCT FROM p_actor THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (p_executor, 'showing_executor_assigned', jsonb_build_object('showing_id', p_showing),
              'Showing assigned to you',
              'You are now the representative for the showing of "' || coalesce(v_title, 'a property') || '".',
              NULL);
    END IF;
    IF v_s.executor_id IS NOT NULL AND v_s.executor_id IS DISTINCT FROM p_actor THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_s.executor_id, 'showing_executor_removed', jsonb_build_object('showing_id', p_showing),
              'Showing reassigned',
              'The showing of "' || coalesce(v_title, 'a property') || '" was reassigned to someone else.',
              NULL);
    END IF;
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._bind_agreement_code(p_agreement uuid, p_serial text, p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_a    record;
  v_code record;
  v_role public."UserRole";
BEGIN
  IF p_actor IS NULL OR nullif(btrim(coalesce(p_serial, '')), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT a.id, a.status, a.offer_id, a.filled_by_id INTO v_a
    FROM public.agreements a WHERE a.id = p_agreement FOR UPDATE;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_a.offer_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.offers o
        WHERE o.id = v_a.offer_id AND o.status = 'accepted' AND o.backup_queued_at IS NULL) THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;
  IF v_a.status <> 'photo_uploaded' THEN
    RAISE EXCEPTION 'agreement_not_ready' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.id, c.status, c.allocated_to_id, c.agreement_id INTO v_code
    FROM public.agreement_codes c WHERE c.serial_number = btrim(p_serial) FOR UPDATE;
  IF v_code.id IS NULL THEN
    RAISE EXCEPTION 'unknown_code' USING ERRCODE = 'P0006';
  END IF;
  IF v_code.status = 'voided' THEN
    RAISE EXCEPTION 'code_voided' USING ERRCODE = 'P0007';
  END IF;
  IF v_code.status = 'bound_to_agreement' AND v_code.agreement_id = p_agreement THEN
    RETURN v_code.id;  -- idempotent re-bind of the same form
  END IF;
  IF v_code.status IN ('consumed_on_deal', 'bound_to_agreement') THEN
    RAISE EXCEPTION 'code_already_consumed' USING ERRCODE = 'P0008';
  END IF;
  IF v_code.allocated_to_id IS NULL OR v_code.allocated_to_id IS DISTINCT FROM v_a.filled_by_id THEN
    RAISE EXCEPTION 'wrong_owner' USING ERRCODE = 'P0009';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agreement_codes c WHERE c.agreement_id = p_agreement) THEN
    RAISE EXCEPTION 'agreement_already_bound' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.agreement_codes
     SET status = 'bound_to_agreement', agreement_id = p_agreement, bound_at = now(), bound_by_id = p_actor
   WHERE id = v_code.id;

  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = p_actor;
  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (p_agreement, p_actor, v_role, 'code_bound', now());

  RETURN v_code.id;
END
$function$
;

CREATE OR REPLACE FUNCTION public._cancel_showing(p_showing uuid, p_reason "ShowingCancelReason", p_actor uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_s       record;
  v_title   text;
  v_advisor uuid;
BEGIN
  SELECT s.id, s.status, s.listing_id, s.executor_id, s.requirement_id, c.profile_id AS customer_profile
    INTO v_s FROM public.showing_requests s
    LEFT JOIN public.customers c ON c.id = s.customer_id
   WHERE s.id = p_showing FOR UPDATE OF s;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_s.status IS NULL OR v_s.status NOT IN ('requested', 'confirmed', 'in_progress') THEN
    RAISE EXCEPTION 'showing_not_cancellable' USING ERRCODE = 'P0001',
      DETAIL = format('showing %s is %s', p_showing, coalesce(v_s.status::text, 'unmapped'));
  END IF;

  -- Also deletes the calendar slot (_transition_showing, cancelled / no_show).
  PERFORM public._transition_showing(p_showing, 'cancelled', p_actor, p_reason);
  UPDATE public.showing_requests
     SET updated_at  = now(),
         last_client_interaction_at = CASE WHEN p_reason = 'customer_cancelled' THEN now()
                                           ELSE last_client_interaction_at END
   WHERE id = p_showing;

  IF p_reason = 'owner_cancelled' THEN
    UPDATE public.listings SET last_verified_at = NULL WHERE id = v_s.listing_id;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'showing_request', p_showing, p_actor,
          jsonb_build_object('status', v_s.status),
          jsonb_build_object('status', 'cancelled', 'cancel_reason', p_reason),
          coalesce(nullif(btrim(p_note), ''), 'Showing cancelled (' || p_reason || ')'));

  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
  SELECT r.current_advisor_id INTO v_advisor
    FROM public.property_requirements r WHERE r.id = v_s.requirement_id;

  -- The executor and the requirement's advisor hear about it unless they did it.
  IF v_s.executor_id IS NOT NULL AND v_s.executor_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.executor_id, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'The showing of "' || coalesce(v_title, 'a property') || '" was cancelled.', NULL);
  END IF;
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM p_actor
     AND v_advisor IS DISTINCT FROM v_s.executor_id THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'A showing of "' || coalesce(v_title, 'a property') || '" for your customer was cancelled ('
              || replace(p_reason::text, '_', ' ') || ').', NULL);
  END IF;
  -- The customer, when someone else cancelled.
  IF p_reason <> 'customer_cancelled' AND v_s.customer_profile IS NOT NULL
     AND v_s.customer_profile IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.customer_profile, 'showing_cancelled', jsonb_build_object('showing_id', p_showing, 'reason', p_reason),
            'Showing cancelled',
            'Your showing of "' || coalesce(v_title, 'the property') || '" was cancelled. Your advisor will be in touch.',
            '/applications');
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._expire_stale_requirements(p_active_days integer, p_abandon_days integer)
 RETURNS TABLE(requirement_id uuid, stage text, ok boolean, error text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_active_cut  timestamptz := now() - make_interval(days => greatest(p_active_days, 1));
  v_abandon_cut timestamptz := now() - make_interval(days => greatest(p_abandon_days, 1));
BEGIN
  FOR r IN
    SELECT pr.id, pr.status, pr.current_advisor_id, pr.primary_sub_city_id, pr.city_id,
           CASE WHEN pr.status IN ('active', 'paused') THEN 'active' ELSE 'intake' END AS stage
      FROM public.property_requirements pr
     WHERE (
             (pr.status IN ('active', 'paused') AND pr.last_activity_at < v_active_cut)
          OR (pr.status IN ('new', 'qualifying') AND pr.created_at < v_abandon_cut AND pr.last_activity_at < v_abandon_cut)
           )
       -- Anything in flight keeps it alive: an accepted offer is an arrangement
       -- about to become a deal, and a showing is a visit someone is attending.
       AND NOT EXISTS (SELECT 1 FROM public.offers o
                        WHERE o.requirement_id = pr.id
                          AND o.status IN ('draft', 'submitted', 'countered', 'accepted'))
       AND NOT EXISTS (SELECT 1 FROM public.showing_requests s
                        WHERE s.requirement_id = pr.id
                          AND s.status IN ('requested', 'confirmed', 'in_progress'))
     ORDER BY pr.last_activity_at
  LOOP
    BEGIN
      PERFORM public._transition_requirement(r.id, 'expired', NULL);

      IF r.current_advisor_id IS NOT NULL THEN
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        VALUES (r.current_advisor_id, 'requirement_expired',
                jsonb_build_object('requirement_id', r.id, 'stage', r.stage),
                'Customer search expired',
                'A customer search with no activity was closed automatically. Reopen it from the customer''s page if they are still looking.',
                '/admin/requirements/' || r.id);
      ELSE
        -- No advisor yet: tell the intake desk for the requirement's place.
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        SELECT p.id, 'requirement_expired',
               jsonb_build_object('requirement_id', r.id, 'stage', r.stage),
               'Intake request expired',
               'An intake request nobody picked up was closed automatically.',
               '/admin/requirements/' || r.id
          FROM public.subcity_admin_profiles sa
          JOIN public.profiles p ON p.id = sa.id
         WHERE sa.assigned_sub_city_id = r.primary_sub_city_id AND sa.assignment_status = 'active';
      END IF;

      requirement_id := r.id; stage := r.stage; ok := true; error := NULL;
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      -- One bad row must not block the batch; the failure is reported to the caller.
      requirement_id := r.id; stage := r.stage; ok := false; error := SQLERRM;
      RETURN NEXT;
    END;
  END LOOP;
END
$function$
;

CREATE OR REPLACE FUNCTION public._listing_unavailable_cascade(p_listing uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r       record;
  v_title text;
  v_reqs  uuid[] := ARRAY[]::uuid[];
BEGIN
  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = p_listing;

  -- Shortlist rows -> unavailable. A customer's own `rejected` is a fact about the
  -- customer's taste and stays.
  FOR r IN
    UPDATE public.requirement_listings rl
       SET status = 'unavailable', updated_at = now()
     WHERE rl.listing_id = p_listing AND rl.status IN ('suggested', 'interested')
    RETURNING rl.requirement_id
  LOOP
    v_reqs := v_reqs || r.requirement_id;
  END LOOP;

  -- Open offers -> rejected(listing_unavailable).
  FOR r IN
    SELECT o.id, o.requirement_id
      FROM public.offers o
     WHERE o.listing_id = p_listing AND o.status IN ('draft', 'submitted', 'countered')
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'rejected', p_actor, 'listing_unavailable');
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
  END LOOP;

  -- Unstarted showings -> cancelled(listing_unavailable); the slot is released by
  -- _transition_showing. An in-progress visit is left to finish: the executor is
  -- standing in the property, and completing it is how the outcome gets recorded.
  FOR r IN
    SELECT s.id, s.requirement_id
      FROM public.showing_requests s
     WHERE s.listing_id = p_listing AND s.status IN ('requested', 'confirmed')
     ORDER BY s.created_at
  LOOP
    PERFORM public._transition_showing(r.id, 'cancelled', p_actor, 'listing_unavailable');
    IF r.requirement_id IS NOT NULL THEN
      v_reqs := v_reqs || r.requirement_id;
    END IF;
  END LOOP;

  -- Tell each affected LIVE requirement's advisor, once. The requirement itself is
  -- never moved: "the property disappears" is an edge case of a request, not its end.
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  SELECT pr.current_advisor_id, 'listing_unavailable_advisor',
         jsonb_build_object('listing_id', p_listing, 'requirement_id', pr.id),
         'Property no longer available',
         '"' || coalesce(v_title, 'A property') || '" is no longer available. Offers and showings on it were closed; the customer''s search is still open.',
         '/admin/requirements/' || pr.id
    FROM public.property_requirements pr
   WHERE pr.id = ANY (v_reqs)
     AND pr.current_advisor_id IS NOT NULL
     AND pr.status IN ('new', 'qualifying', 'active', 'paused');
END
$function$
;

CREATE OR REPLACE FUNCTION public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor     uuid;
  v_role      public."UserRole";
  v_agreement record;
  v_next      public."AgreementStatus";
  v_event     public."AgreementEventType";
  v_listing   record;
  v_winner    uuid;
BEGIN
  IF p_which NOT IN ('tenant', 'owner') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  v_actor := public._require_agreement_capturer(
    p_agreement_id, CASE WHEN p_which = 'tenant' THEN 'tenant_signed' ELSE 'owner_signed' END);
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = v_actor;
  SELECT * INTO v_agreement FROM public.agreements WHERE id = p_agreement_id FOR UPDATE;

  IF p_which = 'tenant' THEN
    IF v_agreement.status <> 'filled' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001'; END IF;
    v_next := 'tenant_signed'; v_event := 'tenant_signed';
    UPDATE public.agreements
       SET status = v_next, tenant_signed_at = p_occurred_at, updated_at = now()
     WHERE id = p_agreement_id;
  ELSE
    IF v_agreement.status <> 'tenant_signed' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE = 'P0001'; END IF;
    v_next := 'owner_signed'; v_event := 'owner_signed';
    UPDATE public.agreements
       SET status = v_next, owner_signed_at = p_occurred_at, updated_at = now()
     WHERE id = p_agreement_id;
  END IF;

  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (p_agreement_id, v_actor, v_role, v_event, p_occurred_at);

  -- §6 Tier 2 (tenant signature only).
  IF p_which = 'tenant' THEN
    -- Serialize concurrent signatures on the same listing.
    SELECT l.id, l.is_single_unit, l.status INTO v_listing
      FROM public.listings l WHERE l.id = v_agreement.listing_id FOR UPDATE;

    IF v_listing.is_single_unit THEN
      IF v_listing.status = 'reserved' THEN
        -- Tie-break: record a conflict against the current reserve holder.
        SELECT a.id INTO v_winner
          FROM public.agreements a
         WHERE a.listing_id = v_agreement.listing_id AND a.id <> p_agreement_id
           AND a.status IN ('tenant_signed', 'owner_signed', 'photo_uploaded', 'verified')
         ORDER BY a.tenant_signed_at ASC NULLS LAST LIMIT 1;
        IF v_winner IS NOT NULL THEN
          INSERT INTO public.reservation_conflicts (listing_id, winning_agreement_id, losing_agreement_id)
          VALUES (v_agreement.listing_id, v_winner, p_agreement_id);
        END IF;
      ELSE
        -- First signer wins the hard reserve (72h TTL).
        UPDATE public.listings
           SET status = 'reserved',
               reserved_at = p_occurred_at,
               reserved_deadline_at = p_occurred_at + interval '72 hours',
               reservation_extension_used = false,
               updated_at = now()
         WHERE id = v_agreement.listing_id;

        -- Every OTHER live offer on the listing is suspended as a backup. The winner
        -- is the agreement's own offer, exactly.
        UPDATE public.offers
           SET backup_queued_at = p_occurred_at
         WHERE listing_id = v_agreement.listing_id AND backup_queued_at IS NULL
           AND status IN ('accepted', 'submitted', 'countered')
           AND id <> v_agreement.offer_id;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('id', p_agreement_id, 'status', v_next);
END
$function$
;

CREATE OR REPLACE FUNCTION public._offer_party(p_offer uuid, p_uid uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_responder uuid;
  v_profile   uuid;
BEGIN
  IF p_uid IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(l.local_broker_id, l.owner_id), c.profile_id
    INTO v_responder, v_profile
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_uid = v_responder THEN RETURN 'owner'; END IF;
  IF p_uid = v_profile THEN RETURN 'tenant'; END IF;
  RETURN NULL;
END
$function$
;

CREATE OR REPLACE FUNCTION public._require_agreement_capturer(p_agreement uuid, p_step text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_a   record;
  v_ok  boolean;
BEGIN
  IF p_step NOT IN ('create', 'edit', 'tenant_signed', 'owner_signed', 'photo') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT a.id, a.offer_id, a.filled_by_id, a.listing_id INTO v_a
    FROM public.agreements a WHERE a.id = p_agreement;
  IF v_a.id IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_uid IS NULL OR NOT public._profile_active(v_uid) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  IF v_a.offer_id IS NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  IF p_step = 'create' THEN
    -- raises offer_not_accepted itself
    v_ok := EXISTS (SELECT 1 FROM public._agreement_capturers(v_a.offer_id) c WHERE c.profile_id = v_uid);
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.offers o
                    WHERE o.id = v_a.offer_id AND o.status = 'accepted' AND o.backup_queued_at IS NULL) THEN
      RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
    END IF;
    IF p_step IN ('edit', 'tenant_signed') THEN
      v_ok := v_uid = v_a.filled_by_id;
    ELSE
      v_ok := v_uid = v_a.filled_by_id OR v_uid = public._designated_closer(v_a.listing_id);
    END IF;
  END IF;

  IF NOT coalesce(v_ok, false) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_uid;
END
$function$
;

CREATE OR REPLACE FUNCTION public._require_showing_executor(p_showing uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL AND EXISTS (
       SELECT 1
         FROM public.showing_requests s
         JOIN public.profiles p ON p.id = s.executor_id
        WHERE s.id = p_showing
          AND s.executor_id = v_uid
          AND p.role IN ('advisor', 'local_broker', 'subcity_admin', 'city_admin')
          AND p.assignment_status = 'active'
          AND p.deleted_at IS NULL) THEN
    RETURN v_uid;
  END IF;
  RAISE EXCEPTION 'not_executor' USING ERRCODE = 'P0001';
END
$function$
;

CREATE OR REPLACE FUNCTION public._requirement_terminal_cascade(p_requirement uuid, p_to "RequirementStatus", p_deal uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_deal_offer uuid;
  r            record;
  b            record;
  v_title      text;
  v_customer_profile uuid;
BEGIN
  IF p_deal IS NOT NULL THEN
    SELECT t.offer_id INTO v_deal_offer FROM public.listing_transactions t WHERE t.id = p_deal;
  END IF;

  -- Blocking conditions first, before anything moves.
  IF EXISTS (SELECT 1 FROM public.showing_requests s
              WHERE s.requirement_id = p_requirement AND s.status = 'in_progress') THEN
    RAISE EXCEPTION 'showing_in_progress' USING ERRCODE = 'P0001';
  END IF;
  IF p_to IN ('cancelled', 'expired') AND EXISTS (
       SELECT 1 FROM public.offers o
         JOIN public.agreements a ON a.offer_id = o.id
        WHERE o.requirement_id = p_requirement AND o.status = 'accepted'
          AND a.status IN ('tenant_signed', 'owner_signed', 'photo_uploaded', 'verified')) THEN
    RAISE EXCEPTION 'requirement_has_signed_agreement' USING ERRCODE = 'P0001';
  END IF;

  SELECT c.profile_id INTO v_customer_profile
    FROM public.property_requirements pr JOIN public.customers c ON c.id = pr.customer_id
   WHERE pr.id = p_requirement;

  -- Open offers -> withdrawn(requirement_closed); the property side is told.
  FOR r IN
    SELECT o.id, o.listing_id, coalesce(l.local_broker_id, l.owner_id) AS responder
      FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
     WHERE o.requirement_id = p_requirement AND o.status IN ('draft', 'submitted', 'countered')
     ORDER BY o.created_at
  LOOP
    PERFORM public._transition_offer(r.id, 'withdrawn', p_actor, 'requirement_closed');
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.responder, 'offer_withdrawn', jsonb_build_object('offer_id', r.id, 'listing_id', r.listing_id),
            'Offer withdrawn', 'A customer''s search closed, so their offer was withdrawn.', '/offers/' || r.id);
  END LOOP;

  -- Accepted offers other than the deal's -> fell_through, with the
  -- report_fall_through listing reopen (B3 guard: only the reserve holder reopens).
  FOR r IN
    SELECT o.id, o.listing_id, o.backup_queued_at, l.is_single_unit, l.status AS listing_status, l.title,
           coalesce(l.local_broker_id, l.owner_id) AS responder
      FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
     WHERE o.requirement_id = p_requirement AND o.status = 'accepted'
       AND o.id IS DISTINCT FROM v_deal_offer
     ORDER BY o.created_at
       FOR UPDATE OF l
  LOOP
    PERFORM public._transition_offer(r.id, 'fell_through', p_actor);

    IF r.is_single_unit AND r.backup_queued_at IS NULL THEN
      IF r.listing_status = 'reserved' THEN
        UPDATE public.listings
           SET status = 'active', reserved_at = NULL, reserved_deadline_at = NULL,
               reservation_extension_used = false, updated_at = now()
         WHERE id = r.listing_id AND status = 'reserved';
        FOR b IN
          SELECT o2.id, c2.profile_id AS recipient
            FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
           WHERE o2.listing_id = r.listing_id AND o2.backup_queued_at IS NOT NULL
        LOOP
          UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = b.id;
          INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
          VALUES (b.recipient, 'reservation_lapsed', jsonb_build_object('offer_id', b.id, 'listing_id', r.listing_id),
                  'Listing available again',
                  'A reservation on a listing you offered on fell through — the listing is open again and your offer is active.',
                  '/offers/' || b.id);
        END LOOP;
      ELSIF r.listing_status = 'under_offer' AND NOT EXISTS (
              SELECT 1 FROM public.offers o3
               WHERE o3.listing_id = r.listing_id AND o3.id <> r.id AND o3.status = 'accepted') THEN
        UPDATE public.listings SET status = 'active', updated_at = now()
         WHERE id = r.listing_id AND status = 'under_offer';
      END IF;
    END IF;

    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.responder, 'offer_fell_through', jsonb_build_object('offer_id', r.id, 'listing_id', r.listing_id),
            'Arrangement fell through',
            'The customer''s search closed, so their accepted offer on "' || coalesce(r.title, 'a listing')
              || '" fell through — this is not a rejection of your terms.',
            '/offers/' || r.id);
  END LOOP;

  -- Showings not yet started -> cancelled(requirement_closed); slot released by
  -- _transition_showing; executor and customer told.
  FOR r IN
    SELECT s.id, s.executor_id, l.title
      FROM public.showing_requests s JOIN public.listings l ON l.id = s.listing_id
     WHERE s.requirement_id = p_requirement AND s.status IN ('requested', 'confirmed')
     ORDER BY s.created_at
  LOOP
    PERFORM public._transition_showing(r.id, 'cancelled', p_actor, 'requirement_closed');
    IF r.executor_id IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (r.executor_id, 'showing_cancelled_rep', jsonb_build_object('showing_id', r.id),
              'Showing cancelled',
              'The showing for "' || coalesce(r.title, 'the property') || '" was cancelled: the customer''s search closed.',
              NULL);
    END IF;
    IF v_customer_profile IS NOT NULL THEN
      INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      VALUES (v_customer_profile, 'showing_cancelled_tenant', jsonb_build_object('showing_id', r.id),
              'Showing cancelled',
              'Your showing for "' || coalesce(r.title, 'the property') || '" was cancelled.',
              '/appointments');
    END IF;
  END LOOP;

  UPDATE public.follow_ups
     SET status = 'cancelled', completed_at = now(), updated_at = now()
   WHERE requirement_id = p_requirement AND status = 'scheduled';

  -- Lister verification tasks stay open (about the listing); the customer is never changed.
END
$function$
;

CREATE OR REPLACE FUNCTION public._reschedule_showing(p_showing uuid, p_start timestamp with time zone, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_s       record;
  v_slot    record;
  v_end     timestamptz;
  v_title   text;
  v_advisor uuid;
BEGIN
  IF p_start IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT s.id, s.status, s.listing_id, s.executor_id, s.requirement_id,
         s.scheduled_at, s.code_verified_at, c.profile_id AS customer_profile
    INTO v_s FROM public.showing_requests s
    LEFT JOIN public.customers c ON c.id = s.customer_id
   WHERE s.id = p_showing FOR UPDATE OF s;
  IF v_s.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_s.status::text NOT IN ('requested', 'confirmed')
     OR v_s.code_verified_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_started' USING ERRCODE = 'P0001', DETAIL = format('showing %s', p_showing);
  END IF;
  IF v_s.executor_id IS NULL THEN
    RAISE EXCEPTION 'executor_required' USING ERRCODE = 'P0001';
  END IF;

  SELECT cs.id, cs.start_at, cs.end_at INTO v_slot
    FROM public.calendar_slots cs WHERE cs.showing_request_id = p_showing FOR UPDATE;
  v_end := p_start + coalesce(v_slot.end_at - v_slot.start_at, interval '3 hours');
  BEGIN
    IF v_slot.id IS NOT NULL THEN
      UPDATE public.calendar_slots SET start_at = p_start, end_at = v_end, updated_at = now() WHERE id = v_slot.id;
    ELSE
      INSERT INTO public.calendar_slots (owner_id, slot_type, start_at, end_at, showing_request_id)
      VALUES (v_s.executor_id, 'showing_scheduled', p_start, v_end, p_showing);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'slot_taken' USING ERRCODE = 'P0003';
  END;

  UPDATE public.showing_requests
     SET scheduled_at = p_start, last_client_interaction_at = now(), updated_at = now()
   WHERE id = p_showing;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('status_change', 'showing_request', p_showing, p_actor,
          jsonb_build_object('scheduled_at', v_s.scheduled_at),
          jsonb_build_object('scheduled_at', p_start),
          'Showing rescheduled');

  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_s.listing_id;
  SELECT r.current_advisor_id INTO v_advisor
    FROM public.property_requirements r WHERE r.id = v_s.requirement_id;

  IF v_s.customer_profile IS NOT NULL AND v_s.customer_profile IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.customer_profile, 'showing_rescheduled', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'Your showing for ' || coalesce(v_title, 'the property') || ' has been moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
  -- The conductor hears about a move someone else made; so does the advisor.
  IF v_s.executor_id IS DISTINCT FROM p_actor THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_s.executor_id, 'showing_rescheduled_rep', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'The showing for "' || coalesce(v_title, 'the property') || '" was moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM p_actor
     AND v_advisor IS DISTINCT FROM v_s.executor_id THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_rescheduled_rep', jsonb_build_object('showing_id', p_showing),
            'Showing rescheduled',
            'A showing of "' || coalesce(v_title, 'a property') || '" for your customer was moved to '
              || to_char(p_start, 'Mon DD, HH24:MI') || '.', NULL);
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._resolve_lead_offer(p_lead uuid, p_listing uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_req   uuid;
  v_ids   uuid[];
BEGIN
  SELECT m.target_id INTO v_req
    FROM public.legacy_record_map m
   WHERE m.source_table = 'leads' AND m.source_id = p_lead
     AND m.target_table = 'property_requirements' AND m.relation = 'requirement'
   LIMIT 1;
  IF v_req IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT array_agg(o.id ORDER BY o.created_at) INTO v_ids
    FROM public.offers o
   WHERE o.requirement_id = v_req AND o.listing_id = p_listing
     AND o.status = 'accepted' AND o.backup_queued_at IS NULL;

  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;
  IF array_length(v_ids, 1) > 1 THEN
    RAISE EXCEPTION 'ambiguous_accepted_offers' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_ids[1];
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_offer(p_id uuid, p_to "OfferStatus", p_actor uuid, p_close_reason "OfferCloseReason" DEFAULT NULL::"OfferCloseReason")
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from public."OfferStatus";
BEGIN
  SELECT o.status INTO v_from FROM public.offers o WHERE o.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from IS NOT DISTINCT FROM p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('offer %s: %s -> %s', p_id, coalesce(v_from::text, 'NULL'), p_to);
  END IF;
  -- The three ends that need a why (Phase 1.5 status table); no other target takes one.
  IF p_to IN ('rejected', 'withdrawn', 'expired') AND p_close_reason IS NULL THEN
    RAISE EXCEPTION 'close_reason_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_to NOT IN ('rejected', 'withdrawn', 'expired') AND p_close_reason IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'offer', true);
  UPDATE public.offers
     SET status = p_to, close_reason = p_close_reason, updated_at = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public._transition_showing(p_id uuid, p_to "ShowingStatus", p_actor uuid, p_cancel_reason "ShowingCancelReason" DEFAULT NULL::"ShowingCancelReason")
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_from     public."ShowingStatus";
  v_executor uuid;
  v_executed uuid;
BEGIN
  SELECT s.status, s.executor_id, s.executed_by_id INTO v_from, v_executor, v_executed
    FROM public.showing_requests s WHERE s.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_from IS NOT DISTINCT FROM p_to THEN
    RAISE EXCEPTION 'illegal_transition' USING ERRCODE = 'P0001',
      DETAIL = format('showing %s: %s -> %s', p_id, coalesce(v_from::text, 'NULL'), p_to);
  END IF;
  IF p_to = 'cancelled' AND p_cancel_reason IS NULL THEN
    RAISE EXCEPTION 'cancel_reason_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_to <> 'cancelled' AND p_cancel_reason IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  -- Deviation 6: who ran it is stamped by the transition that starts it.
  IF p_to = 'in_progress' AND v_executed IS NULL AND v_executor IS NULL
     AND coalesce(current_setting('gezalink.backfill', true), '') <> 'on' THEN
    RAISE EXCEPTION 'executor_required' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.transition', 'showing', true);
  UPDATE public.showing_requests
     SET status      = p_to,
         cancel_reason  = p_cancel_reason,
         executed_by_id = CASE WHEN p_to = 'in_progress' THEN coalesce(executed_by_id, executor_id)
                               ELSE executed_by_id END,
         updated_at     = now()
   WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);

  IF p_to IN ('cancelled', 'no_show') THEN
    DELETE FROM public.calendar_slots WHERE showing_request_id = p_id;
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION public._warn_expiring_requirements(p_active_days integer, p_warn_days integer)
 RETURNS TABLE(requirement_id uuid, expires_on date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_days int := greatest(p_active_days, 1);
  v_warn int := least(greatest(p_warn_days, 1), greatest(p_active_days, 1));
BEGIN
  FOR r IN
    SELECT pr.id, pr.current_advisor_id, pr.last_activity_at,
           coalesce(nullif(btrim(c.full_name), ''), 'A customer') AS customer_name
      FROM public.property_requirements pr
      LEFT JOIN public.customers c ON c.id = pr.customer_id
     WHERE pr.status IN ('active', 'paused')
       AND pr.current_advisor_id IS NOT NULL
       AND pr.last_activity_at <  now() - make_interval(days => v_days - v_warn)
       AND pr.last_activity_at >= now() - make_interval(days => v_days)
       AND NOT EXISTS (SELECT 1 FROM public.offers o
                        WHERE o.requirement_id = pr.id
                          AND o.status IN ('draft', 'submitted', 'countered', 'accepted'))
       AND NOT EXISTS (SELECT 1 FROM public.showing_requests s
                        WHERE s.requirement_id = pr.id
                          AND s.status IN ('requested', 'confirmed', 'in_progress'))
       AND NOT EXISTS (SELECT 1 FROM public.in_app_notifications n
                        WHERE n.template_id = 'requirement_expiring'
                          AND n.payload->>'requirement_id' = pr.id::text
                          AND n.created_at > pr.last_activity_at)
     ORDER BY pr.last_activity_at
  LOOP
    requirement_id := r.id;
    expires_on := (r.last_activity_at + make_interval(days => v_days))::date;

    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (r.current_advisor_id, 'requirement_expiring',
            jsonb_build_object('requirement_id', r.id, 'customer_name', r.customer_name, 'expires_on', expires_on),
            'Customer search expiring',
            r.customer_name || '''s search has had no activity for a while and will close automatically on '
              || to_char(expires_on, 'YYYY-MM-DD') || '. Follow up to keep it open.',
            '/admin/requirements/' || r.id);

    RETURN NEXT;
  END LOOP;
END
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_customer uuid := public._actor_customer();
  v_status   public."ShowingStatus";
BEGIN
  SELECT s.status INTO v_status FROM public.showing_requests s
   WHERE s.id = p_showing_id AND s.customer_id = v_customer FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  -- Only before the visit starts.
  IF v_status IS NULL OR v_status NOT IN ('requested', 'confirmed') THEN
    RAISE EXCEPTION 'showing_not_cancellable' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._cancel_showing(p_showing_id, 'customer_cancelled', auth.uid());
  RETURN jsonb_build_object('ok', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public.close_broker_deal_v2(p_offer_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b              uuid := auth.uid();
  v_offer        record;
  v_listing      record;
  v_city_id      uuid;
  v_source       public."ListingSource";
  v_contract     public."ContractType";
  v_price_txt    text;
  v_price        numeric;
  v_buyer_name   text := nullif(btrim(p_payload->>'buyer_name'), '');
  v_buyer_phone  text := nullif(btrim(p_payload->>'buyer_phone'), '');
  v_seller_name  text := nullif(btrim(p_payload->>'seller_name'), '');
  v_seller_phone text := nullif(btrim(p_payload->>'seller_phone'), '');
  v_pay_channel  text := nullif(p_payload->>'payment_channel', '');
  v_pay_acct_txt text := nullif(btrim(p_payload->>'payment_account_id'), '');
  v_pay_account_id uuid;
  v_expected_kind text;
  v_account      record;
  v_pay_ref      text := nullif(btrim(p_payload->>'payment_reference'), '');
  v_remarks      text := nullif(p_payload->>'remarks', '');
  v_code_serial  text := nullif(btrim(p_payload->>'agreement_code'), '');
  v_rule         record;
  v_total        numeric;
  v_new_status   public."ListingStatus";
  v_doc_type     public."LegalDocumentType";
  v_doc          text;
  v_txn          uuid;
  v_fin          record;
  v_entered      record;
  v_bound_id     uuid;
  v_agreement    record;
  v_confirm_recipient uuid;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.listing_id, o.status, o.backup_queued_at, o.current_amount, o.customer_id
    INTO v_offer FROM public.offers o WHERE o.id = p_offer_id;
  IF v_offer.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- D10 / D4: only the listing's designated closer closes, and over mobile that is
  -- a Premium Broker. An advisor, a SubCity Admin and an unrelated broker are all
  -- 'forbidden', whatever the offer's state.
  IF public._designated_closer(v_offer.listing_id) IS DISTINCT FROM b
     OR NOT EXISTS (SELECT 1 FROM public.profiles p
                      JOIN public.local_broker_profiles lb ON lb.id = p.id
                     WHERE p.id = b AND p.role = 'local_broker' AND lb.tier = 'premium') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  IF v_offer.status IS DISTINCT FROM 'accepted' OR v_offer.backup_queued_at IS NOT NULL THEN
    RAISE EXCEPTION 'offer_not_accepted' USING ERRCODE = 'P0001';
  END IF;

  -- Accept a decimal string (or a JSON number) with at most 2 fraction digits,
  -- matching the Decimal(15,2) column: anything else is invalid_input, never a raw
  -- cast error and never a silent round.
  v_price_txt := nullif(btrim(p_payload->>'closing_price'), '');
  IF v_price_txt IS NULL OR v_price_txt !~ '^[0-9]+(\.[0-9]{1,2})?$' THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  v_price := v_price_txt::numeric;
  IF v_price <= 0 THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;

  IF v_buyer_name IS NULL OR v_buyer_phone IS NULL OR v_seller_name IS NULL OR v_seller_phone IS NULL
     OR v_pay_channel IS NULL OR v_pay_ref IS NULL OR (p_payload->>'contract_type') IS NULL
     OR v_code_serial IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  v_contract := (p_payload->>'contract_type')::public."ContractType";

  IF v_pay_acct_txt IS NOT NULL THEN
    IF v_pay_acct_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
    v_pay_account_id := v_pay_acct_txt::uuid;
  END IF;

  SELECT l.id, l.sub_city_id, l.listing_source, l.purpose, l.title, sc.city_id AS city_id
    INTO v_listing
    FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE l.id = v_offer.listing_id;
  IF v_listing.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;

  -- One deal per offer. (Per listing it no longer is: a relisted listing can be
  -- dealt again.)
  IF EXISTS (SELECT 1 FROM public.listing_transactions t WHERE t.offer_id = p_offer_id) THEN
    RAISE EXCEPTION 'deal_exists' USING ERRCODE = 'P0004';
  END IF;

  -- D10: the agreement is the one for THIS offer, photographed. Whoever filled it.
  SELECT * INTO v_agreement FROM public.agreements a
   WHERE a.offer_id = p_offer_id AND a.status = 'photo_uploaded' AND a.transaction_id IS NULL
   ORDER BY a.created_at DESC LIMIT 1
   FOR UPDATE;
  IF v_agreement.id IS NULL THEN
    RAISE EXCEPTION 'agreement_not_ready' USING ERRCODE = 'P0001';
  END IF;

  -- The entered serial must be a live code before it is compared with anything.
  SELECT c.id, c.status, c.agreement_id INTO v_entered
    FROM public.agreement_codes c WHERE c.serial_number = v_code_serial FOR UPDATE;
  IF v_entered.id IS NULL THEN RAISE EXCEPTION 'unknown_code' USING ERRCODE = 'P0006'; END IF;
  IF v_entered.status = 'voided' THEN RAISE EXCEPTION 'code_voided' USING ERRCODE = 'P0007'; END IF;
  IF v_entered.status = 'consumed_on_deal' THEN RAISE EXCEPTION 'code_already_consumed' USING ERRCODE = 'P0008'; END IF;

  SELECT c.id INTO v_bound_id FROM public.agreement_codes c WHERE c.agreement_id = v_agreement.id;
  IF v_bound_id IS NULL THEN
    -- The 3-arg photo overload is gone, so a photographed agreement always carries a bound code.
    RAISE EXCEPTION 'code_not_bound' USING ERRCODE = 'P0001';
  ELSIF v_bound_id <> v_entered.id THEN
    RAISE EXCEPTION 'code_mismatch' USING ERRCODE = 'P0001';
  END IF;

  v_city_id := v_listing.city_id;
  v_source := v_listing.listing_source;

  -- The selected company payment account must be active, belong to THIS listing's
  -- city, and match the chosen channel (skipped for cash and the legacy
  -- telebirr / chapa values, which pre-date the account picker).
  IF v_pay_account_id IS NOT NULL THEN
    v_expected_kind := CASE v_pay_channel WHEN 'bank_transfer' THEN 'bank' WHEN 'wallet' THEN 'wallet' ELSE NULL END;
    SELECT * INTO v_account FROM public.company_payment_accounts
     WHERE id = v_pay_account_id AND is_active = true AND city_id = v_city_id;
    IF v_account.id IS NULL THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
    IF v_expected_kind IS NOT NULL AND v_account.kind::text <> v_expected_kind THEN
      RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT * INTO v_rule FROM public.commission_rules
   WHERE contract_type = v_contract AND listing_source = v_source AND city_id = v_city_id
     AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
   ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN
    SELECT * INTO v_rule FROM public.commission_rules
     WHERE contract_type = v_contract AND listing_source = v_source AND city_id IS NULL
       AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
     ORDER BY effective_from DESC LIMIT 1;
  END IF;
  IF v_rule.id IS NULL THEN RAISE EXCEPTION 'no_commission_rule' USING ERRCODE = 'P0005'; END IF;

  -- Frozen commission BASIS only. Deliberately no ledger, no payout, no rating bump:
  -- the portal's verifyDeal materializes all three.
  v_total := round(v_price * v_rule.total_commission_pct, 2);

  v_new_status := (CASE WHEN v_listing.purpose = 'rent' THEN 'rented' ELSE 'sold' END)::public."ListingStatus";

  INSERT INTO public.listing_transactions (
    listing_id, closing_price, closed_at, executed_by_id, listing_source,
    contract_type, buyer_name, buyer_phone, seller_name, seller_phone,
    payment_channel, payment_account_id, payment_reference,
    remarks, total_commission, commission_rule_id, verification_status,
    offer_id, accepted_offer_amount,
    tenant_confirmation_status   -- §10: a premium close is mandatory tenant confirmation
  ) VALUES (
    v_listing.id, v_price, now(), b, v_source,
    v_contract, v_buyer_name, v_buyer_phone, v_seller_name, v_seller_phone,
    v_pay_channel::public."PaymentChannel", v_pay_account_id, v_pay_ref,
    v_remarks, v_total, v_rule.id, 'pending_financial_verification',
    v_offer.id, v_offer.current_amount,
    'pending'
  ) RETURNING id INTO v_txn;

  UPDATE public.agreement_codes
     SET status = 'consumed_on_deal', consumed_at = now()
   WHERE id = v_bound_id;
  UPDATE public.agreements SET transaction_id = v_txn, updated_at = now() WHERE id = v_agreement.id;
  INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
  VALUES (v_agreement.id, b, 'local_broker'::public."UserRole", 'code_consumed', now());

  v_doc_type := (CASE WHEN v_contract = 'sale' THEN 'title_deed' ELSE 'lease_agreement' END)::public."LegalDocumentType";
  IF jsonb_typeof(p_payload->'documents') = 'array' THEN
    FOR v_doc IN SELECT jsonb_array_elements_text(p_payload->'documents') LOOP
      INSERT INTO public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
      VALUES (v_doc_type, v_listing.id, v_doc, b);
    END LOOP;
  END IF;

  UPDATE public.listings SET status = v_new_status, is_public = true, updated_at = now()
   WHERE id = v_listing.id;

  -- §10 tenant-confirmation prompt: the offer's customer. A customer with no profile
  -- still holds the status; a City Admin variance approval is then required at verify.
  v_confirm_recipient := (SELECT c.profile_id FROM public.customers c WHERE c.id = v_offer.customer_id);
  IF v_confirm_recipient IS NOT NULL THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_confirm_recipient, 'tenant_confirm_amount',
      jsonb_build_object('transaction_id', v_txn, 'listing_id', v_listing.id, 'amount', v_price),
      'Confirm your agreed amount',
      'Please confirm the agreed monthly rent for "' || v_listing.title || '" is ' || v_price::text || ' ETB.',
      '/offers/' || v_offer.id::text);
  END IF;

  FOR v_fin IN
    SELECT id FROM public.city_finance_profiles
     WHERE assigned_city_id = v_city_id AND assignment_status = 'active'
  LOOP
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_fin.id, 'deal_pending_verification',
      jsonb_build_object('transaction_id', v_txn),
      'Deal awaiting financial verification',
      'A deal closed for ETB ' || v_price::text || ' is pending your verification.',
      '/dashboard/pending-deals');
  END LOOP;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('listing_closeout_committed', 'listing_transaction', v_txn, b,
    jsonb_build_object('listing_id', v_listing.id, 'offer_id', v_offer.id, 'closing_price', v_price,
      'listing_source', v_source, 'new_status', v_new_status,
      'commission_rule_id', v_rule.id, 'total_commission', v_total,
      'agreement_id', v_agreement.id, 'agreement_code', v_code_serial,
      'accepted_offer_amount', v_offer.current_amount,
      'payment_account_id', v_pay_account_id,
      'agreement_filled_by_id', v_agreement.filled_by_id),
    'Deal closed by Premium Broker (mobile). Price: ETB ' || v_price::text);

  RETURN jsonb_build_object('transaction_id', v_txn);
END
$function$
;

CREATE OR REPLACE FUNCTION public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b         uuid := public._require_showing_executor(p_showing_id);
  v_sr      record;
  v_advisor uuid;
  v_title   text;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN
     ('interested', 'not_interested', 'needs_follow_up', 'owner_cancelled', 'tenant_did_not_attend') THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_sr FROM public.showing_requests WHERE id = p_showing_id;
  IF v_sr.id IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_sr.status IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'not_started' USING ERRCODE = 'P0001'; END IF;

  -- Attendance rule: a no-show is only valid when the code was never verified,
  -- any other outcome requires a verified code, and a no-show needs a reason.
  IF p_outcome = 'tenant_did_not_attend' AND v_sr.code_verified_at IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_outcome <> 'tenant_did_not_attend' AND v_sr.code_verified_at IS NULL THEN
    RAISE EXCEPTION 'code_required' USING ERRCODE = 'P0003';
  END IF;
  IF p_outcome = 'tenant_did_not_attend' AND coalesce(btrim(p_note), '') = '' THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0003';
  END IF;

  IF p_outcome = 'owner_cancelled' THEN
    -- cancelled(owner_cancelled) + slot delete + listings.last_verified_at = NULL
    PERFORM public._cancel_showing(p_showing_id, 'owner_cancelled', b, p_note);
  ELSIF p_outcome = 'tenant_did_not_attend' THEN
    PERFORM public._transition_showing(p_showing_id, 'no_show', b);
  ELSE
    PERFORM public._transition_showing(p_showing_id, 'completed', b);
  END IF;

  UPDATE public.showing_requests
     SET outcome     = CASE WHEN p_outcome IN ('interested', 'not_interested', 'needs_follow_up')
                            THEN p_outcome::public."ShowingOutcome" END,
         tenant_note = coalesce(p_note, tenant_note),
         updated_at  = now()
   WHERE id = p_showing_id;

  -- The verdict lands on the shortlist row only. NEVER on the requirement
  -- (stage-2.md §2.6: showing outcomes never change requirement status).
  IF v_sr.requirement_id IS NOT NULL AND p_outcome IN ('interested', 'not_interested') THEN
    UPDATE public.requirement_listings
       SET status = CASE p_outcome WHEN 'interested' THEN 'interested' ELSE 'rejected' END::public."RequirementListingStatus"
     WHERE requirement_id = v_sr.requirement_id AND listing_id = v_sr.listing_id;
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
  VALUES ('showing_completed', 'showing_request', p_showing_id, b,
          jsonb_build_object('status', v_sr.status),
          jsonb_build_object('outcome', p_outcome, 'executed_by_id', coalesce(v_sr.executed_by_id, b)),
          p_note);

  SELECT r.current_advisor_id INTO v_advisor
    FROM public.property_requirements r WHERE r.id = v_sr.requirement_id;
  SELECT l.title INTO v_title FROM public.listings l WHERE l.id = v_sr.listing_id;

  -- Tell the requirement's CURRENT advisor, unless they ran it themselves (an
  -- owner-cancelled outcome already notified them through _cancel_showing).
  -- Replaces the broadcast to every call-center agent in the city.
  IF v_advisor IS NOT NULL AND v_advisor IS DISTINCT FROM b AND p_outcome <> 'owner_cancelled' THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_advisor, 'showing_outcome',
            jsonb_build_object('showing_id', p_showing_id, 'outcome', p_outcome, 'requirement_id', v_sr.requirement_id),
            'Showing outcome recorded',
            'The showing of "' || coalesce(v_title, 'a property') || '" was marked "'
              || replace(p_outcome, '_', ' ') || '".', NULL);
  END IF;

  IF p_outcome = 'needs_follow_up' AND v_sr.requirement_id IS NOT NULL AND v_advisor IS NOT NULL THEN
    INSERT INTO public.follow_ups (customer_id, requirement_id, reason, due_at, notes, assigned_to_id, created_by_id)
    VALUES (v_sr.customer_id, v_sr.requirement_id, 'internal_follow_up', now() + interval '24 hours',
            coalesce(nullif(btrim(p_note), ''), 'Showing of "' || coalesce(v_title, 'a property') || '" needs a follow-up'),
            v_advisor, b);
  END IF;

  RETURN jsonb_build_object('ok', true, 'outcome', p_outcome);
END
$function$
;

CREATE OR REPLACE FUNCTION public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_txn    record;
  v_ok     boolean;
  v_status public."TenantConfirmationStatus";
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;

  SELECT t.id, t.tenant_confirmation_status, t.offer_id INTO v_txn
    FROM public.listing_transactions t WHERE t.id = p_transaction_id FOR UPDATE;
  IF v_txn.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_txn.tenant_confirmation_status <> 'pending' THEN RAISE EXCEPTION 'not_pending'; END IF;

  -- The caller is the offer's customer (the registered profile behind it).
  SELECT EXISTS (
    SELECT 1 FROM public.offers o
      LEFT JOIN public.customers c ON c.id = o.customer_id
     WHERE o.id = v_txn.offer_id AND c.profile_id = v_uid
  ) INTO v_ok;
  IF NOT v_ok THEN RAISE EXCEPTION 'forbidden'; END IF;

  v_status := (CASE WHEN p_agrees THEN 'confirmed' ELSE 'mismatch' END)::public."TenantConfirmationStatus";
  UPDATE public.listing_transactions
     SET tenant_confirmation_status = v_status, tenant_confirmed_at = now()
   WHERE id = p_transaction_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, note)
  VALUES ('tenant_confirmation_recorded', 'listing_transaction', p_transaction_id, v_uid,
    CASE WHEN p_agrees THEN 'Tenant confirmed the closing amount'
                       ELSE 'Tenant reported a MISMATCH on the closing amount' END);

  RETURN jsonb_build_object('status', v_status::text);
END
$function$
;

CREATE OR REPLACE FUNCTION public.confirm_offer_draft(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_customer  uuid := public._actor_customer();
  v_o         record;
  v_name      text;
  v_recipient uuid;
BEGIN
  SELECT o.id, o.listing_id, o.customer_id, o.requirement_id, o.status, o.current_amount,
         coalesce(l.local_broker_id, l.owner_id) AS responder, l.status AS listing_status,
         l.is_public, l.deleted_at
    INTO v_o
    FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  -- Somebody else's draft, a missing one and one that is no longer a draft all
  -- read the same: nothing leaks about an offer that is not yours.
  IF v_o.id IS NULL OR v_o.customer_id IS DISTINCT FROM v_customer OR v_o.status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'offer_draft_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_o.is_public OR v_o.deleted_at IS NOT NULL OR v_o.listing_status NOT IN ('active', 'under_offer') THEN
    RAISE EXCEPTION 'listing_not_available' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  PERFORM public._transition_offer(p_offer_id, 'submitted', v_uid);
  UPDATE public.offers SET last_actor_role = 'customer', updated_at = now() WHERE id = p_offer_id;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount)
  VALUES (p_offer_id, v_uid, 'customer', 'offer', v_o.current_amount);

  INSERT INTO public.requirement_listings (requirement_id, listing_id, status, source, added_by_id)
  VALUES (v_o.requirement_id, v_o.listing_id, 'interested', 'offer', v_uid)
  ON CONFLICT (requirement_id, listing_id) DO UPDATE
     SET status = CASE WHEN requirement_listings.status = 'suggested' THEN 'interested'::public."RequirementListingStatus"
                       ELSE requirement_listings.status END,
         updated_at = now();

  SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  v_recipient := v_o.responder;
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_received',
          jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id, 'amount', v_o.current_amount),
          'New offer received',
          coalesce(v_name, 'A tenant') || ' offered ' || to_char(v_o.current_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || p_offer_id);
  PERFORM public._notify_offer_advisor(
    p_offer_id, 'offer_confirmed', 'Offer confirmed',
    coalesce(v_name, 'Your customer') || ' confirmed the offer you drafted — follow up with the owner.',
    ARRAY[v_uid, v_recipient]);

  RETURN jsonb_build_object('offer_id', p_offer_id, 'state', 'submitted');
END
$function$
;

CREATE OR REPLACE FUNCTION public.draft_offer(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := public._require_staff(ARRAY['advisor', 'super_admin']);
  v_req  record;
  v_l    record;
  v_offer uuid;
BEGIN
  SELECT r.id, r.status, r.customer_id, r.current_advisor_id, c.profile_id AS customer_profile
    INTO v_req
    FROM public.property_requirements r
    JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement_id;
  IF v_req.id IS NULL THEN RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002'; END IF;

  -- The current advisor drafts; super_admin may too (recorded as themselves).
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid AND p.role = 'super_admin')
     AND v_req.current_advisor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN
    RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001';
  END IF;
  -- A customer with no account cannot confirm a draft (and has no one to be told), so a
  -- draft needs a registered profile. This is a rule now, no longer a column constraint.
  IF v_req.customer_profile IS NULL THEN
    RAISE EXCEPTION 'customer_not_registered' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id AND l.is_public = true
     AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL;
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status IN ('draft', 'submitted', 'countered')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'draft', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_req.customer_profile, 'offer_draft_ready',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'Your advisor prepared an offer',
          'Your advisor prepared an offer of ' || to_char(p_amount, 'FM999,999,999') || ' ETB. Review it and confirm to send it.',
          '/offers/' || v_offer);

  RETURN v_offer;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_showing_executor_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor_txt text := nullif(current_setting('gezalink.actor', true), '');
  v_actor     uuid;
BEGIN
  IF v_actor_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_actor := v_actor_txt::uuid;
  ELSE
    v_actor := auth.uid();
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value)
  VALUES ('showing_executor_changed', 'showing_request', NEW.id, v_actor,
          jsonb_build_object('executor_id', OLD.executor_id),
          jsonb_build_object('executor_id', NEW.executor_id));

  RETURN NULL;
END
$function$
;

CREATE OR REPLACE FUNCTION public.fn_showing_executor_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_started_states text[] := ARRAY['in_progress', 'completed', 'cancelled', 'no_show'];
BEGIN
  -- (a)
  IF OLD.executor_id IS DISTINCT FROM NEW.executor_id
     AND (OLD.status::text = ANY (v_started_states) OR NEW.status::text = ANY (v_started_states))
     AND NOT (OLD.executor_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.executor_id))
  THEN
    RAISE EXCEPTION 'executor_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
  END IF;

  IF OLD.executed_by_id IS DISTINCT FROM NEW.executed_by_id THEN
    IF OLD.executed_by_id IS NOT NULL THEN
      -- (c)
      IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = OLD.executed_by_id) THEN
        RAISE EXCEPTION 'executed_by_frozen' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
      END IF;
    ELSIF NEW.executed_by_id IS DISTINCT FROM NEW.executor_id
       OR NOT (   (NEW.status IS NOT DISTINCT FROM 'in_progress' AND OLD.status IS DISTINCT FROM 'in_progress')
               OR coalesce(current_setting('gezalink.backfill', true), '') = 'on')
    THEN
      -- (b)
      RAISE EXCEPTION 'executed_by_mismatch' USING ERRCODE = 'P0001', DETAIL = format('showing %s', NEW.id);
    END IF;
  END IF;

  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
    'purpose', l.purpose, 'property_type', l.property_type,
    'status', case when l.status='draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
    'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
    'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
    'floor_count', pm.floor_count,
    'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
    'amenities', (
      select coalesce(jsonb_agg(val), '[]'::jsonb)
      from (
        select 'Parking' as val where pm.has_parking
        union all select 'Generator' where pm.has_generator
        union all select 'Water Tank' where pm.has_water_tank
        union all select 'Elevator' where pm.has_elevator
        union all select 'Security Guard' where pm.has_security_guard
        union all select 'Balcony / Terrace' where pm.has_balcony_terrace
        union all select 'Furnished' where pm.is_furnished
      ) a
    ),
    'cover_url', (select storage_url from public.listing_media m where m.listing_id=l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
    'images', coalesce((select jsonb_agg(storage_url order by sort_order) from public.listing_media m where m.listing_id=l.id and m.media_type = 'image'), '[]'::jsonb),
    'video', (
      select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
      from public.listing_media m
      where m.listing_id = l.id and m.media_type = 'video' and m.status <> 'failed'
      limit 1
    ),
    'open_offers', (select count(*) from public.offers o where o.listing_id = l.id and o.status in ('submitted', 'countered')),
    'rejection_reason', l.rejection_reason, 'suspended', (l.status='closed'),
    'is_negotiable', l.is_negotiable, 'is_high_value', l.is_high_value,
    'deal_price', l.deal_price, 'deal_expires_at', l.deal_expires_at
  ) into v
  from public.listings l
  left join public.sub_cities sc on sc.id = l.sub_city_id
  left join public.property_metadata pm on pm.id = l.id
  where l.id = p_id and l.local_broker_id = b and l.deleted_at is null;
  if v is null then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return v;
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b uuid := public._require_showing_executor(p_showing_id);
  v jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', sr.id, 'status', sr.status, 'outcome', sr.outcome,
    '@@status', sr.status, '@@outcome', sr.outcome,
    'started_at', sr.started_at, 'code_verified', (sr.code_verified_at IS NOT NULL),
    'scheduled_at', sr.scheduled_at,
    'listing_id', l.id, 'property_title', l.title,
    'requirement_id', sr.requirement_id,
    -- The requirement's accepted, non-backup offer on this listing: what the agreement
    -- and the deal are keyed by. NULL until an offer is accepted.
    'accepted_offer_id', (
      SELECT o.id FROM public.offers o
       WHERE o.requirement_id = sr.requirement_id AND o.listing_id = sr.listing_id
         AND o.status = 'accepted' AND o.backup_queued_at IS NULL
       ORDER BY o.updated_at DESC LIMIT 1),
    -- First name only. The phone is released after the OTP handshake and not
    -- before: the anti-leakage rule is unchanged.
    'customer_first_name', split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1),
    'tenant_name', split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1),
    'tenant_phone', CASE WHEN sr.code_verified_at IS NOT NULL
      THEN coalesce((SELECT cc.value FROM public.customer_contacts cc
                      WHERE cc.customer_id = sr.customer_id AND cc.kind = 'phone'
                      ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1), cp.phone_number) END,
    -- For coordination. Omitted when the executor IS the advisor.
    'advisor', CASE WHEN r.current_advisor_id IS NOT NULL AND r.current_advisor_id <> b
      THEN jsonb_build_object('id', ap.id, 'name', ap.full_name, 'phone', ap.phone_number) END,
    'requirement', CASE WHEN r.id IS NOT NULL
      THEN jsonb_build_object('occupants', r.occupant_count, 'move_in_from', r.move_in_from, 'move_in_to', r.move_in_to) END
  ) INTO v
  FROM public.showing_requests sr
  LEFT JOIN public.listings l ON l.id = sr.listing_id
  LEFT JOIN public.customers c ON c.id = sr.customer_id
  LEFT JOIN public.profiles cp ON cp.id = c.profile_id
  LEFT JOIN public.property_requirements r ON r.id = sr.requirement_id
  LEFT JOIN public.profiles ap ON ap.id = r.current_advisor_id
  WHERE sr.id = p_showing_id;
  IF v IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN v;
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_appointments()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_customer uuid := public._actor_customer();
  v_result   jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(app_row ORDER BY scheduled_at DESC NULLS LAST), '[]'::jsonb)
    INTO v_result
  FROM (
    SELECT
      s.scheduled_at,
      jsonb_build_object(
        'server_id', s.id,
        'status', s.status,
        '@@status', s.status,
        'cancel_reason', s.cancel_reason,
        'client_confirmed', s.client_confirmed,
        'scheduled_at', s.scheduled_at,
        'listing_id', l.id,
        'listing_title', l.title,
        'subcity', sc.name,
        'city', c.name,
        'price', l.price,
        'purpose', l.purpose,
        'cover_image', (
          SELECT m.storage_url FROM public.listing_media m
           WHERE m.listing_id = l.id ORDER BY m.is_primary DESC, m.created_at ASC LIMIT 1),
        'advisor', CASE WHEN adv.id IS NOT NULL
          THEN jsonb_build_object('name', adv.full_name, 'phone', adv.phone_number) END,
        'executor_name', ex.full_name
      ) AS app_row
    FROM public.showing_requests s
    JOIN public.listings l ON l.id = s.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
    JOIN public.cities c ON c.id = sc.city_id
    LEFT JOIN public.property_requirements r ON r.id = s.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
    LEFT JOIN public.profiles ex ON ex.id = s.executor_id
    WHERE s.customer_id = v_customer
  ) t;
  RETURN v_result;
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
  FROM (
    SELECT
      ofr.id, ofr.listing_id,
      ofr.current_amount::text AS current_amount,
      ofr.status::text AS state,
      ofr.close_reason::text AS close_reason,
      (ofr.ghost_at IS NOT NULL) AS ghost,
      public._offer_actor_label(ofr.last_actor_role) AS last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      l.title AS listing_title, l.price::text AS listing_price,
      adv.full_name AS advisor_name,
      adv.phone_number AS advisor_phone,
      ofr.requirement_id,
      (
        SELECT m.storage_url FROM public.listing_media m
         WHERE m.listing_id = l.id AND m.media_type = 'image'
         ORDER BY m.is_primary DESC, m.created_at ASC LIMIT 1
      ) AS cover_url
    FROM public.offers ofr
    JOIN public.listings l ON l.id = ofr.listing_id
    LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
    WHERE ofr.customer_id IN (SELECT c.id FROM public.customers c WHERE c.profile_id = auth.uid())
      AND (p_cursor_updated_at IS NULL OR (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id))
    ORDER BY ofr.updated_at DESC, ofr.id DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_requirements()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_customer uuid := public._actor_customer();
BEGIN
  RETURN (
    SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
    FROM (
      SELECT
        r.id,
        r.status::text AS status,
        r.purpose::text AS purpose,
        r.property_types::text[] AS property_types,
        r.city_id, c.name AS city_name,
        r.budget_min::text AS budget_min,
        r.budget_max::text AS budget_max,
        r.bedrooms_min, r.bathrooms_min, r.area_min, r.area_max,
        r.move_in_from, r.move_in_to, r.occupant_count, r.notes,
        coalesce((
          SELECT json_agg(json_build_object('id', sc.id, 'name', sc.name) ORDER BY sc.name)
            FROM public.requirement_areas ra
            JOIN public.sub_cities sc ON sc.id = ra.sub_city_id
           WHERE ra.requirement_id = r.id
        ), '[]'::json) AS areas,
        r.close_reason::text AS close_reason,
        r.closed_at,
        r.created_at, r.updated_at,
        CASE WHEN adv.id IS NULL THEN NULL ELSE json_build_object(
          'id', adv.id, 'name', adv.full_name, 'phone', adv.phone_number, 'avatar_url', adv.avatar_url
        ) END AS advisor,
        (SELECT count(*) FROM public.showing_requests s
          WHERE s.requirement_id = r.id AND s.status IN ('requested', 'confirmed', 'in_progress'))::int AS open_showings,
        (SELECT count(*) FROM public.showing_requests s
          WHERE s.requirement_id = r.id)::int AS total_showings,
        (SELECT count(*) FROM public.offers o
          WHERE o.requirement_id = r.id AND o.status IN ('draft', 'submitted', 'countered', 'accepted'))::int AS open_offers,
        (SELECT count(*) FROM public.offers o
          WHERE o.requirement_id = r.id)::int AS total_offers,
        (SELECT count(*) FROM public.requirement_listings rl
          WHERE rl.requirement_id = r.id AND rl.status IN ('suggested', 'interested'))::int AS shortlisted_listings
      FROM public.property_requirements r
      JOIN public.cities c ON c.id = r.city_id
      LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
      WHERE r.customer_id = v_customer
        AND r.merged_into_id IS NULL
    ) t
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_offer_contact(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_side         text;
  v_o            record;
  v_target       uuid;
  v_name         text;
  v_phone        text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.id, o.status, c.profile_id AS customer_profile,
         coalesce(l.local_broker_id, l.owner_id) AS responder, l.is_high_value, adv.full_name AS advisor_name
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
    LEFT JOIN public.property_requirements r ON r.id = o.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
   WHERE o.id = p_offer_id;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  v_side := public._offer_party(p_offer_id, v_uid);
  IF v_side IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

  IF v_o.is_high_value THEN
    RETURN jsonb_build_object('mode', 'call_center', 'advisor_name', v_o.advisor_name);
  END IF;

  v_target := CASE WHEN v_side = 'tenant' THEN v_o.responder ELSE v_o.customer_profile END;
  SELECT full_name, phone_number INTO v_name, v_phone FROM public.profiles WHERE id = v_target;
  RETURN jsonb_build_object('mode', 'direct', 'name', v_name, 'phone', v_phone);
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_offer_thread(p_offer_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_side   text;
  v_state  public."OfferStatus";
  v_result json;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.status INTO v_state FROM public.offers o WHERE o.id = p_offer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  v_side := public._offer_party(p_offer_id, v_uid);
  IF v_side IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  -- A draft is between the customer and their advisor; the property side has not been told.
  IF v_side = 'owner' AND v_state = 'draft' THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  SELECT json_build_object(
    'id', ofr.id,
    'listing_id', ofr.listing_id,
    'listing_title', l.title,
    'listing_price', l.price::text,
    'is_high_value', l.is_high_value,
    'tenant_id', c.profile_id,
    'tenant_name', coalesce(c.full_name, p.full_name),
    'owner_id', coalesce(l.local_broker_id, l.owner_id),
    'advisor_name', adv.full_name,
    'advisor_phone', adv.phone_number,
    'requirement_id', ofr.requirement_id,
    'occupant_count', ofr.occupant_count,
    'move_in_date', ofr.move_in_date,
    'move_in_end_date', ofr.move_in_end_date,
    'lease_duration_months', ofr.lease_duration_months,
    'occupant_type', ofr.occupant_type::text,
    'has_pets', ofr.has_pets,
    'initial_amount', ofr.initial_amount::text,
    'current_amount', ofr.current_amount::text,
    'state', ofr.status::text,
    'close_reason', ofr.close_reason::text,
    'ghost', (ofr.ghost_at IS NOT NULL),
    'last_actor_role', public._offer_actor_label(ofr.last_actor_role),
    'backup_queued_at', ofr.backup_queued_at,
    'viewer_role', v_side,
    'events', (
      SELECT coalesce(json_agg(json_build_object(
        'id', e.id, 'actor_role', public._offer_actor_label(e.actor_role), 'type', e.type::text,
        'amount', e.amount::text, 'created_at', e.created_at
      ) ORDER BY e.created_at ASC), '[]'::json)
      FROM public.offer_events e WHERE e.offer_id = ofr.id
    )
  )
  INTO v_result
  FROM public.offers ofr
  JOIN public.listings l ON l.id = ofr.listing_id
  JOIN public.customers c ON c.id = ofr.customer_id
  LEFT JOIN public.profiles p ON p.id = c.profile_id
  LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
  LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
  WHERE ofr.id = p_offer_id;

  RETURN v_result;
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_public_offer_counts(p_listing_ids uuid[])
 RETURNS TABLE(listing_id uuid, offer_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT o.listing_id, count(*)::int AS offer_count
    FROM public.offers o
   WHERE o.listing_id = ANY (p_listing_ids)
     AND o.status IN ('submitted', 'countered')
   GROUP BY o.listing_id;
$function$
;

CREATE OR REPLACE FUNCTION public.list_broker_listings(p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'created_at' desc), '[]'::jsonb) from (
      select jsonb_build_object(
        'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
        'purpose', l.purpose, 'property_type', l.property_type,
        'status', case when l.status = 'draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
        'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
        'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
        'floor_count', pm.floor_count,
        'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
        'amenities', (
          select coalesce(jsonb_agg(val), '[]'::jsonb)
          from (
            select 'Parking' as val where pm.has_parking
            union all select 'Generator' where pm.has_generator
            union all select 'Water Tank' where pm.has_water_tank
            union all select 'Elevator' where pm.has_elevator
            union all select 'Security Guard' where pm.has_security_guard
            union all select 'Balcony / Terrace' where pm.has_balcony_terrace
            union all select 'Furnished' where pm.is_furnished
          ) a
        ),
        'cover_url', (select storage_url from public.listing_media m where m.listing_id = l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
        'images', '[]'::jsonb,
        'open_offers', (select count(*) from public.offers o where o.listing_id = l.id and o.status in ('submitted', 'countered')),
        'rejection_reason', l.rejection_reason,
        'suspended', (l.status = 'closed'),
        'is_negotiable', l.is_negotiable,
        'is_high_value', l.is_high_value,
        'deal_price', l.deal_price, 'deal_expires_at', l.deal_expires_at,
        'created_at', l.created_at
      ) as row
      from public.listings l
      left join public.sub_cities sc on sc.id = l.sub_city_id
      left join public.property_metadata pm on pm.id = l.id
      where l.local_broker_id = b and l.deleted_at is null
        and (
          p_status is null
          or (p_status = 'rejected' and l.status = 'draft' and l.rejection_reason is not null)
          or (p_status <> 'rejected' and l.status::text = p_status)
        )
    ) q
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.list_broker_slots(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE b uuid := public._require_broker();
BEGIN
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', cs.id, 'slot_index', public._slot_index(cs.start_at),
      'slot_type', CASE
        WHEN cs.slot_type = 'showing_scheduled' AND sr.status = 'completed' THEN 'completed'
        ELSE cs.slot_type::text END,
      'start_at', cs.start_at, 'end_at', cs.end_at, 'note', cs.note,
      'showing_request_id', cs.showing_request_id,
      'showing_status', sr.status, 'showing_outcome', sr.outcome,
      'showing_status_v2', sr.status, 'showing_outcome_v2', sr.outcome,
      'listing_id', l.id, 'property_title', l.title,
      'tenant_name', nullif(split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1), ''),
      'tenant_phone', CASE WHEN sr.code_verified_at IS NOT NULL
        THEN coalesce((SELECT cc.value FROM public.customer_contacts cc
                        WHERE cc.customer_id = sr.customer_id AND cc.kind = 'phone'
                        ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1), cp.phone_number) END
    )), '[]'::jsonb)
      FROM public.calendar_slots cs
      LEFT JOIN public.showing_requests sr ON sr.id = cs.showing_request_id
      LEFT JOIN public.listings l ON l.id = sr.listing_id
      LEFT JOIN public.customers c ON c.id = sr.customer_id
      LEFT JOIN public.profiles cp ON cp.id = c.profile_id
     WHERE cs.owner_id = b
       AND cs.start_at >= p_from::timestamptz
       AND cs.start_at < (p_to + 1)::timestamptz
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.notify_overdue_showings()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  -- Executor field: any executing role, keyed on the caller's own calendar.
  b       uuid := auth.uid();
  v_rec   record;
  v_count int := 0;
BEGIN
  IF b IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.profiles p
        WHERE p.id = b AND p.role IN ('advisor', 'local_broker', 'subcity_admin', 'city_admin')
          AND p.assignment_status = 'active' AND p.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'not_executor' USING ERRCODE = 'P0001';
  END IF;

  FOR v_rec IN
    SELECT sr.id AS showing_id, l.title AS listing_title, l.sub_city_id, sc.city_id
      FROM public.calendar_slots cs
      JOIN public.showing_requests sr ON sr.id = cs.showing_request_id
      JOIN public.listings l ON l.id = sr.listing_id
      JOIN public.sub_cities sc ON sc.id = l.sub_city_id
     WHERE cs.owner_id = b
       AND cs.slot_type = 'showing_scheduled'
       AND sr.executor_id = b
       AND sr.status IN ('requested', 'confirmed')   -- not yet started
       AND cs.end_at < now()
       AND NOT EXISTS (
         SELECT 1 FROM public.in_app_notifications n
          WHERE n.recipient_id = b AND n.template_id = 'showing_overdue'
            AND (n.payload->>'showing_id')::uuid = sr.id
            AND n.created_at > now() - interval '8 hours')
  LOOP
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (b, 'showing_overdue', jsonb_build_object('showing_id', v_rec.showing_id),
            'Showing time passed',
            'Your showing for ' || coalesce(v_rec.listing_title, 'the property')
              || ' was not started on time. Please reschedule or start now if the customer is present.', NULL);
    v_count := v_count + 1;

    -- City admins of the listing's city (deduped per showing).
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    SELECT cap.id, 'showing_overdue', jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
           'Showing not started on time',
           'A scheduled showing for ' || coalesce(v_rec.listing_title, 'a property') || ' was not started on time.', NULL
      FROM public.city_admin_profiles cap
     WHERE cap.assigned_city_id = v_rec.city_id AND cap.id <> b
       AND NOT EXISTS (
         SELECT 1 FROM public.in_app_notifications n2
          WHERE n2.recipient_id = cap.id AND n2.template_id = 'showing_overdue'
            AND (n2.payload->>'showing_id')::uuid = v_rec.showing_id
            AND n2.created_at > now() - interval '8 hours');

    -- Intake agents of the city (deduped per showing).
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    SELECT cca.profile_id, 'showing_overdue', jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
           'Showing not started on time',
           'A scheduled showing for ' || coalesce(v_rec.listing_title, 'a property') || ' was not started on time.', NULL
      FROM public.intake_city_assignments cca
     WHERE cca.city_id = v_rec.city_id
       AND NOT EXISTS (
         SELECT 1 FROM public.in_app_notifications n3
          WHERE n3.recipient_id = cca.profile_id AND n3.template_id = 'showing_overdue'
            AND (n3.payload->>'showing_id')::uuid = v_rec.showing_id
            AND n3.created_at > now() - interval '8 hours');
  END LOOP;

  RETURN jsonb_build_object('notified', v_count);
END
$function$
;

CREATE OR REPLACE FUNCTION public.owner_list_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_bucket text DEFAULT 'all'::text)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated_at DESC, t.id DESC), '[]'::json)
  FROM (
    SELECT
      ofr.id, ofr.listing_id,
      ofr.current_amount::text AS current_amount,
      ofr.status::text AS state,
      ofr.close_reason::text AS close_reason,
      (ofr.ghost_at IS NOT NULL) AS ghost,
      public._offer_actor_label(ofr.last_actor_role) AS last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      ofr.backup_queued_at,
      coalesce(c.full_name, p.full_name) AS tenant_name,
      adv.full_name AS advisor_name,
      adv.phone_number AS advisor_phone,
      l.title AS listing_title, l.price::text AS listing_price
    FROM public.offers ofr
    JOIN public.listings l ON l.id = ofr.listing_id
    JOIN public.customers c ON c.id = ofr.customer_id
    LEFT JOIN public.profiles p ON p.id = c.profile_id
    LEFT JOIN public.property_requirements r ON r.id = ofr.requirement_id
    LEFT JOIN public.profiles adv ON adv.id = r.current_advisor_id
    WHERE coalesce(l.local_broker_id, l.owner_id) = auth.uid()
      -- A draft is between the customer and their advisor.
      AND ofr.status IS DISTINCT FROM 'draft'
      AND (
        coalesce(p_bucket, 'all') = 'all'
        OR (p_bucket = 'pending' AND ofr.status IN ('submitted', 'countered'))
        OR (p_bucket = 'accepted' AND ofr.status = 'accepted')
        OR (p_bucket = 'declined' AND ofr.status IN ('rejected', 'withdrawn', 'fell_through', 'expired'))
      )
      AND (p_cursor_updated_at IS NULL OR (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id))
    ORDER BY ofr.updated_at DESC, ofr.id DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$function$
;

CREATE OR REPLACE FUNCTION public.report_fall_through(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_o             record;
  v_role          public."OfferActorRole";
  v_recipient     uuid;
  v_actor_name    text;
  b               record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  SELECT o.id, o.listing_id, o.status, o.backup_queued_at,
         c.profile_id AS customer_profile,
         coalesce(l.local_broker_id, l.owner_id) AS responder,
         l.is_single_unit, l.is_high_value, l.title, l.status AS listing_status
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    LEFT JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  v_role := public._offer_actor_role(public._offer_party(p_offer_id, v_uid));
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;
  IF v_o.status IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'not_accepted' USING ERRCODE = 'P0001'; END IF;

  -- The offer itself always closes — a backup tenant's arrangement genuinely can
  -- collapse, and that report must be recorded either way (audit trail).
  PERFORM public._transition_offer(p_offer_id, 'fell_through', v_uid);
  UPDATE public.offers SET last_actor_role = v_role WHERE id = p_offer_id;
  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
  VALUES (p_offer_id, v_uid, v_role, 'fell_through');

  -- Tier-aware reopen. B3 GUARD: only the offer that HOLDS the reserve may collapse
  -- it. A backup-queued offer is by definition not the holder; reporting its
  -- fall-through leaves the listing, the reserve and the rest of the queue alone.
  IF v_o.is_single_unit AND v_o.backup_queued_at IS NULL THEN
    IF v_o.listing_status = 'reserved' THEN
      UPDATE public.listings
         SET status = 'active', reserved_at = NULL, reserved_deadline_at = NULL,
             reservation_extension_used = false, updated_at = now()
       WHERE id = v_o.listing_id AND status = 'reserved';

      FOR b IN
        SELECT o2.id, c2.profile_id AS recipient
          FROM public.offers o2 LEFT JOIN public.customers c2 ON c2.id = o2.customer_id
         WHERE o2.listing_id = v_o.listing_id AND o2.backup_queued_at IS NOT NULL
      LOOP
        UPDATE public.offers SET backup_queued_at = NULL, updated_at = now() WHERE id = b.id;
        INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
        VALUES (b.recipient, 'reservation_lapsed',
                jsonb_build_object('offer_id', b.id, 'listing_id', v_o.listing_id),
                'Listing available again',
                'A reservation on a listing you offered on fell through — the listing is open again and your offer is active.',
                '/offers/' || b.id);
      END LOOP;

    ELSIF v_o.listing_status = 'under_offer' THEN
      -- Tier 1: reopen to active only if no other accepted offer remains.
      IF NOT EXISTS (SELECT 1 FROM public.offers
                      WHERE listing_id = v_o.listing_id AND status = 'accepted' AND id <> p_offer_id) THEN
        UPDATE public.listings SET status = 'active', updated_at = now()
         WHERE id = v_o.listing_id AND status = 'under_offer';
      END IF;
    END IF;
  END IF;

  -- Notify the counterparty ("not a terms rejection").
  v_recipient := CASE WHEN v_role = 'customer' THEN v_o.responder ELSE v_o.customer_profile END;
  SELECT full_name INTO v_actor_name FROM public.profiles WHERE id = v_uid;
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_fell_through',
          jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id),
          'Arrangement fell through',
          coalesce(v_actor_name, 'The other party')
            || ' reported the accepted offer fell through — this is not a rejection of your terms. '
            || CASE WHEN v_o.backup_queued_at IS NOT NULL
                    THEN 'This offer was a backup — the listing stays reserved for the tenant who signed first.'
                    WHEN v_o.is_high_value THEN 'Your GezaLink advisor will follow up on next steps.'
                    ELSE 'The listing is open again for new offers.' END,
          '/offers/' || p_offer_id);

  PERFORM public._notify_offer_advisor(
    p_offer_id, 'offer_fell_through_advisor', 'Accepted offer fell through',
    CASE WHEN v_o.backup_queued_at IS NOT NULL
         THEN 'A BACKUP offer on "' || coalesce(v_o.title, 'a listing')
              || '" fell through — the listing''s reserve is unaffected and still held by the signing tenant.'
         ELSE 'An accepted offer on "' || coalesce(v_o.title, 'a listing')
              || '" fell through — re-coordinate with the parties and re-market the listing.' END,
    ARRAY[v_uid, v_recipient]);

  RETURN jsonb_build_object('status', 'fell_through', 'state', 'fell_through',
                            'recipient_id', v_recipient, 'backup_queued', (v_o.backup_queued_at IS NOT NULL));
END
$function$
;

CREATE OR REPLACE FUNCTION public.respond_offer(p_offer_id uuid, p_action text, p_counter_amount numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_side text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  -- A missing offer and one the caller is not a party to are different codes, as
  -- they always were (offer_not_found / forbidden).
  IF NOT EXISTS (SELECT 1 FROM public.offers WHERE id = p_offer_id) THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_side := public._offer_party(p_offer_id, v_uid);
  IF v_side IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;

  IF v_side = 'tenant' THEN PERFORM set_config('gezalink.actor_kind', 'customer', true); END IF;
  RETURN public._apply_offer_response(p_offer_id, public._offer_actor_role(v_side), p_action, p_counter_amount, v_uid);
END
$function$
;

CREATE OR REPLACE FUNCTION public.respond_offer_on_behalf(p_offer_id uuid, p_on_behalf_of text, p_action text, p_counter_amount numeric DEFAULT NULL::numeric, p_call_outcome text DEFAULT NULL::text, p_verbal_consent text DEFAULT NULL::text, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_role    text;
  v_o       record;
  v_call    uuid;
  v_type    public."OnBehalfActionType";
  v_result  jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT p.role::text INTO v_role FROM public.profiles p
   WHERE p.id = v_uid AND p.assignment_status <> 'revoked' AND p.deleted_at IS NULL;
  IF v_role IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001'; END IF;

  IF p_on_behalf_of NOT IN ('tenant', 'owner') THEN RAISE EXCEPTION 'invalid_party' USING ERRCODE = 'P0001'; END IF;
  IF p_verbal_consent IS NULL OR btrim(p_verbal_consent) = '' THEN
    RAISE EXCEPTION 'consent_required' USING ERRCODE = 'P0001';
  END IF;
  IF p_call_outcome IS NULL OR p_call_outcome NOT IN ('reached_declined', 'reached_continuing', 'unreachable_documented') THEN
    RAISE EXCEPTION 'invalid_call_outcome' USING ERRCODE = 'P0001';
  END IF;
  IF p_action NOT IN ('counter', 'accept', 'decline') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.listing_id, r.current_advisor_id, l.sub_city_id, sc.city_id
    INTO v_o
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
    LEFT JOIN public.property_requirements r ON r.id = o.requirement_id
   WHERE o.id = p_offer_id;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  IF p_on_behalf_of = 'owner' THEN
    IF v_role = 'advisor' THEN
      RAISE EXCEPTION 'advisor_cannot_act_for_property_side' USING ERRCODE = 'P0001';
    ELSIF v_role = 'intake_agent' THEN
      IF NOT EXISTS (SELECT 1 FROM public.intake_city_assignments a
                      WHERE a.profile_id = v_uid AND a.city_id = v_o.city_id) THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_role = 'subcity_admin' THEN
      IF NOT EXISTS (SELECT 1 FROM public.subcity_admin_profiles s
                      WHERE s.id = v_uid AND s.assigned_sub_city_id = v_o.sub_city_id) THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_role <> 'super_admin' THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF v_role = 'advisor' THEN
      IF v_o.current_advisor_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'not_your_offer' USING ERRCODE = 'P0001';
      END IF;
    ELSIF v_role <> 'super_admin' THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_type := CASE p_action WHEN 'counter' THEN 'offer_counter' WHEN 'accept' THEN 'offer_accept' ELSE 'offer_reject' END;

  -- Audit FIRST: the call record the offer_events row references. A refused
  -- response (wrong turn, closed offer) rolls it back with the rest.
  INSERT INTO public.on_behalf_actions (
    agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) VALUES (
    v_uid, p_offer_id, v_o.listing_id, v_type, p_on_behalf_of::public."CallCenterOnBehalfParty",
    CASE WHEN p_action = 'counter' THEN p_counter_amount END,
    p_call_outcome::public."CallCenterActionOutcome", btrim(p_verbal_consent),
    nullif(btrim(coalesce(p_call_reference, '')), '')
  ) RETURNING id INTO v_call;

  v_result := public._apply_offer_response(
    p_offer_id, public._offer_actor_role(p_on_behalf_of), p_action, p_counter_amount, v_uid, v_uid, v_call);
  RETURN v_result || jsonb_build_object('call_record_id', v_call);
END
$function$
;

CREATE OR REPLACE FUNCTION public.save_agreement_draft(p_client_draft_id text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor     uuid := auth.uid();
  v_role      public."UserRole";
  v_existing  record;
  v_offer     record;
  v_offer_id  uuid;
  v_txt       text := nullif(btrim(coalesce(p_payload->>'offer_id', '')), '');
  v_lead_txt  text := nullif(btrim(coalesce(p_payload->>'lead_id', '')), '');
  v_list_txt  text := nullif(btrim(coalesce(p_payload->>'listing_id', '')), '');
  v_agreement uuid;
  v_filled    boolean;
  v_device_at timestamptz := coalesce((p_payload->>'device_filled_at')::timestamptz, now());
  v_uuid_re   constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF v_actor IS NULL OR NOT public._profile_active(v_actor) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  IF nullif(btrim(coalesce(p_client_draft_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = v_actor;

  IF (v_txt IS NOT NULL AND v_txt !~* v_uuid_re)
     OR (v_lead_txt IS NOT NULL AND v_lead_txt !~* v_uuid_re)
     OR (v_list_txt IS NOT NULL AND v_list_txt !~* v_uuid_re) THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  IF v_txt IS NOT NULL THEN
    v_offer_id := v_txt::uuid;
  ELSIF v_lead_txt IS NOT NULL AND v_list_txt IS NOT NULL THEN
    v_offer_id := public._resolve_lead_offer(v_lead_txt::uuid, v_list_txt::uuid);
  ELSE
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT o.id, o.listing_id INTO v_offer FROM public.offers o WHERE o.id = v_offer_id;
  IF v_offer.id IS NULL THEN
    RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_filled := (p_payload->>'owner_name') IS NOT NULL AND (p_payload->>'owner_phone') IS NOT NULL
    AND (p_payload->>'tenant_name') IS NOT NULL AND (p_payload->>'tenant_phone') IS NOT NULL
    AND (p_payload->>'agreed_amount') IS NOT NULL;

  SELECT * INTO v_existing FROM public.agreements WHERE client_draft_id = p_client_draft_id FOR UPDATE;

  IF v_existing.id IS NULL THEN
    INSERT INTO public.agreements (
      client_draft_id, listing_id, showing_request_id, offer_id, filled_by_id,
      owner_name, owner_phone, tenant_name, tenant_phone, agreed_amount,
      lease_period_months, other_terms, device_filled_at, fill_lat, fill_lng,
      status, updated_at
    ) VALUES (
      p_client_draft_id, v_offer.listing_id,
      nullif(p_payload->>'showing_request_id', '')::uuid, v_offer.id,
      v_actor,
      p_payload->>'owner_name', p_payload->>'owner_phone', p_payload->>'tenant_name', p_payload->>'tenant_phone',
      nullif(p_payload->>'agreed_amount', '')::numeric,
      nullif(p_payload->>'lease_period_months', '')::int, p_payload->>'other_terms',
      v_device_at, nullif(p_payload->>'fill_lat', '')::numeric, nullif(p_payload->>'fill_lng', '')::numeric,
      CASE WHEN v_filled THEN 'filled' ELSE 'draft' END::public."AgreementStatus", now()
    ) RETURNING id INTO v_agreement;

    -- The gate reads the row just inserted; a refusal rolls the insert back.
    PERFORM public._require_agreement_capturer(v_agreement, 'create');

    INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    VALUES (v_agreement, v_actor, v_role, 'drafted', v_device_at);
    IF v_filled THEN
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'filled', v_device_at);
      -- Discrete, timestamped anti-leakage boundary event (Objective 3).
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'contact_exchanged', v_device_at);
    END IF;
  ELSE
    v_agreement := v_existing.id;
    -- Someone else's draft: never editable, never adoptable.
    IF v_existing.filled_by_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
    END IF;
    IF v_existing.offer_id IS DISTINCT FROM v_offer.id THEN
      RAISE EXCEPTION 'agreement_frozen_field' USING ERRCODE = 'P0001';
    END IF;
    PERFORM public._require_agreement_capturer(v_agreement, 'edit');

    UPDATE public.agreements SET
      showing_request_id = coalesce(nullif(p_payload->>'showing_request_id', '')::uuid, showing_request_id),
      owner_name = coalesce(p_payload->>'owner_name', owner_name),
      owner_phone = coalesce(p_payload->>'owner_phone', owner_phone),
      tenant_name = coalesce(p_payload->>'tenant_name', tenant_name),
      tenant_phone = coalesce(p_payload->>'tenant_phone', tenant_phone),
      agreed_amount = coalesce(nullif(p_payload->>'agreed_amount', '')::numeric, agreed_amount),
      lease_period_months = coalesce(nullif(p_payload->>'lease_period_months', '')::int, lease_period_months),
      other_terms = coalesce(p_payload->>'other_terms', other_terms),
      device_filled_at = v_device_at,
      fill_lat = coalesce(nullif(p_payload->>'fill_lat', '')::numeric, fill_lat),
      fill_lng = coalesce(nullif(p_payload->>'fill_lng', '')::numeric, fill_lng),
      -- Never regress status: a later sync of an earlier draft edit must not undo
      -- tenant_signed / owner_signed / photo_uploaded already recorded.
      status = CASE WHEN v_filled AND status = 'draft' THEN 'filled'::public."AgreementStatus" ELSE status END,
      updated_at = now()
    WHERE id = v_existing.id;

    IF v_filled AND v_existing.status = 'draft' THEN
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'filled', v_device_at);
      INSERT INTO public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      VALUES (v_agreement, v_actor, v_role, 'contact_exchanged', v_device_at);
    END IF;
  END IF;

  RETURN jsonb_build_object('id', v_agreement, 'status',
    (SELECT a.status FROM public.agreements a WHERE a.id = v_agreement));
END
$function$
;

CREATE OR REPLACE FUNCTION public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b            uuid := public._require_showing_executor(p_showing_id);
  v_sr         record;
  v_dist       numeric := NULL;
  v_suspicious boolean := true;   -- an unverifiable location is suspicious
  v_started    timestamptz;
  v_code       text;
  v_title      text;
BEGIN
  SELECT sr.id, sr.status, sr.started_at, sr.start_lat, c.profile_id AS customer_profile, sr.verification_code,
         l.lat AS list_lat, l.lng AS list_lng, l.title AS list_title
    INTO v_sr
    FROM public.showing_requests sr
    JOIN public.listings l ON l.id = sr.listing_id
    LEFT JOIN public.customers c ON c.id = sr.customer_id
   WHERE sr.id = p_showing_id;
  IF v_sr.id IS NULL THEN
    RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_sr.status IN ('completed', 'cancelled', 'no_show') THEN
    RAISE EXCEPTION 'already_finished' USING ERRCODE = 'P0001';
  END IF;
  -- Idempotent: a repeat tap must not overwrite the recorded start time / GPS / flag.
  IF v_sr.status = 'in_progress' THEN
    RETURN jsonb_build_object('started_at', v_sr.started_at, 'located', (v_sr.start_lat IS NOT NULL), 'fresh', false);
  END IF;

  -- Soft geofence (~300 m). Missing GPS or missing listing coordinates stays flagged.
  IF p_lat IS NOT NULL AND p_lng IS NOT NULL AND v_sr.list_lat IS NOT NULL AND v_sr.list_lng IS NOT NULL THEN
    v_dist := 2 * 6371000 * asin(sqrt(
      power(sin(radians(v_sr.list_lat - p_lat) / 2), 2) +
      cos(radians(p_lat)) * cos(radians(v_sr.list_lat)) *
      power(sin(radians(v_sr.list_lng - p_lng) / 2), 2)));
    v_suspicious := v_dist > 300;
  END IF;

  v_started := now();
  -- A showing booked before Phase 2.6 may still be `requested`; the legal path
  -- to in_progress goes through confirmed.
  IF v_sr.status = 'requested' THEN
    PERFORM public._transition_showing(p_showing_id, 'confirmed', b);
  END IF;
  -- Stamps executed_by_id = the executor (_transition_showing).
  PERFORM public._transition_showing(p_showing_id, 'in_progress', b);
  UPDATE public.showing_requests
     SET started_at = v_started, start_lat = p_lat, start_lng = p_lng,
         is_suspicious_location = v_suspicious, updated_at = now()
   WHERE id = p_showing_id
   RETURNING verification_code INTO v_code;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('showing_started', 'showing_request', p_showing_id, b,
          jsonb_build_object('status', 'in_progress', 'started_at', v_started, 'lat', p_lat, 'lng', p_lng,
                             'distance_m', round(v_dist), 'location_verified', NOT v_suspicious));

  v_title := v_sr.list_title;
  IF v_sr.customer_profile IS NOT NULL THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_sr.customer_profile, 'showing_started',
            jsonb_build_object('showing_id', p_showing_id, 'code', coalesce(v_code, '')),
            'Your representative has arrived',
            'Your Gezalink representative is at "' || coalesce(v_title, 'the property') || '". '
              || CASE WHEN v_code IS NOT NULL THEN 'Show them your code: ' || v_code || '.'
                      ELSE 'Have your showing code ready.' END,
            '/applications');
  END IF;

  RETURN jsonb_build_object('started_at', v_started, 'located', (p_lat IS NOT NULL),
                            'location_verified', NOT v_suspicious, 'fresh', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public.submit_offer(p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_l         record;
  v_recipient uuid;
  v_name      text;
  v_customer  uuid;
  v_req       uuid;
  v_advisor   uuid;
  v_offer     uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  -- Tier 1: a listing under offer still takes new offers; only `reserved` blocks them.
  SELECT l.id, l.price, l.owner_id, l.local_broker_id, l.is_single_unit, l.purpose INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id AND l.is_public = true
     AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL;
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_found' USING ERRCODE = 'P0002'; END IF;

  v_recipient := coalesce(v_l.local_broker_id, v_l.owner_id);
  IF v_recipient = v_uid THEN RAISE EXCEPTION 'own_listing' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  PERFORM set_config('gezalink.actor_kind', 'customer', true);
  SELECT p.full_name INTO v_name FROM public.profiles p WHERE p.id = v_uid;
  v_customer := public._find_or_create_customer(v_uid, NULL, NULL, NULL, NULL, v_name, v_uid);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id
                AND o.customer_id = v_customer
                AND o.status IN ('draft', 'submitted', 'countered')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  v_req := public._find_or_create_requirement(v_customer, p_listing_id, 'send_offer', v_uid);
  -- `active` needs a purpose, and a requirement attached under D5 can predate it
  -- (NULL until qualified): the offer's own listing supplies it.
  UPDATE public.property_requirements SET purpose = v_l.purpose WHERE id = v_req AND purpose IS NULL;
  v_advisor := public._offer_requirement_ready(v_req, v_uid);

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_customer, v_req, p_occupant_count, p_move_in_date, p_move_in_end,
      p_lease_duration_months, nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
      p_amount, p_amount,
      'submitted', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount)
  VALUES (v_offer, v_uid, 'customer', 'offer', p_amount);

  INSERT INTO public.inquiries (channel, listing_id, customer_id, requirement_id, profile_id, contact_name,
                                handled_at, handled_by_id, outcome)
  VALUES ('send_offer', p_listing_id, v_customer, v_req, v_uid, nullif(btrim(coalesce(v_name, '')), ''),
          now(), NULL, 'linked');

  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_received',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'New offer received',
          coalesce(v_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || v_offer);
  PERFORM public._notify_offer_advisor(
    v_offer, 'offer_assigned', 'New offer to advise',
    coalesce(v_name, 'A buyer') || ' submitted an offer — follow up with the owner.',
    ARRAY[v_uid, v_recipient]);

  RETURN v_offer;
END
$function$
;

CREATE OR REPLACE FUNCTION public.submit_offer_on_behalf(p_requirement_id uuid, p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := public._require_staff(ARRAY['advisor', 'super_admin']);
  v_req       record;
  v_l         record;
  v_recipient uuid;
  v_offer     uuid;
  v_call      uuid;
  v_name      text;
BEGIN
  IF p_verbal_consent IS NULL OR btrim(p_verbal_consent) = '' THEN
    RAISE EXCEPTION 'consent_required' USING ERRCODE = 'P0001';
  END IF;

  SELECT r.id, r.status, r.customer_id, r.current_advisor_id, c.profile_id AS customer_profile, c.full_name
    INTO v_req
    FROM public.property_requirements r JOIN public.customers c ON c.id = r.customer_id
   WHERE r.id = p_requirement_id;
  IF v_req.id IS NULL THEN RAISE EXCEPTION 'requirement_not_found' USING ERRCODE = 'P0002'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid AND p.role = 'super_admin')
     AND v_req.current_advisor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.status NOT IN ('active', 'paused') THEN
    RAISE EXCEPTION 'requirement_not_active' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.customer_profile IS NULL THEN
    RAISE EXCEPTION 'customer_not_registered' USING ERRCODE = 'P0001';
  END IF;

  SELECT l.id, l.price, l.is_single_unit, coalesce(l.local_broker_id, l.owner_id) AS responder INTO v_l
    FROM public.listings l
   WHERE l.id = p_listing_id AND l.status IN ('active', 'under_offer') AND l.deleted_at IS NULL;
  IF v_l.id IS NULL THEN RAISE EXCEPTION 'listing_not_available' USING ERRCODE = 'P0001'; END IF;
  v_recipient := v_l.responder;
  PERFORM public._check_offer_terms(v_l.price, p_amount, p_occupant_count, p_move_in_date, p_move_in_end);

  IF EXISTS (SELECT 1 FROM public.offers o
              WHERE o.listing_id = p_listing_id AND o.customer_id = v_req.customer_id
                AND o.status IN ('draft', 'submitted', 'countered', 'accepted')) THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END IF;

  -- Audit FIRST: the call record the offer_events row references.
  INSERT INTO public.on_behalf_actions (
    agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) VALUES (
    v_uid, NULL, p_listing_id, 'offer_submit', 'tenant', p_amount,
    'reached_continuing', btrim(p_verbal_consent), nullif(btrim(coalesce(p_call_reference, '')), '')
  ) RETURNING id INTO v_call;

  BEGIN
    INSERT INTO public.offers (
      listing_id, customer_id, requirement_id, occupant_count, move_in_date, move_in_end_date,
      lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
      status, last_actor_role, is_single_unit, updated_at
    ) VALUES (
      p_listing_id, v_req.customer_id, p_requirement_id, p_occupant_count,
      p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false), p_amount, p_amount,
      'submitted', 'customer', coalesce(v_l.is_single_unit, true), now()
    ) RETURNING id INTO v_offer;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'offer_exists' USING ERRCODE = 'P0001';
  END;

  UPDATE public.on_behalf_actions SET offer_id = v_offer WHERE id = v_call;

  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
  VALUES (v_offer, v_req.customer_profile, 'customer', 'offer', p_amount, 'call_center', v_uid, v_call);

  INSERT INTO public.requirement_listings (requirement_id, listing_id, status, source, added_by_id)
  VALUES (p_requirement_id, p_listing_id, 'interested', 'offer', v_uid)
  ON CONFLICT (requirement_id, listing_id) DO UPDATE
     SET status = CASE WHEN requirement_listings.status = 'suggested' THEN 'interested'::public."RequirementListingStatus"
                       ELSE requirement_listings.status END,
         updated_at = now();

  v_name := coalesce(v_req.full_name, 'A tenant');
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_recipient, 'offer_received',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'New offer received',
          v_name || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
          '/offers/' || v_offer);
  INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  VALUES (v_req.customer_profile, 'offer_submitted_on_behalf',
          jsonb_build_object('offer_id', v_offer, 'listing_id', p_listing_id, 'amount', p_amount),
          'Offer sent on your behalf',
          'Your advisor sent an offer of ' || to_char(p_amount, 'FM999,999,999') || ' ETB, as you agreed on the call.',
          '/offers/' || v_offer);
  PERFORM public._notify_offer_advisor(v_offer, 'offer_assigned', 'Offer submitted',
          'An offer was submitted on your customer''s requirement.', ARRAY[v_uid, v_recipient]);

  RETURN jsonb_build_object('offer_id', v_offer, 'call_record_id', v_call);
END
$function$
;

CREATE OR REPLACE FUNCTION public.verify_broker_showing_code(p_showing_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b    uuid := public._require_showing_executor(p_showing_id);
  v_sr record;
BEGIN
  SELECT id, status, verification_code, code_verified_at INTO v_sr
    FROM public.showing_requests WHERE id = p_showing_id;
  IF v_sr.id IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_sr.code_verified_at IS NOT NULL THEN RETURN jsonb_build_object('verified', true); END IF;
  IF v_sr.status IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'not_started' USING ERRCODE = 'P0001'; END IF;
  IF v_sr.verification_code IS NULL THEN RAISE EXCEPTION 'no_code' USING ERRCODE = 'P0001'; END IF;
  IF v_sr.verification_code <> regexp_replace(coalesce(p_code, ''), '\s', '', 'g') THEN
    RAISE EXCEPTION 'code_mismatch' USING ERRCODE = 'P0003';
  END IF;

  UPDATE public.showing_requests
     SET client_confirmed = true, code_verified_at = now(),
         last_client_interaction_at = now(), updated_at = now()
   WHERE id = p_showing_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
  VALUES ('showing_verified', 'showing_request', p_showing_id, b, jsonb_build_object('code_verified', true));

  RETURN jsonb_build_object('verified', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public.withdraw_offer(p_offer_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_o         record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;
  SELECT o.id, o.listing_id, o.status, coalesce(l.local_broker_id, l.owner_id) AS responder INTO v_o
    FROM public.offers o JOIN public.listings l ON l.id = o.listing_id
   WHERE o.id = p_offer_id FOR UPDATE OF o;
  IF v_o.id IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;
  IF public._offer_party(p_offer_id, v_uid) IS DISTINCT FROM 'tenant' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0001';
  END IF;
  IF v_o.status IS NULL OR v_o.status NOT IN ('draft', 'submitted', 'countered') THEN
    RAISE EXCEPTION 'offer_closed' USING ERRCODE = 'P0001';
  END IF;

  PERFORM public._transition_offer(p_offer_id, 'withdrawn', v_uid, 'customer_withdrew');
  INSERT INTO public.offer_events (offer_id, actor_id, actor_role, type)
  VALUES (p_offer_id, v_uid, 'customer', 'withdraw');

  -- The property side never saw a draft, so it is not told one was withdrawn.
  IF v_o.status <> 'draft' THEN
    INSERT INTO public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    VALUES (v_o.responder, 'offer_withdrawn',
            jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_o.listing_id),
            'Offer withdrawn', 'A tenant withdrew their offer.', '/offers/' || p_offer_id);
  END IF;
  PERFORM public._notify_offer_advisor(p_offer_id, 'offer_withdrawn_advisor', 'Offer withdrawn',
          'Your customer withdrew their offer.', ARRAY[v_uid, v_o.responder]);
END
$function$
;


-- ===========================================================================
-- Ownership and grants for the three new helpers (same shape as 20261007100000)
-- ===========================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    ALTER FUNCTION public._offer_actor_role(text) OWNER TO gezalink_owner;
    ALTER FUNCTION public._offer_actor_label("OfferActorRole") OWNER TO gezalink_owner;
    ALTER FUNCTION public._is_my_customer(uuid) OWNER TO gezalink_owner;
  END IF;

  REVOKE ALL ON FUNCTION public._offer_actor_role(text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public._offer_actor_label("OfferActorRole") FROM PUBLIC;
  REVOKE ALL ON FUNCTION public._is_my_customer(uuid) FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public._offer_actor_role(text) TO service_role;
    GRANT EXECUTE ON FUNCTION public._offer_actor_label("OfferActorRole") TO service_role;
    GRANT EXECUTE ON FUNCTION public._is_my_customer(uuid) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public._offer_actor_role(text) TO authenticated;
    GRANT EXECUTE ON FUNCTION public._offer_actor_label("OfferActorRole") TO authenticated;
    GRANT EXECUTE ON FUNCTION public._is_my_customer(uuid) TO authenticated;
  END IF;
END
$$;

-- ===========================================================================
-- Post-conditions. Any failure aborts the whole transaction.
-- ===========================================================================
DO $$
DECLARE
  n bigint;
  r record;
BEGIN
  -- No function body may still name a dropped table, column, label or type. plpgsql resolves these
  -- at run time, so this is the only place a missed rewrite would be caught before a user hits it.
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
       AND pg_get_functiondef(p.oid) ~* (
         '(\mstatus_v2\M|\moutcome_v2\M|\massigned_rep_id\M|\massigned_advisor_id\M|\massigned_subcity_admin_id\M|'
         || '\massigned_broker_id\M|\mowner_confirmed\M|\mcall_center_agent\M|\mdirect_owner\M|'
         || '"(OfferStatusV2|ShowingStatusV2|ShowingOutcomeV2|LeadStatus|LeadSource|LeadClosureReason|ContactAttemptStatus|'
         || 'PropertyRequestStatus|CallbackReason|CallbackStatus|OfferAdvisorActionType)"|'
         || 'public\.(leads|contact_attempts|property_requests|callbacks|offer_advisor_actions|lead_submission_log|'
         || 'customer_contact_points|customer_identities)\M|\mfrom\s+(leads|contact_attempts|callbacks|property_requests)\M)')
       -- the three RPCs that keep the v2 JSON *keys* for the shipped builds, and the lead_id payload alias
       AND p.proname NOT IN ('get_my_appointments', 'get_broker_showing', 'list_broker_slots', 'save_agreement_draft')
  LOOP
    RAISE EXCEPTION '5.3 post-check: % still names a dropped identifier', r.sig;
  END LOOP;

  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
       AND p.proname IN ('get_my_appointments', 'get_broker_showing', 'list_broker_slots')
       AND pg_get_functiondef(p.oid) ~* '(\.status_v2\M|\.outcome_v2\M|\massigned_rep_id\M|\mowner_confirmed\M|public\.leads\M)'
  LOOP
    RAISE EXCEPTION '5.3 post-check: % reads a dropped column', r.sig;
  END LOOP;

  SELECT count(*) INTO n FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
   WHERE t.typname = 'UserRole' AND e.enumlabel IN ('call_center_agent', 'direct_owner');
  IF n > 0 THEN RAISE EXCEPTION '5.3 post-check: UserRole still carries a retired label'; END IF;

  IF to_regclass('public.leads') IS NOT NULL OR to_regclass('public.contact_attempts') IS NOT NULL
     OR to_regclass('public.customer_identities') IS NOT NULL THEN
    RAISE EXCEPTION '5.3 post-check: a legacy table survived';
  END IF;
  IF to_regclass('public.legacy_record_map') IS NULL OR to_regclass('public.legacy_crm_archive') IS NULL THEN
    RAISE EXCEPTION '5.3 post-check: the permanent legacy tables must survive';
  END IF;

  -- The guard triggers moved with the column; a trigger still watching status_v2 would be a dead guard.
  SELECT count(*) INTO n FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgname IN ('trg_offer_transition_guard', 'trg_showing_transition_guard')
     AND pg_get_triggerdef(t.oid) LIKE '%''status''%';
  IF n <> 2 THEN RAISE EXCEPTION '5.3 post-check: expected both transition guards on "status", found %', n; END IF;
END
$$;
