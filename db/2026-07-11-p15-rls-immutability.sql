-- P15 — Hardening: enable RLS + immutable-record triggers.
-- Applied to Supabase project PropertyLink (axsprpztosatvolqnyvm) via MCP
-- apply_migration (name: p15_rls_immutability).
--
-- RLS: every one of these 34 public tables had RLS DISABLED and has NO grants
-- to the anon/authenticated roles (verified). The portal reads them with the
-- service role (BYPASSRLS) and the mobile apps go through SECURITY DEFINER RPCs,
-- both of which bypass RLS — so enabling RLS with no policy is a safe deny-all
-- default for any direct PostgREST access, and is trivially reversible
-- (ALTER TABLE ... DISABLE ROW LEVEL SECURITY) if ever needed.

ALTER TABLE public.audit_logs                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_slots             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_center_assignments    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cities                     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.city_admin_profiles        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.city_finance_profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_rule_proposals  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_rules           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_settings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_verifications     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.in_app_notifications       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads                      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_contracts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_adjustments         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_documents            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_boost_records      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_media              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_transactions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.local_broker_profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offer_logs                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ownership_verifications    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_metadata          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.showing_requests           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sub_cities                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcity_admin_profiles     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_configuration       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_ledger_entries ENABLE ROW LEVEL SECURITY;

-- Immutable-record triggers -------------------------------------------------
-- Closed-deal financials must never change post-close; the frozen commission
-- rule anchors every downstream payout.
CREATE OR REPLACE FUNCTION public.fn_lock_transaction_financials() RETURNS trigger AS $$
BEGIN
  IF OLD.closing_price IS DISTINCT FROM NEW.closing_price THEN
    RAISE EXCEPTION 'closing_price is immutable once a deal is closed';
  END IF;
  IF OLD.commission_rule_id IS NOT NULL AND OLD.commission_rule_id IS DISTINCT FROM NEW.commission_rule_id THEN
    RAISE EXCEPTION 'commission_rule_id is frozen once set';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lock_txn_financials ON public.listing_transactions;
CREATE TRIGGER trg_lock_txn_financials BEFORE UPDATE ON public.listing_transactions
  FOR EACH ROW EXECUTE FUNCTION public.fn_lock_transaction_financials();

-- Invoice identity is immutable once generated.
CREATE OR REPLACE FUNCTION public.fn_lock_invoice_identity() RETURNS trigger AS $$
BEGIN
  IF OLD.invoice_number IS DISTINCT FROM NEW.invoice_number THEN
    RAISE EXCEPTION 'invoice_number is immutable';
  END IF;
  IF OLD.transaction_id IS DISTINCT FROM NEW.transaction_id THEN
    RAISE EXCEPTION 'invoice transaction_id is immutable';
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lock_invoice_identity ON public.invoices;
CREATE TRIGGER trg_lock_invoice_identity BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.fn_lock_invoice_identity();
