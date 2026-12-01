-- Oct-19 plan P3.1 (mobile surface): a deal finance sent back must be visible to its closer.
--
-- get_broker_deal / list_broker_deals gain two buckets and two fields:
--   bucket 'correction'  verification_status = 'correction_requested' (the closer must act)
--   bucket 'abandoned'   verification_status in ('abandoned', 'rejected')
--   correction_reason, abandon_reason in the JSON
-- The list filter accepts p_bucket = 'correction' | 'abandoned'; 'all' returns every deal.
-- get_broker_dashboard gains deals_needing_correction. Existing keys and buckets are unchanged.
-- Mirrored in partner-app/db/2026-10-21-deal-correction.sql.

CREATE OR REPLACE FUNCTION public.get_broker_deal(p_payout_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'payout_id', pr.id, 'transaction_id', t.id, 'listing_id', l.id, 'listing_title', l.title,
    'closing_price', t.closing_price, 'commission_amount', pr.amount, 'total_commission', t.total_commission,
    'contract_type', t.contract_type, 'payment_channel', pr.payment_channel,
    'payment_reference', pr.payment_reference, 'payment_date', pr.payment_date,
    'invoice_number', inv.invoice_number, 'invoice_status', inv.status,
    'verification_status', t.verification_status, 'commission_status', pr.status,
    'buyer_name', t.buyer_name, 'buyer_phone', t.buyer_phone,
    'seller_name', t.seller_name, 'seller_phone', t.seller_phone, 'closed_at', t.closed_at,
    'correction_reason', t.correction_reason, 'abandon_reason', t.abandon_reason,
    'bucket', case
      when t.verification_status='pending_financial_verification' then 'pending'
      when t.verification_status='correction_requested' then 'correction'
      when t.verification_status in ('abandoned','rejected') then 'abandoned'
      when pr.status='settled' then 'paid' else 'active' end
  ) into v
  from public.listing_transactions t
  join public.listings l on l.id = t.listing_id
  left join public.payout_requests pr
    on pr.transaction_id = t.id and pr.payee_id = b and pr.payout_type = 'broker'
  left join public.invoices inv on inv.transaction_id = t.id
  where (pr.id is not null or t.executed_by_id = b)
    and (pr.id = p_payout_id or (pr.id is null and t.id = p_payout_id));
  if v is null then raise exception 'not_found' using errcode='P0002'; end if;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.list_broker_deals(p_bucket text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        'correction_reason', t.correction_reason, 'abandon_reason', t.abandon_reason,
        'bucket', case
          when t.verification_status = 'pending_financial_verification' then 'pending'
          when t.verification_status = 'correction_requested' then 'correction'
          when t.verification_status in ('abandoned', 'rejected') then 'abandoned'
          when pr.status = 'settled' then 'paid' else 'active' end
      ) as row
      from public.listing_transactions t
      join public.listings l on l.id = t.listing_id
      -- Payee predicates belong in the JOIN, not the WHERE: in the WHERE they
      -- would turn this back into an inner join and re-hide pre-payout deals.
      left join public.payout_requests pr
        on pr.transaction_id = t.id and pr.payee_id = b and pr.payout_type = 'broker'
      left join public.invoices inv on inv.transaction_id = t.id
      where (pr.id is not null or t.executed_by_id = b)
        and case p_bucket
              when 'all' then true
              when 'pending' then t.verification_status = 'pending_financial_verification'
              when 'correction' then t.verification_status = 'correction_requested'
              when 'abandoned' then t.verification_status in ('abandoned', 'rejected')
              when 'paid' then pr.status = 'settled'
              else t.verification_status = 'verified' and pr.status in ('pending','approved','payment_submitted')
            end
    ) q
  );
end $function$;

CREATE OR REPLACE FUNCTION public.get_broker_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b uuid := public._require_broker();
  v_result jsonb;
begin
  select jsonb_build_object(
    'total_deals', (select count(*) from public.payout_requests where payee_id = b and payout_type = 'broker'),
    'total_received', (select coalesce(sum(amount),0) from public.payout_requests where payee_id = b and payout_type='broker' and status = 'settled'),
    'pending_payment', (
      select coalesce(sum(pr.amount),0) from public.payout_requests pr
        join public.listing_transactions t on t.id = pr.transaction_id
       where pr.payee_id = b and pr.payout_type='broker'
         and t.verification_status = 'verified'
         and pr.status in ('pending','approved','payment_submitted')),
    'deals_pending', (
      select count(*) from public.listing_transactions t
       where t.executed_by_id = b
         and t.verification_status = 'pending_financial_verification'),
    'deals_needing_correction', (
      select count(*) from public.listing_transactions t
       where t.executed_by_id = b
         and t.verification_status = 'correction_requested'),
    'deals_active', (
      select count(*) from public.payout_requests pr
        join public.listing_transactions t on t.id = pr.transaction_id
       where pr.payee_id = b and pr.payout_type='broker' and t.verification_status='verified'
         and pr.status in ('pending','approved','payment_submitted')),
    'deals_paid', (select count(*) from public.payout_requests where payee_id=b and payout_type='broker' and status='settled'),
    'listings_active', (select count(*) from public.listings where local_broker_id=b and status='active' and deleted_at is null),
    'listings_pending', (select count(*) from public.listings where local_broker_id=b and status='pending_verification' and deleted_at is null),
    'listings_rejected', (select count(*) from public.listings where local_broker_id=b and status='draft' and rejection_reason is not null and deleted_at is null),
    'recent_activity', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', n.id, 'title', n.title, 'body', n.body, 'created_at', n.created_at
      ) order by n.created_at desc), '[]'::jsonb)
      from (select * from public.in_app_notifications where recipient_id = b order by created_at desc limit 8) n)
  ) into v_result;
  return v_result;
end $function$;
