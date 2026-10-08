-- Partner-app Phase 4.2 (stage-4.md §4.2): the deal / agreement / schedule reads keyed by
-- OFFER rather than lead. Mirrors partner-app/db/2026-10-07-partner-offer-keyed.sql.
--
-- Added       list_deal_payment_accounts_v2(offer)
--             get_deal_commission_preview_v2(offer, price, contract_type)
--             get_offer_agreement(offer)             — never returns the bound serial
-- Rewritten   get_broker_showing   + accepted_offer_id
--             list_broker_slots    no `leads` join; customer first name; phone only after the
--                                  OTP (the rule get_broker_showing already had); + v2 status
-- Kept        the lead-keyed v1 preview / accounts functions, for installed builds (5.3).
--
-- Why: Stage 2.8 made close_broker_deal_v2 take an offer, but the two reads the close-deal
-- screen makes while the broker types still took a lead id, and nothing mapped a completed
-- showing to its accepted offer. Idempotent (CREATE OR REPLACE), no backfill, no schema change.

CREATE OR REPLACE FUNCTION public.list_deal_payment_accounts_v2(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b         uuid := public._require_broker();
  v_city_id uuid;
BEGIN
  SELECT sc.city_id INTO v_city_id
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE o.id = p_offer_id AND l.local_broker_id = b;

  IF v_city_id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'kind', a.kind, 'provider_name', a.provider_name,
      'account_name', a.account_name, 'account_number', a.account_number
    ) ORDER BY a.kind, a.sort_order)
      FROM public.company_payment_accounts a
     WHERE a.city_id = v_city_id AND a.is_active = true
  ), '[]'::jsonb);
END
$$;

