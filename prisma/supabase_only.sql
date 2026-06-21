-- ==============================================================================
-- SUPABASE-ONLY SQL — Run directly via the Supabase SQL Editor or CLI.
-- These statements reference auth.uid() and auth.users which only exist
-- inside the live Supabase Postgres instance, NOT in Prisma's shadow DB.
--
-- Run order matters:
--   1. AUTH FOREIGN KEY
--   2. SECURITY CONTEXT HELPERS (functions)
--   3. ENABLE RLS on every table
--   4. RLS POLICIES
-- ==============================================================================


-- ==============================================================================
-- 1. AUTH FOREIGN KEY (profiles → auth.users)
-- ==============================================================================

ALTER TABLE public.profiles
  ADD CONSTRAINT fk_profiles_auth_user
  FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


-- ==============================================================================
-- 2. SECURITY CONTEXT HELPERS
-- SECURITY DEFINER bypasses RLS on the profiles table to prevent recursion.
-- STABLE allows PostgreSQL to cache the result within the same statement.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_get_auth_user_role()
RETURNS public."UserRole" AS $$
DECLARE
    v_role public."UserRole";
BEGIN
    SELECT role INTO v_role
    FROM public.profiles
    WHERE id = auth.uid()::uuid
    LIMIT 1;
    RETURN v_role;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- ✓ BLOCKER 3 FIXED — was `salesperson_profiles` (old name), now `subcity_admin_profiles`
CREATE OR REPLACE FUNCTION public.fn_get_auth_subcity_admin_sub_city_id()
RETURNS uuid AS $$
DECLARE
    v_sub_city_id uuid;
BEGIN
    SELECT assigned_sub_city_id INTO v_sub_city_id
    FROM public.subcity_admin_profiles
    WHERE id = auth.uid()::uuid
    LIMIT 1;
    RETURN v_sub_city_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;


-- ==============================================================================
-- 3. ROW LEVEL SECURITY — ENABLE
-- Every public schema table must have RLS enabled.
-- Confirm with: SELECT tablename FROM pg_tables
--               WHERE schemaname = 'public' AND rowsecurity = false;
-- Expected: 0 rows.
-- ==============================================================================

ALTER TABLE public.profiles                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.city_admin_profiles         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcity_admin_profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.local_broker_profiles       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cities                      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sub_cities                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_metadata           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_media               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.showing_requests            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_transactions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_ledger_entries  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments                    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_contracts             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.in_app_notifications        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_documents             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_settings         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_configuration        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ownership_verifications     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_verifications      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_boost_records       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_searches              ENABLE ROW LEVEL SECURITY;


-- ==============================================================================
-- 4. ROW LEVEL SECURITY — POLICIES
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- PROFILES
-- ------------------------------------------------------------------------------
CREATE POLICY policy_profiles_public_select
  ON public.profiles FOR SELECT USING (true);

CREATE POLICY policy_profiles_owner_update
  ON public.profiles FOR UPDATE USING (id = auth.uid()::uuid);

CREATE POLICY policy_profiles_admin_all
  ON public.profiles FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- CITIES & SUB_CITIES — public read, admin write
-- ------------------------------------------------------------------------------
CREATE POLICY policy_cities_public_select
  ON public.cities FOR SELECT USING (true);

CREATE POLICY policy_cities_admin_write
  ON public.cities FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

CREATE POLICY policy_sub_cities_public_select
  ON public.sub_cities FOR SELECT USING (true);

CREATE POLICY policy_sub_cities_admin_write
  ON public.sub_cities FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- CITY ADMIN PROFILES
-- ------------------------------------------------------------------------------
CREATE POLICY policy_city_admin_profiles_self_select
  ON public.city_admin_profiles FOR SELECT
  USING (id = auth.uid()::uuid OR public.fn_get_auth_user_role() = 'super_admin');

CREATE POLICY policy_city_admin_profiles_self_update
  ON public.city_admin_profiles FOR UPDATE USING (id = auth.uid()::uuid);

CREATE POLICY policy_city_admin_profiles_super_admin_all
  ON public.city_admin_profiles FOR ALL
  USING (public.fn_get_auth_user_role() = 'super_admin');

