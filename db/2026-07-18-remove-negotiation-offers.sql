-- ============================================================================
-- Remove in-system Negotiation (Stage 8) tracking; negotiation now happens
-- manually by phone. Deal Closure (Stage 9) gains seller identity + a direct
-- Lead link so closing a deal both records the agreed terms and concludes
-- the lead. See pr.md Stage 8/9 (rewritten) and packages/api/src/transactions.ts.
--
-- Idempotent-ish: safe to re-run (guards with IF EXISTS / IF NOT EXISTS where
-- possible); the enum swap is not re-run-safe once it has succeeded once
-- (LeadStatus_old will already be gone), but re-running after a full success
-- is a no-op error, not data loss.
-- ============================================================================

begin;

-- 1. Data migration: collapse any leads still mid-offer-negotiation back to
--    the single 'negotiating' status before the enum is narrowed (a value
--    can't be dropped from an enum while any row still uses it).
update public.leads
   set status = 'negotiating'
 where status in ('offer_submitted', 'counter_offer', 'agreement_reached');

-- 2. Archive (not drop) the offer_logs table — preserves any historical
--    negotiation audit trail without keeping it in the active schema.
alter table if exists public.offer_logs rename to offer_logs_archived_20260718;

-- 3. Narrow the LeadStatus enum. Postgres has no ALTER TYPE ... DROP VALUE,
--    so the standard workaround is: new type, swap the column over, drop the
--    old type.
alter type public."LeadStatus" rename to "LeadStatus_old";

create type public."LeadStatus" as enum (
  'new',
  'unlocked',
  'contacted',
  'qualified',
  'availability_confirmed',
  'showing_scheduled',
  'negotiating',
  'converted',
  'archived'
);

alter table public.leads alter column status drop default;
alter table public.leads alter column status type public."LeadStatus" using status::text::public."LeadStatus";
alter table public.leads alter column status set default 'new'::public."LeadStatus";

drop type public."LeadStatus_old";

-- 4. Deal Closure — seller identity + lead linkage (pr.md Stage 8/9 rewrite).
--    Closing a deal now optionally carries the lead_id it concludes; the app
--    layer (closeListingDeal) transitions that lead to 'converted' on close.
alter table public.listing_transactions
  add column if not exists seller_name  text,
  add column if not exists seller_phone text,
  add column if not exists lead_id      uuid references public.leads(id) on delete set null;

create index if not exists idx_listing_transactions_lead_id on public.listing_transactions (lead_id);

commit;
