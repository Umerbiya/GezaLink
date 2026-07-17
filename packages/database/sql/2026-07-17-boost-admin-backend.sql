-- ============================================================================
-- Portal boost admin backend — schema changes
-- Matches packages/database/prisma/schema.prisma (ListingBoostRecord gets
-- package_id/bank_account_id/bank_name/bank_reference/payment_channel/
-- approved_by_id/approved_at; BoostPackage + BoostBankAccount get reverse
-- relations). Same tables the mobile bank-transfer flow already writes to
-- (see marketplace-app/db/2026-07-05-boost-and-listing-media.sql) — this file
-- only adds what that one hasn't, so it's safe to run whether or not the
-- mobile migration has already been applied here.
--
-- Additive & backward-compatible: every new column is nullable and old code
-- ignores it. Idempotent — safe to re-run.
--
-- Apply to production (Supabase project). Dev is synced via `pnpm db:push`.
-- ============================================================================

-- 1. Pricing tiers + payout bank accounts (admin-editable from the portal).
CREATE TABLE IF NOT EXISTS public.boost_packages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label         text NOT NULL,
  duration_days int  NOT NULL,
  price_etb     numeric(15,2) NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  sort_order    int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.boost_bank_accounts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_name      text NOT NULL,
  account_name   text NOT NULL,
  account_number text NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  sort_order     int NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- 2. listing_boost_records — the purchase/approval trail. Nullable columns so
--    the existing admin quick-boost path (no package/payment) keeps working.
ALTER TABLE public.listing_boost_records
  ADD COLUMN IF NOT EXISTS package_id      uuid REFERENCES public.boost_packages(id),
  ADD COLUMN IF NOT EXISTS bank_account_id uuid REFERENCES public.boost_bank_accounts(id),
  ADD COLUMN IF NOT EXISTS bank_name       text,
  ADD COLUMN IF NOT EXISTS bank_reference  text,
  ADD COLUMN IF NOT EXISTS payment_channel public."PaymentChannel" DEFAULT 'bank_transfer',
  ADD COLUMN IF NOT EXISTS approved_by_id  uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS approved_at     timestamptz;

CREATE INDEX IF NOT EXISTS "listing_boost_records_package_id_idx" ON public.listing_boost_records (package_id);

-- 3. Default pricing tiers + placeholder bank accounts (edit anytime from
--    System Config → Boost Pricing). No-op if already seeded by the mobile
--    migration (same fixed ids).
INSERT INTO public.boost_packages (id, label, duration_days, price_etb, sort_order) VALUES
  ('b0057000-0000-4000-8000-000000000007', '7 days',  7,  500,  1),
  ('b0057000-0000-4000-8000-000000000030', '30 days', 30, 1500, 2),
  ('b0057000-0000-4000-8000-000000000090', '90 days', 90, 3500, 3)
ON CONFLICT (id) DO NOTHING;

-- Placeholder bank accounts — REPLACE account_number/account_name with real values.
INSERT INTO public.boost_bank_accounts (id, bank_name, account_name, account_number, sort_order) VALUES
  ('ba000000-0000-4000-8000-000000000001', 'Commercial Bank of Ethiopia', 'Gezalink PLC', '1000000000000', 1),
  ('ba000000-0000-4000-8000-000000000002', 'Awash Bank',                  'Gezalink PLC', '01300000000000', 2),
  ('ba000000-0000-4000-8000-000000000003', 'Dashen Bank',                 'Gezalink PLC', '00000000000000', 3)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.boost_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.boost_bank_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.boost_packages FROM anon, authenticated;
REVOKE ALL ON public.boost_bank_accounts FROM anon, authenticated;
-- Portal reads/writes these via Prisma (table owner, bypasses RLS — see
-- schema.prisma RLS note). `get_boost_options()` (mobile RPC) is SECURITY
-- DEFINER, so it still serves them to the app despite the REVOKE above.