-- ------------------------------------------------------------------------------
-- SUBCITY ADMIN PROFILES  (✓ BLOCKER 3 FIXED — was salesperson_profiles)
-- ------------------------------------------------------------------------------
CREATE POLICY policy_subcity_admin_profiles_self_select
  ON public.subcity_admin_profiles FOR SELECT
  USING (
    id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_subcity_admin_profiles_self_update
  ON public.subcity_admin_profiles FOR UPDATE USING (id = auth.uid()::uuid);

CREATE POLICY policy_subcity_admin_profiles_admin_all
  ON public.subcity_admin_profiles FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- LOCAL BROKER PROFILES
-- ------------------------------------------------------------------------------
CREATE POLICY policy_local_broker_profiles_self_select
  ON public.local_broker_profiles FOR SELECT
  USING (
    id = auth.uid()::uuid
    OR managed_by_subcity_admin_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_local_broker_profiles_self_update
  ON public.local_broker_profiles FOR UPDATE USING (id = auth.uid()::uuid);

CREATE POLICY policy_local_broker_profiles_admin_all
  ON public.local_broker_profiles FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin', 'subcity_admin'));

-- ------------------------------------------------------------------------------
-- LISTINGS
-- Public: any active, public listing is readable without auth.
-- Internal: owner, broker, sourcing subcity admin, and platform admins can see all.
-- Mutation: owner, sourcing admin, or platform admin.
-- ------------------------------------------------------------------------------
CREATE POLICY policy_listings_public_select
  ON public.listings FOR SELECT
  USING (status = 'active' AND is_public = true AND deleted_at IS NULL);

CREATE POLICY policy_listings_internal_select
  ON public.listings FOR SELECT
  USING (
    owner_id            = auth.uid()::uuid
    OR local_broker_id  = auth.uid()::uuid
    OR sourcing_admin_id = auth.uid()::uuid
    OR sub_city_id      = public.fn_get_auth_subcity_admin_sub_city_id()
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_listings_owner_mutate
  ON public.listings FOR ALL
  USING (
    owner_id            = auth.uid()::uuid
    OR sourcing_admin_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

-- ------------------------------------------------------------------------------
-- PROPERTY METADATA — follows parent listing visibility
-- ------------------------------------------------------------------------------
CREATE POLICY policy_property_metadata_select
  ON public.property_metadata FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = property_metadata.id
        AND (
          (l.status = 'active' AND l.is_public = true AND l.deleted_at IS NULL)
          OR l.owner_id = auth.uid()::uuid
          OR l.local_broker_id = auth.uid()::uuid
          OR l.sourcing_admin_id = auth.uid()::uuid
          OR l.sub_city_id = public.fn_get_auth_subcity_admin_sub_city_id()
          OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
        )
    )
  );

CREATE POLICY policy_property_metadata_owner_write
  ON public.property_metadata FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = property_metadata.id
        AND (
          l.owner_id = auth.uid()::uuid
          OR l.sourcing_admin_id = auth.uid()::uuid
          OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
        )
    )
  );

-- ------------------------------------------------------------------------------
-- LISTING MEDIA — public read on applied watermarks only; owner/admin write
-- ------------------------------------------------------------------------------
CREATE POLICY policy_listing_media_public_select
  ON public.listing_media FOR SELECT
  USING (
    watermark_status = 'applied'
    AND EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = listing_media.listing_id
        AND l.status = 'active' AND l.is_public = true AND l.deleted_at IS NULL
    )
  );

CREATE POLICY policy_listing_media_internal_select
  ON public.listing_media FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = listing_media.listing_id
        AND (
          l.owner_id = auth.uid()::uuid
          OR l.local_broker_id = auth.uid()::uuid
          OR l.sourcing_admin_id = auth.uid()::uuid
          OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin', 'subcity_admin')
        )
    )
  );

