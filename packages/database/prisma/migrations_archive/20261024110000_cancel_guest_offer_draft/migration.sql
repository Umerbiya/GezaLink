-- Oct-19 plan P5.3, part 2 of 2: cancel an unconfirmed guest offer draft.
--
-- A guest draft (P3.3) waits for the customer to open the SMS link. Until now the only way out was
-- to let the link lapse; the draft itself stayed `draft` and blocked a new one (`offer_exists`).
-- This withdraws the draft through `_transition_offer` (draft -> withdrawn, a legal edge), voids
-- every live link (so `get_guest_offer_for_token` / `confirm_guest_offer` answer
-- `guest_token_invalid`), and records the act in on_behalf_actions.
--
-- Same authority as drafting (`_guest_offer_authority`). Only a draft of a customer with no app
-- account can be cancelled here; a registered customer's draft is theirs to withdraw.

CREATE FUNCTION public.cancel_guest_offer_draft(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_o   record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001'; END IF;

  SELECT o.id, o.status, o.listing_id, o.requirement_id, o.current_amount, c.profile_id
    INTO v_o
    FROM public.offers o JOIN public.customers c ON c.id = o.customer_id
   WHERE o.id = p_offer_id
     FOR UPDATE OF o;
  IF v_o.id IS NULL OR v_o.status IS DISTINCT FROM 'draft' OR v_o.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'offer_draft_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public._guest_offer_authority(v_uid, v_o.requirement_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  UPDATE public.offer_guest_tokens SET used_at = now() WHERE offer_id = p_offer_id AND used_at IS NULL;
  PERFORM public._transition_offer(p_offer_id, 'withdrawn', v_uid, 'customer_withdrew');

  INSERT INTO public.on_behalf_actions (agent_id, offer_id, listing_id, action_type, on_behalf_of, counter_amount,
                                        call_outcome, verbal_consent_note)
  VALUES (v_uid, p_offer_id, v_o.listing_id, 'guest_offer_cancel', 'tenant', v_o.current_amount, 'reached_continuing',
          'Staff cancelled the unconfirmed guest offer draft; its confirmation link no longer works.');

  RETURN jsonb_build_object('offer_id', p_offer_id, 'state', 'withdrawn');
END
$function$;

DO $$
DECLARE
  f text := 'public.cancel_guest_offer_draft(uuid)';
  r text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f);
  END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END IF;
END
$$;