CREATE OR REPLACE FUNCTION public.get_deal_commission_preview_v2(
  p_offer_id uuid, p_closing_price numeric, p_contract_type text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b          uuid := public._require_broker();
  v_listing  record;
  v_contract public."ContractType";
  v_rule     record;
  v_total    numeric;
BEGIN
  IF p_closing_price IS NULL OR p_closing_price <= 0 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001';
  END IF;
  IF p_contract_type IS NULL THEN RAISE EXCEPTION 'invalid_input' USING ERRCODE = 'P0001'; END IF;
  v_contract := p_contract_type::public."ContractType";

  SELECT l.id, l.sub_city_id, l.listing_source, sc.city_id AS city_id
    INTO v_listing
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    JOIN public.sub_cities sc ON sc.id = l.sub_city_id
   WHERE o.id = p_offer_id AND l.local_broker_id = b;
  IF v_listing.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'P0003'; END IF;

  SELECT * INTO v_rule FROM public.commission_rules
   WHERE contract_type = v_contract AND listing_source = v_listing.listing_source
     AND city_id = v_listing.city_id
     AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
   ORDER BY effective_from DESC LIMIT 1;
  IF v_rule.id IS NULL THEN
    SELECT * INTO v_rule FROM public.commission_rules
     WHERE contract_type = v_contract AND listing_source = v_listing.listing_source
       AND city_id IS NULL
       AND effective_from <= now() AND (effective_to IS NULL OR effective_to > now())
     ORDER BY effective_from DESC LIMIT 1;
  END IF;
  IF v_rule.id IS NULL THEN RAISE EXCEPTION 'no_commission_rule' USING ERRCODE = 'P0005'; END IF;

  v_total := round(p_closing_price * v_rule.total_commission_pct, 2);

  RETURN jsonb_build_object(
    'total_commission', v_total::text,
    'total_commission_pct', v_rule.total_commission_pct
  );
END
$$;

CREATE OR REPLACE FUNCTION public.get_offer_agreement(p_offer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b          uuid := auth.uid();
  v_listing  uuid;
  v_closer   uuid;
  v_a        record;
  v_by_name  text;
BEGIN
  IF b IS NULL OR NOT public._profile_active(b) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  SELECT o.listing_id INTO v_listing FROM public.offers o WHERE o.id = p_offer_id;
  IF v_listing IS NULL THEN RAISE EXCEPTION 'offer_not_found' USING ERRCODE = 'P0002'; END IF;

  -- Raises offer_not_accepted itself when the offer is not accepted / is a backup.
  IF NOT EXISTS (SELECT 1 FROM public._agreement_capturers(p_offer_id) c WHERE c.profile_id = b) THEN
    RAISE EXCEPTION 'not_agreement_capturer' USING ERRCODE = 'P0001';
  END IF;
  v_closer := public._designated_closer(v_listing);

  SELECT a.id, a.status, a.filled_by_id, a.tenant_signed_at, a.owner_signed_at,
         (a.photo_document_id IS NOT NULL) AS has_photo, (a.transaction_id IS NOT NULL) AS has_deal,
         EXISTS (SELECT 1 FROM public.agreement_codes c WHERE c.agreement_id = a.id) AS code_bound
    INTO v_a
    FROM public.agreements a
   WHERE a.offer_id = p_offer_id
   ORDER BY a.created_at DESC LIMIT 1;

  IF v_a.id IS NOT NULL THEN
    SELECT p.full_name INTO v_by_name FROM public.profiles p WHERE p.id = v_a.filled_by_id;
  END IF;

  RETURN jsonb_build_object(
    'offer_id', p_offer_id,
    'is_closer', (v_closer IS NOT DISTINCT FROM b),
    'agreement', CASE WHEN v_a.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_a.id, 'status', v_a.status,
      'filled_by_id', v_a.filled_by_id, 'filled_by_name', v_by_name,
      'filled_by_me', (v_a.filled_by_id IS NOT DISTINCT FROM b),
      'tenant_signed_at', v_a.tenant_signed_at, 'owner_signed_at', v_a.owner_signed_at,
      'photo_uploaded', v_a.has_photo, 'code_bound', v_a.code_bound, 'closed', v_a.has_deal) END
  );
END
$$;

CREATE OR REPLACE FUNCTION public.get_broker_showing(p_showing_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b uuid := public._require_showing_executor(p_showing_id);
  v jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', sr.id, 'status', sr.status, 'outcome', sr.outcome,
    'status_v2', sr.status_v2, 'outcome_v2', sr.outcome_v2,
    'started_at', sr.started_at, 'code_verified', (sr.code_verified_at IS NOT NULL),
    'scheduled_at', sr.scheduled_at,
    'lead_id', sr.lead_id,
    'lead_ref', CASE WHEN ld.id IS NOT NULL
      THEN 'LD-' || to_char(ld.created_at, 'YYYY') || '-' || lpad((abs(hashtext(ld.id::text)) % 100000)::text, 5, '0') END,
    'listing_id', l.id, 'property_title', l.title,
    'requirement_id', sr.requirement_id,
    -- The requirement's accepted, non-backup offer on this listing: what the agreement
    -- and the deal are keyed by. NULL until an offer is accepted.
    'accepted_offer_id', (
      SELECT o.id FROM public.offers o
       WHERE o.requirement_id = sr.requirement_id AND o.listing_id = sr.listing_id
         AND o.status_v2 = 'accepted' AND o.backup_queued_at IS NULL
       ORDER BY o.updated_at DESC LIMIT 1),
    -- First name only. The phone is released after the OTP handshake and not
    -- before: the anti-leakage rule is unchanged.
    'customer_first_name', split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1),
    'tenant_name', split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1),
    'tenant_phone', CASE WHEN sr.code_verified_at IS NOT NULL
      THEN coalesce((SELECT cc.value FROM public.customer_contacts cc
                      WHERE cc.customer_id = sr.customer_id AND cc.kind = 'phone'
                      ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1), cp.phone_number) END,
    -- For coordination. Omitted when the executor IS the advisor.
    'advisor', CASE WHEN r.current_advisor_id IS NOT NULL AND r.current_advisor_id <> b
      THEN jsonb_build_object('id', ap.id, 'name', ap.full_name, 'phone', ap.phone_number) END,
    'requirement', CASE WHEN r.id IS NOT NULL
      THEN jsonb_build_object('occupants', r.occupant_count, 'move_in_from', r.move_in_from, 'move_in_to', r.move_in_to) END
  ) INTO v
  FROM public.showing_requests sr
  LEFT JOIN public.leads ld ON ld.id = sr.lead_id
  LEFT JOIN public.listings l ON l.id = sr.listing_id
  LEFT JOIN public.profiles cp ON cp.id = sr.client_id
  LEFT JOIN public.customers c ON c.id = sr.customer_id
  LEFT JOIN public.property_requirements r ON r.id = sr.requirement_id
  LEFT JOIN public.profiles ap ON ap.id = r.current_advisor_id
  WHERE sr.id = p_showing_id;
  IF v IS NULL THEN RAISE EXCEPTION 'showing_not_found' USING ERRCODE = 'P0002'; END IF;
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.list_broker_slots(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE b uuid := public._require_broker();
BEGIN
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', cs.id, 'slot_index', public._slot_index(cs.start_at),
      'slot_type', CASE
        WHEN cs.slot_type = 'showing_scheduled' AND sr.status_v2 = 'completed' THEN 'completed'
        WHEN cs.slot_type = 'showing_scheduled' AND sr.status = 'completed' THEN 'completed'
        ELSE cs.slot_type::text END,
      'start_at', cs.start_at, 'end_at', cs.end_at, 'note', cs.note,
      'showing_request_id', cs.showing_request_id,
      'showing_status', sr.status, 'showing_outcome', sr.outcome,
      'showing_status_v2', sr.status_v2, 'showing_outcome_v2', sr.outcome_v2,
      'listing_id', l.id, 'property_title', l.title,
      'tenant_name', nullif(split_part(coalesce(c.full_name, cp.full_name, ''), ' ', 1), ''),
      'tenant_phone', CASE WHEN sr.code_verified_at IS NOT NULL
        THEN coalesce((SELECT cc.value FROM public.customer_contacts cc
                        WHERE cc.customer_id = sr.customer_id AND cc.kind = 'phone'
                        ORDER BY cc.is_primary DESC, cc.created_at LIMIT 1), cp.phone_number) END
    )), '[]'::jsonb)
      FROM public.calendar_slots cs
      LEFT JOIN public.showing_requests sr ON sr.id = cs.showing_request_id
      LEFT JOIN public.listings l ON l.id = sr.listing_id
      LEFT JOIN public.profiles cp ON cp.id = sr.client_id
      LEFT JOIN public.customers c ON c.id = sr.customer_id
     WHERE cs.owner_id = b
       AND cs.start_at >= p_from::timestamptz
       AND cs.start_at < (p_to + 1)::timestamptz
  );
