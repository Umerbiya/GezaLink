-- ==============================================================================
-- SUPABASE-ONLY SQL — Run directly via the Supabase SQL Editor or CLI.
-- These statements reference auth.uid() and auth.users which only exist
-- inside the live Supabase Postgres instance, NOT in Prisma's shadow DB.
-- ==============================================================================

-- 1. AUTH FOREIGN KEY (profiles → auth.users)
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

CREATE OR REPLACE FUNCTION public.fn_get_auth_salesperson_sub_city()
RETURNS public."SubCityEthiopia" AS $$
DECLARE
    v_sub_city public."SubCityEthiopia";
BEGIN
    SELECT assigned_sub_city INTO v_sub_city
    FROM public.salesperson_profiles
    WHERE id = auth.uid()::uuid
    LIMIT 1;
    RETURN v_sub_city;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- ==============================================================================
-- 3. ROW LEVEL SECURITY — ENABLE
-- ==============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salesperson_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.local_broker_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.showing_requests ENABLE ROW LEVEL SECURITY;

-- ==============================================================================
-- 4. ROW LEVEL SECURITY — POLICIES
-- ==============================================================================

-- PROFILES
CREATE POLICY policy_profiles_public_select
  ON public.profiles FOR SELECT USING (true);

CREATE POLICY policy_profiles_owner_update
  ON public.profiles FOR UPDATE USING (id = auth.uid()::uuid);

CREATE POLICY policy_profiles_admin_all
  ON public.profiles FOR ALL USING (public.fn_get_auth_user_role() = 'admin');

-- SALESPERSON PROFILES
CREATE POLICY policy_salesperson_public_select
  ON public.salesperson_profiles FOR SELECT USING (is_active = true);

CREATE POLICY policy_salesperson_owner_update
  ON public.salesperson_profiles FOR UPDATE USING (id = auth.uid()::uuid);

CREATE POLICY policy_salesperson_admin_all
  ON public.salesperson_profiles FOR ALL USING (public.fn_get_auth_user_role() = 'admin');

-- LOCAL BROKER PROFILES
CREATE POLICY policy_local_broker_admin_all
  ON public.local_broker_profiles FOR ALL USING (public.fn_get_auth_user_role() = 'admin');

CREATE POLICY policy_local_broker_salesperson_all
  ON public.local_broker_profiles FOR ALL USING (managed_by_salesperson_id = auth.uid()::uuid);

-- LISTINGS
CREATE POLICY policy_listings_public_select
  ON public.listings FOR SELECT USING (status = 'active');

CREATE POLICY policy_listings_internal_select
  ON public.listings FOR SELECT USING (
    owner_id = auth.uid()::uuid OR
    sourcing_agent_id = auth.uid()::uuid OR
    local_broker_id = auth.uid()::uuid OR
    sub_city = public.fn_get_auth_salesperson_sub_city() OR
    public.fn_get_auth_user_role() = 'admin'
  );

CREATE POLICY policy_listings_owner_agent_mutate
  ON public.listings FOR ALL USING (
    owner_id = auth.uid()::uuid OR
    sourcing_agent_id = auth.uid()::uuid OR
    public.fn_get_auth_user_role() = 'admin'
  );

-- SHOWING REQUESTS
CREATE POLICY policy_showing_requests_client_all
  ON public.showing_requests FOR ALL USING (client_id = auth.uid()::uuid);

CREATE POLICY policy_showing_requests_salesperson_all
  ON public.showing_requests FOR ALL USING (
    assigned_salesperson_id = auth.uid()::uuid OR
    (status = 'requested' AND EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = showing_requests.listing_id
      AND l.sub_city = public.fn_get_auth_salesperson_sub_city()
    ))
  );

CREATE POLICY policy_showing_requests_admin_all
  ON public.showing_requests FOR ALL USING (public.fn_get_auth_user_role() = 'admin');
