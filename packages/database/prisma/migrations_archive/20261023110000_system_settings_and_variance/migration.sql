-- Oct-19 plan P4.4 + P4.5.
--
-- P4.5 (audit F4 / §3.6): operating constants that were buried in code become columns of the
-- append-only system_configuration, each defaulting to today's value, and are read in SQL through
-- one helper, `_cfg(key)`, and in TypeScript through `getSystemSettings()`.
--   offer_reminder_hours 12     offer SMS reminder (cron/offer-expiry.ts)
--   offer_ghost_hours 48        offer goes quiet -> ghost
--   ghost_exit_calls 3          logged calls that expire a ghost offer
--   ghost_exit_days 5           days in ghost that expire it
--   offer_counter_cap 10        counter-offer rounds           (_apply_offer_response)
--   reserve_ttl_hours 72        hard-reserve window            (_open_reservation, extension)
--   lease_renewal_lead_days 60  renewal reminder lead          (close_broker_deal_v2, resubmit_broker_deal)
--   requirement_budget_band_pct 20  +- band of an auto requirement (_find_or_create_requirement)
--   variance_tolerance_pct 2    P4.4: allowed gap, paper amount vs closing price
-- company_commission_percentage is dropped: it set the rate of a bypass dispute's frozen amount
-- only, while every real commission comes from commission_rules. flagBypass now reads the rule.
--
-- P4.4 (audit E6): the gap between the agreement's agreed_amount and the deal's closing_price is
-- stored on the deal (agreed_amount_variance_pct, positive = closed above the paper) by a trigger,
-- so close, resubmit and any future writer share one computation. verifyDeal refuses when
-- |variance| exceeds variance_tolerance_pct and no supervisor approval exists
-- (`variance_approval_required`, in TypeScript).

ALTER TABLE public.system_configuration
  ADD COLUMN offer_reminder_hours        integer       NOT NULL DEFAULT 12,
  ADD COLUMN offer_ghost_hours           integer       NOT NULL DEFAULT 48,
  ADD COLUMN ghost_exit_calls            integer       NOT NULL DEFAULT 3,
  ADD COLUMN ghost_exit_days             integer       NOT NULL DEFAULT 5,
  ADD COLUMN offer_counter_cap           integer       NOT NULL DEFAULT 10,
  ADD COLUMN reserve_ttl_hours           integer       NOT NULL DEFAULT 72,
  ADD COLUMN lease_renewal_lead_days     integer       NOT NULL DEFAULT 60,
  ADD COLUMN requirement_budget_band_pct integer       NOT NULL DEFAULT 20,
  ADD COLUMN variance_tolerance_pct      numeric(5,2)  NOT NULL DEFAULT 2.00;

ALTER TABLE public.system_configuration
  ADD CONSTRAINT ck_sysconfig_offer_hours CHECK (offer_reminder_hours > 0 AND offer_ghost_hours > offer_reminder_hours),
  ADD CONSTRAINT ck_sysconfig_ghost_exit CHECK (ghost_exit_calls > 0 AND ghost_exit_days > 0),
  ADD CONSTRAINT ck_sysconfig_counter_cap CHECK (offer_counter_cap BETWEEN 1 AND 50),
  ADD CONSTRAINT ck_sysconfig_reserve_ttl CHECK (reserve_ttl_hours BETWEEN 1 AND 720),
  ADD CONSTRAINT ck_sysconfig_lease_lead CHECK (lease_renewal_lead_days BETWEEN 1 AND 365),
  ADD CONSTRAINT ck_sysconfig_budget_band CHECK (requirement_budget_band_pct BETWEEN 1 AND 90),
  ADD CONSTRAINT ck_sysconfig_variance_tol CHECK (variance_tolerance_pct >= 0 AND variance_tolerance_pct <= 100);

ALTER TABLE public.system_configuration DROP COLUMN company_commission_percentage;

-- ---------------------------------------------------------------------------
-- _cfg(key): the current value of one numeric setting. Unknown keys raise; an empty table
-- (a fresh database before the first config row) falls back to the defaults above.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._cfg(p_key text) RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s record;
  v numeric;
BEGIN
  IF p_key NOT IN ('offer_reminder_hours', 'offer_ghost_hours', 'ghost_exit_calls', 'ghost_exit_days',
                   'offer_counter_cap', 'reserve_ttl_hours', 'lease_renewal_lead_days',
                   'requirement_budget_band_pct', 'variance_tolerance_pct') THEN
    RAISE EXCEPTION 'unknown_setting' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO s FROM public.system_configuration ORDER BY created_at DESC LIMIT 1;
  v := CASE p_key
    WHEN 'offer_reminder_hours' THEN s.offer_reminder_hours
    WHEN 'offer_ghost_hours' THEN s.offer_ghost_hours
    WHEN 'ghost_exit_calls' THEN s.ghost_exit_calls
    WHEN 'ghost_exit_days' THEN s.ghost_exit_days
    WHEN 'offer_counter_cap' THEN s.offer_counter_cap
    WHEN 'reserve_ttl_hours' THEN s.reserve_ttl_hours
    WHEN 'lease_renewal_lead_days' THEN s.lease_renewal_lead_days
    WHEN 'requirement_budget_band_pct' THEN s.requirement_budget_band_pct
    WHEN 'variance_tolerance_pct' THEN s.variance_tolerance_pct
  END;
  RETURN coalesce(v, CASE p_key
    WHEN 'offer_reminder_hours' THEN 12 WHEN 'offer_ghost_hours' THEN 48
    WHEN 'ghost_exit_calls' THEN 3 WHEN 'ghost_exit_days' THEN 5
    WHEN 'offer_counter_cap' THEN 10 WHEN 'reserve_ttl_hours' THEN 72
    WHEN 'lease_renewal_lead_days' THEN 60 WHEN 'requirement_budget_band_pct' THEN 20
    WHEN 'variance_tolerance_pct' THEN 2 END);
