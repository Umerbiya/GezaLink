-- Oct-19 plan P4.7 (audit G3): a dispute can be about a showing, a deal or a payout.
--
-- Before: disputes were keyed to showing_request_id only, with a mandatory frozen_amount, so a
-- disagreement about a deal's commission or a broker's payout had nowhere to live.
-- After: subject_type + subject_id name the object; showing_request_id stays for showing disputes
-- (and for existing rows) and is NULL for the others. frozen_amount is optional: showing (bypass)
-- and payout disputes freeze money (a dispute_hold ledger entry); deal disputes freeze nothing.
-- A payout under an open dispute cannot be approved, submitted or settled (trigger below, so no
-- writer can skip it); rejecting it is still allowed.
--
-- raise_dispute is the one writer for deal and payout disputes (showing disputes are still raised
-- by the bypass flag). Who may raise: super_admin, the city's admin and finance, and the payee
-- (the payout's payee; for a deal, its closer).

CREATE TYPE "public"."DisputeSubjectType" AS ENUM ('showing', 'deal', 'payout');

ALTER TABLE public.disputes
  ADD COLUMN subject_type "public"."DisputeSubjectType" NOT NULL DEFAULT 'showing',
  ADD COLUMN subject_id   uuid,
  ADD COLUMN city_id      uuid REFERENCES public.cities(id) ON DELETE SET NULL,
  ADD COLUMN raised_by_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

UPDATE public.disputes d
   SET subject_id = d.showing_request_id,
       city_id = (SELECT sc.city_id FROM public.showing_requests s
                    JOIN public.listings l ON l.id = s.listing_id
                    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
                   WHERE s.id = d.showing_request_id);

ALTER TABLE public.disputes
  ALTER COLUMN subject_id SET NOT NULL,
  ALTER COLUMN showing_request_id DROP NOT NULL,
  ALTER COLUMN frozen_amount DROP NOT NULL,
  ADD CONSTRAINT ck_dispute_subject CHECK (
    (subject_type = 'showing' AND showing_request_id IS NOT NULL AND subject_id = showing_request_id)
    OR (subject_type <> 'showing' AND showing_request_id IS NULL)),
  ADD CONSTRAINT ck_dispute_frozen CHECK (
    (subject_type = 'showing' AND frozen_amount IS NOT NULL)
    OR (subject_type = 'payout' AND frozen_amount IS NOT NULL)
    OR (subject_type = 'deal' AND frozen_amount IS NULL));

-- One open dispute per object.
CREATE UNIQUE INDEX uq_dispute_open_subject ON public.disputes (subject_type, subject_id) WHERE status = 'pending';
CREATE INDEX disputes_city_id_idx ON public.disputes (city_id);

-- A payout in dispute cannot move forward (reject stays possible).
CREATE OR REPLACE FUNCTION public._trg_payout_dispute_hold() RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status IN ('approved', 'payment_submitted', 'settled')
     AND EXISTS (SELECT 1 FROM public.disputes d
                  WHERE d.subject_type = 'payout' AND d.subject_id = NEW.id AND d.status = 'pending') THEN
    RAISE EXCEPTION 'payout_on_hold' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_payout_dispute_hold
  BEFORE UPDATE OF status ON public.payout_requests
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public._trg_payout_dispute_hold();

CREATE OR REPLACE FUNCTION public.raise_dispute(p_subject_type text, p_subject_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  b          uuid := auth.uid();
  v_role     public."UserRole";
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_payout   record;
  v_deal     record;
  v_city     uuid;
  v_payee    uuid;
  v_txn      uuid;
  v_amount   numeric;
  v_allowed  boolean;
  v_id       uuid;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  IF p_subject_type IS NULL OR p_subject_type NOT IN ('deal', 'payout') OR p_subject_id IS NULL THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 5 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.role INTO v_role FROM public.profiles p WHERE p.id = b;

  IF p_subject_type = 'payout' THEN
    SELECT pr.id, pr.payee_id, pr.amount, pr.status, pr.transaction_id, pr.city_id INTO v_payout
      FROM public.payout_requests pr WHERE pr.id = p_subject_id FOR UPDATE;
    IF v_payout.id IS NULL THEN RAISE EXCEPTION 'payout_not_found' USING ERRCODE = 'P0002'; END IF;
    v_city := v_payout.city_id; v_payee := v_payout.payee_id; v_txn := v_payout.transaction_id;
    v_amount := v_payout.amount;
  ELSE
    SELECT t.id, t.city_id, t.executed_by_id INTO v_deal
      FROM public.listing_transactions t WHERE t.id = p_subject_id;
    IF v_deal.id IS NULL THEN RAISE EXCEPTION 'deal_not_found' USING ERRCODE = 'P0002'; END IF;
    v_city := v_deal.city_id; v_payee := v_deal.executed_by_id; v_txn := v_deal.id;
  END IF;

  v_allowed := b = v_payee
    OR v_role = 'super_admin'
    OR (v_role = 'city_admin' AND public._staff_active(b, 'city_admin')
        AND EXISTS (SELECT 1 FROM public.city_admin_profiles c WHERE c.id = b AND c.assigned_city_id = v_city))
    OR (v_role = 'city_finance' AND public._staff_active(b, 'city_finance')
        AND EXISTS (SELECT 1 FROM public.city_finance_profiles c WHERE c.id = b AND c.assigned_city_id = v_city));
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003';
  END IF;

  IF p_subject_type = 'payout' AND v_payout.status NOT IN ('pending', 'approved', 'payment_submitted') THEN
    RAISE EXCEPTION 'payout_not_disputable' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.disputes d
              WHERE d.subject_type = p_subject_type::public."DisputeSubjectType"
                AND d.subject_id = p_subject_id AND d.status = 'pending') THEN
    RAISE EXCEPTION 'dispute_exists' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.disputes (subject_type, subject_id, city_id, raised_by_id, frozen_amount, reason, status)
  VALUES (p_subject_type::public."DisputeSubjectType", p_subject_id, v_city, b, v_amount, v_reason, 'pending')
  RETURNING id INTO v_id;

  IF p_subject_type = 'payout' THEN
    INSERT INTO public.transaction_ledger_entries (transaction_id, recipient_id, amount, entry_type, note)
    VALUES (v_txn, v_payee, v_amount, 'dispute_hold',
            'Payout on hold. Dispute ID: ' || v_id::text);
  END IF;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
  VALUES ('dispute_initiated', 'dispute', v_id, b,
          jsonb_build_object('subject_type', p_subject_type, 'subject_id', p_subject_id,
                             'frozen_amount', v_amount, 'transaction_id', v_txn),
          'Dispute raised on a ' || p_subject_type || ': ' || v_reason);

  RETURN jsonb_build_object('id', v_id, 'subject_type', p_subject_type, 'frozen_amount', v_amount);
END
$function$;

DO $$
DECLARE
  f text;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH f IN ARRAY ARRAY['public.raise_dispute(text,uuid,text)', 'public._trg_payout_dispute_hold()'] LOOP
    IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f); END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.raise_dispute(text,uuid,text) TO %I', r);
    END IF;
  END LOOP;
END
$$;