END
$$;

-- ===========================================================================
-- Ownership and grants (same shape as 20261003160000_workflow_deals)
-- ===========================================================================

DO $$
DECLARE
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  IF has_owner THEN
    ALTER FUNCTION public.list_deal_payment_accounts_v2(uuid) OWNER TO gezalink_owner;
    ALTER FUNCTION public.get_deal_commission_preview_v2(uuid, numeric, text) OWNER TO gezalink_owner;
    ALTER FUNCTION public.get_offer_agreement(uuid) OWNER TO gezalink_owner;
  END IF;

  REVOKE ALL ON FUNCTION public.list_deal_payment_accounts_v2(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.get_deal_commission_preview_v2(uuid, numeric, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.get_offer_agreement(uuid) FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.list_deal_payment_accounts_v2(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.get_deal_commission_preview_v2(uuid, numeric, text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.get_offer_agreement(uuid) TO service_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.list_deal_payment_accounts_v2(uuid) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.get_deal_commission_preview_v2(uuid, numeric, text) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.get_offer_agreement(uuid) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.list_deal_payment_accounts_v2(uuid) FROM anon;
    REVOKE ALL ON FUNCTION public.get_deal_commission_preview_v2(uuid, numeric, text) FROM anon;
    REVOKE ALL ON FUNCTION public.get_offer_agreement(uuid) FROM anon;
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regproc('public.list_deal_payment_accounts_v2') IS NULL
     OR to_regproc('public.get_deal_commission_preview_v2') IS NULL
     OR to_regproc('public.get_offer_agreement') IS NULL THEN
    RAISE EXCEPTION 'phase 4.2: expected the three offer-keyed functions';
  END IF;
END
$$;