END
$function$;

-- Internal helper: no client may call it (the definer functions that use it run as the owner).
DO $$
DECLARE
  f text := 'public._cfg(text)';
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
  r text;
BEGIN
  IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Functions that read the settings. Each is patched from its current definition, and aborts if
-- the text it expects is not there (so a drifted definition is noticed, not silently skipped).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp._patch_fn(p_sig regprocedure, p_from text, p_to text) RETURNS void
 LANGUAGE plpgsql AS $$
DECLARE v_def text;
BEGIN
  v_def := pg_get_functiondef(p_sig);
  IF position(p_from IN v_def) = 0 THEN
    RAISE EXCEPTION 'expected text not found in %: %', p_sig, p_from;
  END IF;
  EXECUTE replace(v_def, p_from, p_to);
END
$$;

SELECT pg_temp._patch_fn('public._open_reservation(uuid,uuid,timestamptz)',
  $a$p_reserved_at + interval '72 hours'$a$,
  $b$p_reserved_at + make_interval(hours => public._cfg('reserve_ttl_hours')::int)$b$);

SELECT pg_temp._patch_fn('public._apply_offer_response(uuid,"OfferActorRole",text,numeric,uuid,uuid,uuid)',
  $a$v_max_rounds   constant integer := 10;$a$,
  $b$v_max_rounds   constant integer := public._cfg('offer_counter_cap')::int;$b$);

SELECT pg_temp._patch_fn('public._find_or_create_requirement(uuid,uuid,"InquiryChannel",uuid)',
  $a$round(v_listing.price * 0.8, 2), round(v_listing.price * 1.2, 2)$a$,
  $b$round(v_listing.price * (1 - public._cfg('requirement_budget_band_pct') / 100), 2),
            round(v_listing.price * (1 + public._cfg('requirement_budget_band_pct') / 100), 2)$b$);

SELECT pg_temp._patch_fn('public.close_broker_deal_v2(uuid,jsonb)',
  $a$v_lease_end - interval '60 days'$a$,
  $b$v_lease_end - make_interval(days => public._cfg('lease_renewal_lead_days')::int)$b$);

SELECT pg_temp._patch_fn('public.resubmit_broker_deal(uuid,jsonb)',
  $a$interval '60 days'$a$,
  $b$make_interval(days => public._cfg('lease_renewal_lead_days')::int)$b$);

-- ---------------------------------------------------------------------------
-- P4.4: the paper-vs-closing variance, computed in one place.
-- ---------------------------------------------------------------------------
ALTER TABLE public.listing_transactions
  ADD COLUMN agreed_amount_variance_pct numeric(8,2);

CREATE OR REPLACE FUNCTION public._deal_agreed_variance(p_offer uuid, p_closing numeric) RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN a.agreed_amount IS NULL OR a.agreed_amount = 0 THEN NULL
              ELSE round((p_closing - a.agreed_amount) / a.agreed_amount * 100, 2) END
    FROM public.agreements a
   WHERE a.offer_id = p_offer AND a.status IN ('photo_uploaded', 'verified')
   ORDER BY a.created_at DESC
   LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public._trg_deal_agreed_variance() RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.agreed_amount_variance_pct := public._deal_agreed_variance(NEW.offer_id, NEW.closing_price);
  RETURN NEW;
END
$function$;

CREATE TRIGGER trg_deal_agreed_variance
  BEFORE INSERT OR UPDATE OF closing_price ON public.listing_transactions
  FOR EACH ROW EXECUTE FUNCTION public._trg_deal_agreed_variance();

-- Existing deals: fill the new column from their agreement (the column only; no other trigger fires).
UPDATE public.listing_transactions t
   SET agreed_amount_variance_pct = public._deal_agreed_variance(t.offer_id, t.closing_price)
 WHERE t.offer_id IS NOT NULL;

-- Internal helpers, like _cfg: not callable by clients.
DO $$
DECLARE
  f text;
  r text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH f IN ARRAY ARRAY['public._deal_agreed_variance(uuid,numeric)', 'public._trg_deal_agreed_variance()'] LOOP
    IF has_owner THEN EXECUTE format('ALTER FUNCTION %s OWNER TO gezalink_owner', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
    END LOOP;
  END LOOP;
END
$$;
