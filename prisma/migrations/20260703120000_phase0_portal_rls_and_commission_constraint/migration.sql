-- Phase 0 (portal → production-grade): RLS lockdown + commission-split DB guarantee.
-- See apps/portal/TO_BE_IMPLEMENTED.md §0.1 and §0.3.
--
-- SAFETY MODEL
-- ------------
-- Uses ENABLE (never FORCE) ROW LEVEL SECURITY, so the table owner / the privileged Prisma
-- connection used by @kiraylink/api continues to BYPASS RLS — the portal is unaffected.
-- A grep of every client confirmed the ONLY base tables read directly via supabase-js are:
--   * profiles          — public-web authenticated `select('id, role')` (policies added below)
--   * saved_searches    — mobile (already RLS'd in 20260702120000_kiraylink_mobile_backend)
--   * user_favorites    — mobile (already RLS'd)
-- The mobile app otherwise reads through the SECURITY DEFINER views mobile_listings /
-- mobile_listing_media and via SECURITY DEFINER RPCs, all of which bypass base-table RLS.
-- Every table locked deny-by-default below is therefore Prisma-only and safe.
--
-- Idempotent: ENABLE is a no-op if already on; policies are dropped-then-created; the CHECK is
-- dropped-if-exists first. Safe to run directly (Supabase SQL editor / psql) or via
-- `prisma migrate deploy` once the migration history is baselined (TO_BE_IMPLEMENTED §0.2).

-- ============================================================================================
-- 0.1a — profiles: enable RLS and preserve its two supabase-js access paths.
--   Column-level GRANTs from A5 still cap WHICH columns anon can read; policies cap rows.
--   fn_get_auth_user_role() is SECURITY DEFINER, so it reads the caller's role even under RLS.
-- ============================================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_select_anon ON public.profiles;
CREATE POLICY profiles_select_anon ON public.profiles
  FOR SELECT TO anon USING (true);

DROP POLICY IF EXISTS profiles_select_auth ON public.profiles;
CREATE POLICY profiles_select_auth ON public.profiles
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS profiles_self_update ON public.profiles;
CREATE POLICY profiles_self_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS profiles_admin_write ON public.profiles;
CREATE POLICY profiles_admin_write ON public.profiles
  FOR ALL TO authenticated
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin', 'subcity_admin'))
  WITH CHECK (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin', 'subcity_admin'));
-- No INSERT policy: profile rows are created only by the SECURITY DEFINER signup trigger or
-- service_role, both of which bypass RLS.

-- ============================================================================================
-- 0.1b — deny-by-default RLS on Prisma-only tables (no supabase-js consumer).
--   RLS on with no policy = non-owner roles (anon/authenticated via PostgREST) get zero rows;
--   Prisma (owner) and the SECURITY DEFINER views/RPCs are unaffected.
-- ============================================================================================
ALTER TABLE public.cities                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sub_cities              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.city_admin_profiles     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcity_admin_profiles  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.local_broker_profiles   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_metadata       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ownership_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_verifications  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_media           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.showing_requests        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_transactions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_settings     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_configuration    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_documents         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_boost_records   ENABLE ROW LEVEL SECURITY;

-- ============================================================================================
-- 0.3 — commission_settings: the four shares must sum to exactly 100.00 at the DB level
--   (defence-in-depth behind the app-layer check in commission-settings.ts / computeCommissionSplit).
--   NOTE: fails if any existing row is misconfigured — that is intentional; fix the row first.
-- ============================================================================================
ALTER TABLE public.commission_settings DROP CONSTRAINT IF EXISTS commission_settings_sum_100;
ALTER TABLE public.commission_settings ADD CONSTRAINT commission_settings_sum_100
  CHECK (
    broker_share_percentage + subcity_admin_share_percentage
      + city_admin_share_percentage + company_share_percentage = 100.00
  );
