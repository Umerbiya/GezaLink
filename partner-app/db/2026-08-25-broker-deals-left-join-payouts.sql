-- ============================================================================
-- Gezalink Phase 8 (Objective 2 / audit A2) — a freshly-closed deal must be
-- visible before its payout exists.
--
-- Supersedes:
--   • list_broker_deals    from 2026-07-19-broker-deals-all-bucket.sql
--   • get_broker_deal      from 2026-07-18-close-broker-deal-seller-fields.sql
--   • get_broker_dashboard from 2026-07-09-partner-broker-backend.sql
--     (only the `deals_pending` counter changes; every other counter is
--      payout-inherent and is carried forward verbatim)
--
-- THE DEFECT (audit A2, BLOCKER): all three read RPCs were built as
--   `from public.payout_requests pr join public.listing_transactions t ...`
-- — an INNER join. Before Phase 1, close_broker_deal created the payout_requests
-- row itself. The 2026-08-15 defer-commission rewrite DELIBERATELY removed that
-- insert: payouts are now created only by the portal's verifyDeal
-- (packages/api/src/finance.ts). The read side was never updated, so:
--   • the `pending` bucket filters t.verification_status =
--     'pending_financial_verification' — which is BY DEFINITION the window in
--     which no payout row exists — and could therefore never return a row;
--   • close-deal/[leadId].tsx redirects to /(tabs)/deals?bucket=pending right
--     after a successful close and landed the broker on "No deals here.";
--   • get_broker_dashboard's deals_pending counter was permanently 0.
--
-- THE FIX — LEFT JOIN the payout, and scope pre-payout rows by who closed them.
--   • The join drives from listing_transactions, and the payee predicates move
--     INTO the join condition (`pr.payee_id = b and pr.payout_type = 'broker'`).
--     Left in the WHERE they would silently re-filter the outer join back into
--     an inner one.
--   • Scoping: `where pr.id is not null or t.executed_by_id = b`.
--     close_broker_deal inserts executed_by_id = b (see
--     2026-08-17-close-broker-deal-tenant-confirm.sql), so this adds exactly the
--     broker's own not-yet-verified closes and preserves the previous
--     payout-based result set unchanged.
--
-- What is NULL before verification: payout_id, commission_amount (pr.amount),
-- commission_status, payment_channel, payment_reference, payment_date.
-- What is NOT: closing_price, total_commission (frozen at close),
-- verification_status, contract_type, buyer/seller, closed_at. The client renders
-- its EXISTING "Pending Financial Verification" state for those rows — this is a
-- data-availability fix, not a new UI state.
--
-- The bucket expression and the p_bucket filter needed no change and are
-- null-safe as written: `pending` keys on t.verification_status only (so it now
-- returns rows pre-payout — the fix); `paid`/`active` key on pr.status, which is
-- NULL for a pre-payout row and therefore correctly excluded.
--
-- get_broker_deal's key: a pre-payout deal has no payout id, so the lookup now
-- accepts EITHER the payout id OR the transaction id. The parameter keeps the
-- name p_payout_id — renaming it is a PostgREST named-argument signature change
-- (drop + recreate) for no functional gain.
--
-- Function bodies only — no schema change, no Prisma migration. Idempotent
-- (create or replace). APPLY to the Supabase project.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- list_broker_deals — LEFT JOIN payout_requests (A2).
-- ---------------------------------------------------------------------------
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
              when 'paid' then pr.status = 'settled'
              else t.verification_status = 'verified' and pr.status in ('pending','approved','payment_submitted')
            end
    ) q
  );
end $$;
grant execute on function public.list_broker_deals(text) to authenticated;

-- ---------------------------------------------------------------------------
-- get_broker_deal — LEFT JOIN payout_requests (A2). p_payout_id accepts EITHER
-- a payout id (verified deals) OR a listing_transactions id (pre-payout deals);
-- the client passes `payout_id ?? transaction_id`.
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_deal(p_payout_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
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
    'bucket', case
      when t.verification_status='pending_financial_verification' then 'pending'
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
end $$;
grant execute on function public.get_broker_deal(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_broker_dashboard — ONLY `deals_pending` changes (A2): it counted payout
-- rows for transactions awaiting verification, i.e. a set that is always empty
-- by construction. It now counts the broker's own pending-verification closes
-- directly off listing_transactions. Every other counter is payout-inherent
-- (total_deals / total_received / pending_payment / deals_active / deals_paid)
-- and is carried forward verbatim from 2026-07-09-partner-broker-backend.sql.
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_dashboard()
returns jsonb language plpgsql security definer set search_path = public as $$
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
end $$;
grant execute on function public.get_broker_dashboard() to authenticated;

commit;
