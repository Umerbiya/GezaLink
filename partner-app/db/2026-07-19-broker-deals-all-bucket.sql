-- ============================================================================
-- Add an "all" bucket to list_broker_deals so the Deals tab nav can show
-- All / Pending / Active / Paid instead of just the three status filters.
-- Idempotent (create or replace). Apply to the Supabase project.
-- ============================================================================

create or replace function public.list_broker_deals(p_bucket text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'closed_at' desc nulls last), '[]'::jsonb) from (
      select jsonb_build_object(
        'payout_id', pr.id, 'transaction_id', t.id, 'listing_id', l.id, 'listing_title', l.title,
        'closing_price', t.closing_price, 'commission_amount', pr.amount, 'total_commission', t.total_commission,
        'contract_type', t.contract_type, 'payment_channel', pr.payment_channel,
        'payment_reference', pr.payment_reference, 'payment_date', pr.payment_date,
        'invoice_number', inv.invoice_number, 'invoice_status', inv.status,
        'verification_status', t.verification_status, 'commission_status', pr.status,
        'buyer_name', t.buyer_name, 'buyer_phone', t.buyer_phone, 'closed_at', t.closed_at,
        'bucket', case
          when t.verification_status = 'pending_financial_verification' then 'pending'
          when pr.status = 'settled' then 'paid' else 'active' end
      ) as row
      from public.payout_requests pr
      join public.listing_transactions t on t.id = pr.transaction_id
      join public.listings l on l.id = t.listing_id
      left join public.invoices inv on inv.transaction_id = t.id
      where pr.payee_id = b and pr.payout_type = 'broker'
        and case p_bucket
              when 'all' then true
              when 'pending' then t.verification_status = 'pending_financial_verification'
              when 'paid' then pr.status = 'settled'
              else t.verification_status = 'verified' and pr.status in ('pending','approved','payment_submitted')
            end
    ) q
  );
end $$;
grant execute on function public.list_broker_deals(text) to authenticated;
