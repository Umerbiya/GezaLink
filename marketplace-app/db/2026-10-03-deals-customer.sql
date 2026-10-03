-- Deals, customer side
-- (Phase 2.8 of docs/new/implementation_plan/stage-2.md; mirrors Prisma migration
-- 20261003160000_workflow_deals).
--
-- confirm_closing_amount — signature unchanged — authorizes through the deal's offer's
-- CUSTOMER (customers.profile_id, falling back to offers.tenant_id) instead of the offer's
-- tenant_id alone. Function body only; idempotent; no schema change.
begin;

CREATE OR REPLACE FUNCTION public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
     WHERE o.id = v_txn.offer_id AND coalesce(c.profile_id, o.tenant_id) = v_uid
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
$$;

commit;
