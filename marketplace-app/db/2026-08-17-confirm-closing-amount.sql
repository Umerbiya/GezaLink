-- Gezalink: tenant confirmation of a premium-broker closing amount (§10, Phase 5).
--
-- After a premium-broker close, the transaction is `tenant_confirmation_status =
-- 'pending'` and the tenant is prompted "Confirm the agreed monthly rent is X ETB".
-- This RPC records their answer. The tenant is the offer's tenant OR the closing
-- lead's authenticated prospect (the two ways a close can reach a real profile).
-- A `mismatch` (or an unanswered `pending`) holds commission at verifyDeal until a
-- City Admin approves the variance exception.
--
-- Schema half in Prisma migration 20260817140000_premium_variance_gate. Idempotent.
-- APPLY after that migration.

begin;

create or replace function public.confirm_closing_amount(
  p_transaction_id uuid,
  p_agrees         boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_txn    record;
  v_ok     boolean;
  v_status public."TenantConfirmationStatus";
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select id, tenant_confirmation_status, offer_id, lead_id
    into v_txn
    from public.listing_transactions
   where id = p_transaction_id
   for update;
  if v_txn.id is null then raise exception 'not_found'; end if;
  if v_txn.tenant_confirmation_status <> 'pending' then raise exception 'not_pending'; end if;

  -- Authorize: the caller is the linked offer's tenant, or the lead's prospect.
  select
    exists (select 1 from public.offers o where o.id = v_txn.offer_id and o.tenant_id = v_uid)
    or exists (select 1 from public.leads l where l.id = v_txn.lead_id and l.authenticated_prospect_id = v_uid)
    into v_ok;
  if not v_ok then raise exception 'forbidden'; end if;

  v_status := (case when p_agrees then 'confirmed' else 'mismatch' end)::public."TenantConfirmationStatus";
  update public.listing_transactions
     set tenant_confirmation_status = v_status, tenant_confirmed_at = now()
   where id = p_transaction_id;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, note)
    values ('tenant_confirmation_recorded', 'listing_transaction', p_transaction_id, v_uid,
      case when p_agrees then 'Tenant confirmed the closing amount'
                         else 'Tenant reported a MISMATCH on the closing amount' end);

  return jsonb_build_object('status', v_status::text);
end $$;

grant execute on function public.confirm_closing_amount(uuid, boolean) to authenticated;

commit;
