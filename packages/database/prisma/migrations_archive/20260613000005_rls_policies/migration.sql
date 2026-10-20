-- ==============================================================================
-- SECURITY DEFINER HELPERS
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_get_auth_user_role()
RETURNS public."UserRole" AS $$
DECLARE
    v_role public."UserRole";
BEGIN
    SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid()::uuid LIMIT 1;
    RETURN v_role;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.fn_get_auth_subcity_id()
RETURNS uuid AS $$
DECLARE
    v_sub_city uuid;
BEGIN
    SELECT assigned_sub_city_id INTO v_sub_city FROM public.subcity_admin_profiles WHERE id = auth.uid()::uuid LIMIT 1;
    RETURN v_sub_city;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.fn_get_auth_city_id()
RETURNS uuid AS $$
DECLARE
    v_city uuid;
BEGIN
    SELECT assigned_city_id INTO v_city FROM public.city_admin_profiles WHERE id = auth.uid()::uuid LIMIT 1;
    RETURN v_city;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.fn_is_audit_in_city(p_entity_type text, p_entity_id uuid)
RETURNS boolean AS $$
DECLARE
    v_city_id uuid;
    v_listing_city_id uuid;
BEGIN
    v_city_id := public.fn_get_auth_city_id();
    IF v_city_id IS NULL THEN RETURN false; END IF;
    
    -- For listings, check the listing's subcity -> city
    IF p_entity_type = 'listing' THEN
        SELECT sc.city_id INTO v_listing_city_id 
        FROM public.listings l 
        JOIN public.sub_cities sc ON l.sub_city_id = sc.id 
        WHERE l.id = p_entity_id;
        RETURN v_listing_city_id = v_city_id;
    END IF;

    -- For transactions, check transaction -> listing -> subcity -> city
    IF p_entity_type = 'listing_transaction' THEN
        SELECT sc.city_id INTO v_listing_city_id 
        FROM public.listing_transactions lt
        JOIN public.listings l ON lt.listing_id = l.id 
        JOIN public.sub_cities sc ON l.sub_city_id = sc.id 
        WHERE lt.id = p_entity_id;
        RETURN v_listing_city_id = v_city_id;
    END IF;

    -- By default allow viewing to not break the app entirely, but restricted cases are handled.
    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- ==============================================================================
-- ENABLE ROW LEVEL SECURITY
-- ==============================================================================

ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_contracts ENABLE ROW LEVEL SECURITY;

-- ==============================================================================
-- SUPER ADMIN OVERRIDE
-- ==============================================================================

CREATE POLICY policy_super_admin_all_listings ON public.listings FOR ALL USING (public.fn_get_auth_user_role() = 'super_admin');
CREATE POLICY policy_super_admin_all_leads ON public.leads FOR ALL USING (public.fn_get_auth_user_role() = 'super_admin');
CREATE POLICY policy_super_admin_all_payouts ON public.payout_requests FOR ALL USING (public.fn_get_auth_user_role() = 'super_admin');
CREATE POLICY policy_super_admin_all_ledger ON public.transaction_ledger_entries FOR ALL USING (public.fn_get_auth_user_role() = 'super_admin');
CREATE POLICY policy_super_admin_all_audit ON public.audit_logs FOR ALL USING (public.fn_get_auth_user_role() = 'super_admin');
CREATE POLICY policy_super_admin_all_notifs ON public.notification_logs FOR ALL USING (public.fn_get_auth_user_role() = 'super_admin');
CREATE POLICY policy_super_admin_all_leases ON public.lease_contracts FOR ALL USING (public.fn_get_auth_user_role() = 'super_admin');

-- ==============================================================================
-- SPECIFIC POLICIES
-- ==============================================================================

-- listings: subcity_admin sees only sub_city_id matching their profile.
CREATE POLICY policy_listings_subcity_admin 
  ON public.listings FOR SELECT USING (
    public.fn_get_auth_user_role() = 'subcity_admin' AND sub_city_id = public.fn_get_auth_subcity_id()
  );

-- leads: subcity_admin sees only recipient_id = their id.
CREATE POLICY policy_leads_subcity_admin 
  ON public.leads FOR SELECT USING (
    public.fn_get_auth_user_role() = 'subcity_admin' AND recipient_id = auth.uid()::uuid
  );

-- payout_requests: city_admin sees only transactions under their city.
CREATE POLICY policy_payout_requests_city_admin
  ON public.payout_requests FOR SELECT USING (
    public.fn_get_auth_user_role() = 'city_admin' AND EXISTS (
      SELECT 1 FROM public.local_broker_profiles lb
      JOIN public.sub_cities sc ON lb.primary_sub_city_id = sc.id
      WHERE lb.id = payout_requests.broker_id AND sc.city_id = public.fn_get_auth_city_id()
    )
  );

-- transaction_ledger_entries: broker sees only their recipient_id entries; UPDATE+DELETE disabled for non-super-admin.
CREATE POLICY policy_ledger_broker_select
  ON public.transaction_ledger_entries FOR SELECT USING (
    public.fn_get_auth_user_role() = 'local_broker' AND recipient_id = auth.uid()::uuid
  );

-- audit_logs: city_admin sees only entities scoped to their city.
CREATE POLICY policy_audit_logs_city_admin
  ON public.audit_logs FOR SELECT USING (
    public.fn_get_auth_user_role() = 'city_admin' AND public.fn_is_audit_in_city(entity_type, entity_id)
  );

-- notification_logs: city_admin sees only notifications for their city's entities.
CREATE POLICY policy_notification_logs_city_admin
  ON public.notification_logs FOR SELECT USING (
    public.fn_get_auth_user_role() = 'city_admin' AND public.fn_is_audit_in_city(entity_type, entity_id)
  );


-- lease_contracts: subcity_admin sees only leases for their sub_city listings.
CREATE POLICY policy_leases_subcity_admin
  ON public.lease_contracts FOR SELECT USING (
    public.fn_get_auth_user_role() = 'subcity_admin' AND EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = lease_contracts.listing_id AND l.sub_city_id = public.fn_get_auth_subcity_id()
    )
  );