CREATE POLICY policy_listing_media_owner_write
  ON public.listing_media FOR ALL
  USING (uploaded_by_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin', 'subcity_admin'));

-- ------------------------------------------------------------------------------
-- LEADS — subcity admin scoped; prospect owns their own row
-- ------------------------------------------------------------------------------
CREATE POLICY policy_leads_prospect_select
  ON public.leads FOR SELECT
  USING (authenticated_prospect_id = auth.uid()::uuid);

CREATE POLICY policy_leads_subcity_admin_all
  ON public.leads FOR ALL
  USING (
    assigned_subcity_admin_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

-- ------------------------------------------------------------------------------
-- SHOWING REQUESTS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_showing_requests_client_all
  ON public.showing_requests FOR ALL
  USING (client_id = auth.uid()::uuid);

CREATE POLICY policy_showing_requests_subcity_admin_all
  ON public.showing_requests FOR ALL
  USING (
    assigned_subcity_admin_id = auth.uid()::uuid
    OR (
      status = 'requested'
      AND EXISTS (
        SELECT 1 FROM public.listings l
        WHERE l.id = showing_requests.listing_id
          AND l.sub_city_id = public.fn_get_auth_subcity_admin_sub_city_id()
      )
    )
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

-- ------------------------------------------------------------------------------
-- COMMISSION SETTINGS — read for all authenticated; write for super_admin only
-- ------------------------------------------------------------------------------
CREATE POLICY policy_commission_settings_auth_select
  ON public.commission_settings FOR SELECT
  USING (auth.uid() IS NOT NULL);

CREATE POLICY policy_commission_settings_super_admin_write
  ON public.commission_settings FOR ALL
  USING (public.fn_get_auth_user_role() = 'super_admin');

-- ------------------------------------------------------------------------------
-- SYSTEM CONFIGURATION — read for admins; write for super_admin only
-- ------------------------------------------------------------------------------
CREATE POLICY policy_system_configuration_admin_select
  ON public.system_configuration FOR SELECT
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin', 'subcity_admin'));

CREATE POLICY policy_system_configuration_super_admin_write
  ON public.system_configuration FOR ALL
  USING (public.fn_get_auth_user_role() = 'super_admin');

-- ------------------------------------------------------------------------------
-- TRANSACTION LEDGER ENTRIES — append-only: no UPDATE, no DELETE for anyone
-- INSERT allowed by super_admin server action (via service role key)
-- ------------------------------------------------------------------------------
CREATE POLICY policy_ledger_entries_recipient_select
  ON public.transaction_ledger_entries FOR SELECT
  USING (
    recipient_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_ledger_entries_no_update
  ON public.transaction_ledger_entries FOR UPDATE USING (false);

CREATE POLICY policy_ledger_entries_no_delete
  ON public.transaction_ledger_entries FOR DELETE USING (false);

-- ------------------------------------------------------------------------------
-- AUDIT LOGS — append-only: no UPDATE, no DELETE for anyone
-- ------------------------------------------------------------------------------
CREATE POLICY policy_audit_logs_admin_select
  ON public.audit_logs FOR SELECT
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

CREATE POLICY policy_audit_logs_no_update
  ON public.audit_logs FOR UPDATE USING (false);

CREATE POLICY policy_audit_logs_no_delete
  ON public.audit_logs FOR DELETE USING (false);

-- ------------------------------------------------------------------------------
-- PAYOUT REQUESTS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_payout_requests_payee_select
  ON public.payout_requests FOR SELECT
  USING (
    payee_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_payout_requests_admin_write
  ON public.payout_requests FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- IN-APP NOTIFICATIONS — recipient owns their own rows
-- ------------------------------------------------------------------------------
CREATE POLICY policy_in_app_notifications_recipient_all
  ON public.in_app_notifications FOR ALL
  USING (recipient_id = auth.uid()::uuid);

CREATE POLICY policy_in_app_notifications_admin_select
  ON public.in_app_notifications FOR SELECT
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- PUSH SUBSCRIPTIONS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_push_subscriptions_owner_all
  ON public.push_subscriptions FOR ALL
  USING (profile_id = auth.uid()::uuid);

-- ------------------------------------------------------------------------------
-- SAVED SEARCHES
-- ------------------------------------------------------------------------------
CREATE POLICY policy_saved_searches_owner_all
  ON public.saved_searches FOR ALL
  USING (profile_id = auth.uid()::uuid);

-- ------------------------------------------------------------------------------
-- NOTIFICATION LOGS — admin read-only (dispatched via service role)
-- ------------------------------------------------------------------------------
CREATE POLICY policy_notification_logs_admin_select
  ON public.notification_logs FOR SELECT
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- LISTING BOOST RECORDS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_listing_boost_records_owner_select
  ON public.listing_boost_records FOR SELECT
  USING (
    requested_by_id = auth.uid()::uuid
    OR EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = listing_boost_records.listing_id
        AND (l.owner_id = auth.uid()::uuid OR l.local_broker_id = auth.uid()::uuid)
    )
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_listing_boost_records_admin_write
  ON public.listing_boost_records FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- OWNERSHIP & IDENTITY VERIFICATIONS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_ownership_verifications_owner_select
  ON public.ownership_verifications FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = ownership_verifications.listing_id
        AND l.owner_id = auth.uid()::uuid
    )
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_ownership_verifications_admin_write
  ON public.ownership_verifications FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

CREATE POLICY policy_identity_verifications_owner_select
  ON public.identity_verifications FOR SELECT
  USING (
    profile_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_identity_verifications_admin_write
  ON public.identity_verifications FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- LEASE CONTRACTS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_lease_contracts_subcity_admin_all
  ON public.lease_contracts FOR ALL
  USING (
    closing_subcity_admin_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

-- ------------------------------------------------------------------------------
-- DISPUTES
-- ------------------------------------------------------------------------------
CREATE POLICY policy_disputes_admin_all
  ON public.disputes FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- LEGAL DOCUMENTS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_legal_documents_owner_select
  ON public.legal_documents FOR SELECT
  USING (
    uploaded_by_id = auth.uid()::uuid
    OR signed_by_id = auth.uid()::uuid
    OR public.fn_get_auth_user_role() IN ('super_admin', 'city_admin')
  );

CREATE POLICY policy_legal_documents_admin_write
  ON public.legal_documents FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- LISTING TRANSACTIONS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_listing_transactions_admin_all
  ON public.listing_transactions FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ------------------------------------------------------------------------------
-- PAYMENTS
-- ------------------------------------------------------------------------------
CREATE POLICY policy_payments_admin_all
  ON public.payments FOR ALL
  USING (public.fn_get_auth_user_role() IN ('super_admin', 'city_admin'));

-- ==============================================================================
-- 5. POST-SETUP VERIFICATION QUERY
-- Run this after executing the above to confirm zero unprotected tables.
-- Expected result: 0 rows.
-- ==============================================================================
-- SELECT tablename
-- FROM pg_tables
-- WHERE schemaname = 'public' AND rowsecurity = false
-- ORDER BY tablename;
