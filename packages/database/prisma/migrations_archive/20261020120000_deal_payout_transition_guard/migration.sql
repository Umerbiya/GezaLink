-- Oct-19 plan P2.1, part 2 of 3 (docs/oct_19/implementation_plan.md): transition guards for
-- DEAL verification (listing_transactions.verification_status) and PAYOUT (payout_requests.status).
-- Builds on 20261020110000_listing_transition_guard (workflow_guard_mode, the mode-aware
-- fn_guard_status_transition, workflow_transition_violations). Both ship in LOG mode; the
-- rollout and the enforce statement are described there.
--
-- Edges (read from finance.ts / payouts.ts; permissive, nothing here is tighter than the code):
--   deal    pending_financial_verification -> verified | rejected
--           (verified and rejected are terminal TODAY; P3.1 adds correction_requested/abandoned.)
--   payout  pending  -> approved | payment_submitted | rejected
--           approved -> payment_submitted | settled | rejected
--           payment_submitted -> settled | rejected
--           (settled and rejected are terminal. City/company receipts are INSERTed as settled,
--           which a status guard does not see.)
--
-- Writers: _transition_deal / _transition_payout / _reject_open_payouts. No SQL function in the
-- tree updates either status (close_broker_deal_v2 only inserts), so there are no SQL writers
-- to rewrite; the TS writers in finance.ts and payouts.ts are routed in the same change.

INSERT INTO "public"."workflow_transitions" ("entity", "from_status", "to_status") VALUES
    ('deal',   'pending_financial_verification', 'verified'),
    ('deal',   'pending_financial_verification', 'rejected'),
    ('payout', 'pending',           'approved'),
    ('payout', 'pending',           'payment_submitted'),
    ('payout', 'pending',           'rejected'),
    ('payout', 'approved',          'payment_submitted'),
    ('payout', 'approved',          'settled'),
    ('payout', 'approved',          'rejected'),
    ('payout', 'payment_submitted', 'settled'),
    ('payout', 'payment_submitted', 'rejected');

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM public.workflow_transitions WHERE entity IN ('deal', 'payout') LOOP
    IF r.entity = 'deal' THEN
      PERFORM r.from_status::public."DealVerificationStatus", r.to_status::public."DealVerificationStatus";
    ELSE
      PERFORM r.from_status::public."PayoutStatus", r.to_status::public."PayoutStatus";
    END IF;
  END LOOP;
END
$$;

INSERT INTO "public"."workflow_guard_mode" ("entity", "mode") VALUES ('deal', 'log'), ('payout', 'log');

CREATE FUNCTION public._transition_deal(
  p_id   uuid,
  p_to   "DealVerificationStatus",
  p_from "DealVerificationStatus" DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public."DealVerificationStatus";
BEGIN
  SELECT t.verification_status INTO v_cur FROM public.listing_transactions t WHERE t.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'deal', true);
  UPDATE public.listing_transactions SET verification_status = p_to WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$;

CREATE FUNCTION public._transition_payout(
  p_id   uuid,
  p_to   "PayoutStatus",
  p_from "PayoutStatus" DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public."PayoutStatus";
BEGIN
  SELECT p.status INTO v_cur FROM public.payout_requests p WHERE p.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payout_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cur IS NOT DISTINCT FROM p_to OR (p_from IS NOT NULL AND v_cur IS DISTINCT FROM p_from) THEN
    RETURN false;
  END IF;
  PERFORM set_config('gezalink.transition', 'payout', true);
  UPDATE public.payout_requests SET status = p_to WHERE id = p_id;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN true;
END
$function$;

-- Rejects every not-yet-settled payout of a deal (a rejected deal, a reversal adjustment).
-- Returns how many were rejected. Settled and already-rejected rows are left alone.
CREATE FUNCTION public._reject_open_payouts(p_transaction_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_n integer;
BEGIN
  PERFORM set_config('gezalink.transition', 'payout', true);
  UPDATE public.payout_requests SET status = 'rejected'
   WHERE transaction_id = p_transaction_id AND status IN ('pending', 'approved', 'payment_submitted');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('gezalink.transition', '', true);
  RETURN v_n;
END
$function$;

CREATE TRIGGER "trg_deal_transition_guard"
    BEFORE UPDATE OF "verification_status" ON "public"."listing_transactions"
    FOR EACH ROW WHEN (OLD."verification_status" IS DISTINCT FROM NEW."verification_status")
    EXECUTE FUNCTION public.fn_guard_status_transition('deal', 'verification_status');

CREATE TRIGGER "trg_payout_transition_guard"
    BEFORE UPDATE OF "status" ON "public"."payout_requests"
    FOR EACH ROW WHEN (OLD."status" IS DISTINCT FROM NEW."status")
    EXECUTE FUNCTION public.fn_guard_status_transition('payout', 'status');

DO $$
DECLARE
  f regprocedure;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_transition_deal', '_transition_payout', '_reject_open_payouts')
  LOOP
    IF has_owner THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END
$$;
