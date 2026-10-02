--
-- PostgreSQL database dump
--

\restrict gIuqwYIySgyNAbLBjs40l9FxPVW7ckW6UXlgRbyIJQgY2RDaEaCEK7cHds7jpVg

-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.11 (Debian 17.11-1.pgdg13+2)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA auth;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: storage; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA storage;


--
-- Name: aal_level; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.aal_level AS ENUM (
    'aal1',
    'aal2',
    'aal3'
);


--
-- Name: code_challenge_method; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.code_challenge_method AS ENUM (
    's256',
    'plain'
);


--
-- Name: factor_status; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.factor_status AS ENUM (
    'unverified',
    'verified'
);


--
-- Name: factor_type; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.factor_type AS ENUM (
    'totp',
    'webauthn',
    'phone',
    'recovery_code'
);


--
-- Name: oauth_authorization_status; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.oauth_authorization_status AS ENUM (
    'pending',
    'approved',
    'denied',
    'expired'
);


--
-- Name: oauth_client_type; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.oauth_client_type AS ENUM (
    'public',
    'confidential'
);


--
-- Name: oauth_registration_type; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.oauth_registration_type AS ENUM (
    'dynamic',
    'manual'
);


--
-- Name: oauth_response_type; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.oauth_response_type AS ENUM (
    'code'
);


--
-- Name: one_time_token_type; Type: TYPE; Schema: auth; Owner: -
--

CREATE TYPE auth.one_time_token_type AS ENUM (
    'confirmation_token',
    'reauthentication_token',
    'recovery_token',
    'email_change_token_new',
    'email_change_token_current',
    'phone_change_token'
);


--
-- Name: AdjustmentKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AdjustmentKind" AS ENUM (
    'adjustment',
    'reversal'
);


--
-- Name: AdjustmentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AdjustmentStatus" AS ENUM (
    'pending',
    'approved',
    'rejected'
);


--
-- Name: AgreementCodeStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AgreementCodeStatus" AS ENUM (
    'issued',
    'allocated_to_actor',
    'consumed_on_deal',
    'voided'
);


--
-- Name: AgreementEventType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AgreementEventType" AS ENUM (
    'drafted',
    'filled',
    'contact_exchanged',
    'tenant_signed',
    'owner_signed',
    'photo_uploaded',
    'code_consumed',
    'verified'
);


--
-- Name: AgreementStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AgreementStatus" AS ENUM (
    'draft',
    'filled',
    'tenant_signed',
    'owner_signed',
    'photo_uploaded',
    'verified'
);


--
-- Name: AssignmentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AssignmentStatus" AS ENUM (
    'active',
    'blocked',
    'revoked'
);


--
-- Name: AuditAction; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."AuditAction" AS ENUM (
    'status_change',
    'payout_edit',
    'listing_edit',
    'admin_override',
    'bypass_flagged',
    'verification_approved',
    'verification_rejected',
    'lead_generated',
    'lead_premium_unlocked',
    'listing_closeout_committed',
    'payout_requested',
    'payout_settled',
    'dispute_initiated',
    'dispute_resolved',
    'broker_tier_changed',
    'identity_verified',
    'contact_attempt_created',
    'contact_attempt_converted',
    'lead_qualified',
    'availability_verified',
    'showing_scheduled',
    'showing_started',
    'showing_verified',
    'showing_completed',
    'deal_closed',
    'deal_verified',
    'invoice_generated',
    'commission_payment_submitted',
    'commission_paid',
    'deal_offer_backfill_required',
    'deal_verified_manual_override',
    'offer_ghosted',
    'offer_ghost_expired',
    'offer_closed_off_platform_organic',
    'offer_closed_off_platform_matched',
    'listing_flagged_reverification',
    'tenant_confirmation_recorded',
    'variance_exception_approved',
    'customer_identity_merge_review',
    'property_request_matched',
    'property_request_closed',
    'lead_closed',
    'property_request_created',
    'contact_attempt_marked_unreachable',
    'customer_preferences_updated',
    'property_request_created_from_interaction',
    'lead_advisor_reassigned',
    'callback_scheduled',
    'callback_completed',
    'callback_missed',
    'callback_rescheduled',
    'lead_qualification_amended'
);


--
-- Name: BrokerTier; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BrokerTier" AS ENUM (
    'standard',
    'verified',
    'premium'
);


--
-- Name: CalendarSlotType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CalendarSlotType" AS ENUM (
    'available',
    'showing_scheduled',
    'personal_time',
    'company_activity'
);


--
-- Name: CallCenterActionOutcome; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CallCenterActionOutcome" AS ENUM (
    'reached_declined',
    'reached_continuing',
    'reached_extension',
    'unreachable_documented'
);


--
-- Name: CallCenterActionType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CallCenterActionType" AS ENUM (
    'offer_accept',
    'offer_decline',
    'offer_counter',
    'reservation_extend',
    'ghost_call_attempt',
    'offer_submit'
);


--
-- Name: CallCenterOnBehalfParty; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CallCenterOnBehalfParty" AS ENUM (
    'tenant',
    'owner',
    'reserving_tenant'
);


--
-- Name: CallbackReason; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CallbackReason" AS ENUM (
    'customer_requested',
    'missed_call',
    'needs_time_to_decide',
    'awaiting_document',
    'internal_follow_up',
    'other'
);


--
-- Name: CallbackStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CallbackStatus" AS ENUM (
    'scheduled',
    'completed',
    'missed',
    'cancelled'
);


--
-- Name: CompanyPaymentAccountKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CompanyPaymentAccountKind" AS ENUM (
    'bank',
    'wallet'
);


--
-- Name: ConstructionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ConstructionStatus" AS ENUM (
    'off_plan',
    'under_construction',
    'ready_to_move'
);


--
-- Name: ContactAttemptStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ContactAttemptStatus" AS ENUM (
    'pending',
    'converted',
    'expired',
    'unreachable'
);


--
-- Name: ContractType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ContractType" AS ENUM (
    'rental',
    'sale'
);


--
-- Name: CustomerContactChannel; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CustomerContactChannel" AS ENUM (
    'phone',
    'whatsapp',
    'telegram'
);


--
-- Name: DealVerificationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DealVerificationStatus" AS ENUM (
    'pending_financial_verification',
    'verified',
    'rejected'
);


--
-- Name: DisputeResolution; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."DisputeResolution" AS ENUM (
    'pending',
    'refunded_to_tenant',
    'released_to_platform',
    'split'
);


--
-- Name: InvoiceStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."InvoiceStatus" AS ENUM (
    'active',
    'void'
);


--
-- Name: LeadClosureReason; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."LeadClosureReason" AS ENUM (
    'found_elsewhere',
    'budget_too_low',
    'no_longer_looking',
    'requirements_changed',
    'could_not_contact',
    'customer_cancelled',
    'property_unavailable',
    'not_interested',
    'other'
);


--
-- Name: LeadSource; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."LeadSource" AS ENUM (
    'contact',
    'offer',
    'find_me'
);


--
-- Name: LeadStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."LeadStatus" AS ENUM (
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


--
-- Name: LedgerEntryType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."LedgerEntryType" AS ENUM (
    'commission_credit',
    'payout_debit',
    'adjustment',
    'dispute_hold',
    'dispute_release'
);


--
-- Name: LegalDocumentType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."LegalDocumentType" AS ENUM (
    'owner_authorization',
    'lease_agreement',
    'title_deed',
    'signed_agreement_photo'
);


--
-- Name: ListerVerificationOutcome; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListerVerificationOutcome" AS ENUM (
    'confirmed_available',
    'confirmed_unavailable',
    'unreachable'
);


--
-- Name: ListerVerificationTaskStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListerVerificationTaskStatus" AS ENUM (
    'open',
    'resolved'
);


--
-- Name: ListerVerificationTrigger; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListerVerificationTrigger" AS ENUM (
    'ghost_ladder',
    'availability_check'
);


--
-- Name: ListingPurpose; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingPurpose" AS ENUM (
    'sale',
    'rent'
);


--
-- Name: ListingReportStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingReportStatus" AS ENUM (
    'pending',
    'reviewed',
    'action_taken',
    'dismissed'
);


--
-- Name: ListingSource; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingSource" AS ENUM (
    'owner_self_listed',
    'subcity_admin_sourced',
    'standard_broker_sourced',
    'premium_broker_sourced',
    'verified_broker_sourced'
);


--
-- Name: ListingStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingStatus" AS ENUM (
    'draft',
    'active',
    'pending_verification',
    'rented',
    'sold',
    'expired',
    'closed',
    'unavailable',
    'sold_outside_platform',
    'rented_outside_platform',
    'temporarily_closed',
    'reserved',
    'under_offer'
);


--
-- Name: ListingTier; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ListingTier" AS ENUM (
    'tier_1_free',
    'tier_2_premium'
);


--
-- Name: MediaAssetStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaAssetStatus" AS ENUM (
    'pending',
    'ready',
    'failed'
);


--
-- Name: MediaProvider; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaProvider" AS ENUM (
    'supabase',
    'r2',
    'stream'
);


--
-- Name: MediaType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaType" AS ENUM (
    'image',
    'video'
);


--
-- Name: MediaUploadSource; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."MediaUploadSource" AS ENUM (
    'company_photographer',
    'owner_upload'
);


--
-- Name: NotificationChannel; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."NotificationChannel" AS ENUM (
    'sms',
    'telegram',
    'whatsapp',
    'in_app'
);


--
-- Name: NotificationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."NotificationStatus" AS ENUM (
    'queued',
    'sent',
    'delivered',
    'failed'
);


--
-- Name: OccupantType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OccupantType" AS ENUM (
    'family',
    'individual',
    'company',
    'students',
    'other'
);


--
-- Name: OfferActorRole; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OfferActorRole" AS ENUM (
    'tenant',
    'owner'
);


--
-- Name: OfferActorType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OfferActorType" AS ENUM (
    'self',
    'call_center'
);


--
-- Name: OfferAdvisorActionType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OfferAdvisorActionType" AS ENUM (
    'owner_outreach_logged',
    'owner_nudged',
    'note'
);


--
-- Name: OfferEventType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OfferEventType" AS ENUM (
    'offer',
    'counter',
    'accept',
    'decline',
    'withdraw',
    'auto_decline',
    'fell_through'
);


--
-- Name: OfferStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OfferStatus" AS ENUM (
    'awaiting_owner',
    'awaiting_tenant',
    'accepted',
    'declined',
    'withdrawn',
    'auto_declined',
    'fell_through',
    'expired',
    'ghost'
);


--
-- Name: PaymentChannel; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PaymentChannel" AS ENUM (
    'bank_transfer',
    'cash',
    'telebirr',
    'chapa',
    'wallet'
);


--
-- Name: PaymentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PaymentStatus" AS ENUM (
    'pending',
    'confirmed',
    'failed',
    'refunded'
);


--
-- Name: PayoutStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PayoutStatus" AS ENUM (
    'pending',
    'approved',
    'rejected',
    'settled',
    'payment_submitted'
);


--
-- Name: PayoutType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PayoutType" AS ENUM (
    'broker',
    'subcity_admin',
    'city_admin',
    'company'
);


--
-- Name: PreferredLanguage; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PreferredLanguage" AS ENUM (
    'en',
    'am'
);


--
-- Name: PropertyRequestStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PropertyRequestStatus" AS ENUM (
    'pending',
    'matched',
    'closed'
);


--
-- Name: PropertyType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PropertyType" AS ENUM (
    'house',
    'apartment',
    'condo',
    'commercial',
    'land'
);


--
-- Name: RenewalStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."RenewalStatus" AS ENUM (
    'upcoming',
    'notified',
    'renewed',
    'lapsed'
);


--
-- Name: ReservationConflictStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ReservationConflictStatus" AS ENUM (
    'pending',
    'resolved_first_wins',
    'resolved_overridden'
);


--
-- Name: ShowingOutcome; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ShowingOutcome" AS ENUM (
    'interested',
    'not_interested',
    'needs_follow_up',
    'owner_cancelled',
    'tenant_did_not_attend'
);


--
-- Name: ShowingStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ShowingStatus" AS ENUM (
    'requested',
    'dispatched',
    'confirmed',
    'completed',
    'cancelled',
    'bypassed',
    'scheduled',
    'in_progress'
);


--
-- Name: TenantConfirmationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."TenantConfirmationStatus" AS ENUM (
    'not_required',
    'pending',
    'confirmed',
    'mismatch'
);


--
-- Name: UserRole; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UserRole" AS ENUM (
    'super_admin',
    'city_admin',
    'subcity_admin',
    'local_broker',
    'tenant',
    'direct_owner',
    'city_finance',
    'call_center_agent',
    'advisor'
);


--
-- Name: VerificationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."VerificationStatus" AS ENUM (
    'unverified',
    'pending',
    'verified',
    'rejected'
);


--
-- Name: VerifiedVia; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."VerifiedVia" AS ENUM (
    'agreement',
    'manual_override'
);


--
-- Name: WatermarkStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."WatermarkStatus" AS ENUM (
    'pending',
    'applied',
    'failed'
);


--
-- Name: buckettype; Type: TYPE; Schema: storage; Owner: -
--

CREATE TYPE storage.buckettype AS ENUM (
    'STANDARD',
    'ANALYTICS',
    'VECTOR'
);


--
-- Name: email(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.email() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.email', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email')
  )::text
$$;


--
-- Name: jwt(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.jwt() RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
  select 
    coalesce(
        nullif(current_setting('request.jwt.claim', true), ''),
        nullif(current_setting('request.jwt.claims', true), '')
    )::jsonb
$$;


--
-- Name: role(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.role() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;


--
-- Name: uid(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;


--
-- Name: _attach_or_create_offer_lead(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._attach_or_create_offer_lead(p_offer_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_listing_id uuid;
  v_tenant_id  uuid;
  v_existing   uuid;
  v_high       boolean;
  v_sub_city   uuid;
  v_city       uuid;
  v_advisor    uuid;
  v_name       text;
  v_contact    text;
  v_dedup      uuid;
  v_lead_id    uuid;
  v_identity   uuid;
begin
  select ofr.listing_id, ofr.tenant_id, ofr.lead_id, ofr.assigned_advisor_id,
         l.is_high_value, l.sub_city_id, sc.city_id
    into v_listing_id, v_tenant_id, v_existing, v_advisor, v_high, v_sub_city, v_city
    from public.offers ofr
    join public.listings l  on l.id  = ofr.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ofr.id = p_offer_id;
  if v_listing_id is null then return null; end if;

  -- §5a: below-threshold acceptance exits the managed flow (phone reveal, no lead).
  if not coalesce(v_high, false) then return null; end if;

  -- Idempotent: a bridged offer keeps its lead (guards a re-accept / retry).
  if v_existing is not null then return v_existing; end if;

  -- Phase 2: this tenant's customer identity, by the bridge or by a normalized
  -- phone match. Lookup only — never created here.
  if v_tenant_id is not null then
    select coalesce(
      (select ci.id from public.customer_identities ci where ci.profile_id = v_tenant_id),
      (select cp.customer_identity_id
         from public.customer_contact_points cp
         join public.profiles pr on pr.id = v_tenant_id
        where pr.phone_number is not null
          and cp.value = pr.phone_number
        limit 1)
    ) into v_identity;
  end if;

  -- §3 dedup: if a live Path-A (or earlier) lead already exists for this
  -- (listing, tenant) pair, ATTACH to it instead of forking a second lead /
  -- showing schedule. Prefer the most recently touched active lead.
  if v_tenant_id is not null then
    select id into v_dedup
      from public.leads
     where listing_id = v_listing_id
       and authenticated_prospect_id = v_tenant_id
       and status not in ('converted', 'archived')
     order by created_at desc
     limit 1;
    if v_dedup is not null then
      update public.offers set lead_id = v_dedup where id = p_offer_id;
      -- Fill an UNOWNED lead only (coalesce keeps an existing owner): the lead may
      -- have been qualified before this offer existed, in which case its advisor
      -- is the incumbent and stays. Same rule for the identity link.
      update public.leads
         set owning_advisor_id   = coalesce(owning_advisor_id, v_advisor),
             customer_identity_id = coalesce(customer_identity_id, v_identity)
       where id = v_dedup;
      return v_dedup;
    end if;
  end if;

  select full_name, phone_number into v_name, v_contact
    from public.profiles where id = v_tenant_id;

  insert into public.leads (
    listing_id, prospect_name, prospect_contact, message,
    authenticated_prospect_id, source, status, tc_accepted_at,
    city_id, sub_city_id, owning_advisor_id, customer_identity_id
  ) values (
    v_listing_id, coalesce(nullif(btrim(v_name), ''), 'Tenant'), coalesce(v_contact, ''),
    'Auto-created from an accepted offer (Path B).',
    v_tenant_id, 'offer', 'availability_confirmed', now(),
    v_city, v_sub_city, v_advisor, v_identity
  ) returning id into v_lead_id;

  update public.offers set lead_id = v_lead_id where id = p_offer_id;
  return v_lead_id;
end;
$$;


--
-- Name: _broker_tier(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._broker_tier(p_broker uuid) RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select tier::text from public.local_broker_profiles where id = p_broker;
$$;


--
-- Name: _can_reschedule(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._can_reschedule(p_id uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select
    exists (select 1 from public.subcity_admin_profiles sa where sa.id = p_id)
    or coalesce((select lb.tier::text from public.local_broker_profiles lb where lb.id = p_id), '') = 'premium';
$$;


--
-- Name: _mark_agreement_signed(uuid, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_actor uuid := public._require_scheduler();
  v_role text;
  v_agreement record;
  v_next public."AgreementStatus";
  v_event public."AgreementEventType";
  v_listing record;
  v_winner uuid;
  v_winner_offer uuid;
begin
  select role into v_role from public.profiles where id = v_actor;
  select * into v_agreement from public.agreements where id = p_agreement_id;
  if v_agreement is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  if p_which = 'tenant' then
    if v_agreement.status <> 'filled' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_next := 'tenant_signed'; v_event := 'tenant_signed';
    update public.agreements set status = v_next, tenant_signed_at = p_occurred_at, updated_at = now() where id = p_agreement_id;
  else
    if v_agreement.status <> 'tenant_signed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_next := 'owner_signed'; v_event := 'owner_signed';
    update public.agreements set status = v_next, owner_signed_at = p_occurred_at, updated_at = now() where id = p_agreement_id;
  end if;

  insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    values (p_agreement_id, v_actor, v_role::public."UserRole", v_event, p_occurred_at);

  -- ── §6 Tier 2 trigger (tenant signature only) ─────────────────────────────
  if p_which = 'tenant' then
    -- Serialize concurrent signatures on the same listing.
    select id, is_single_unit, status into v_listing
      from public.listings where id = v_agreement.listing_id for update;

    if v_listing.is_single_unit then
      if v_listing.status = 'reserved' then
        -- Tie-break: record a conflict against the current reserve holder.
        select a.id into v_winner
          from public.agreements a
         where a.listing_id = v_agreement.listing_id and a.id <> p_agreement_id
           and a.status in ('tenant_signed','owner_signed','photo_uploaded','verified')
         order by a.tenant_signed_at asc nulls last limit 1;
        if v_winner is not null then
          insert into public.reservation_conflicts (listing_id, winning_agreement_id, losing_agreement_id)
            values (v_agreement.listing_id, v_winner, p_agreement_id);
        end if;
      else
        -- First signer wins the hard reserve (72h TTL).
        update public.listings
           set status = 'reserved',
               reserved_at = p_occurred_at,
               reserved_deadline_at = p_occurred_at + interval '72 hours',
               reservation_extension_used = false,
               updated_at = now()
         where id = v_agreement.listing_id;

        -- Best-effort winner-offer identification by the Agreement's tenant phone.
        select o.id into v_winner_offer
          from public.offers o
          join public.profiles p on p.id = o.tenant_id
         where o.listing_id = v_agreement.listing_id and o.status = 'accepted'
           and v_agreement.tenant_phone is not null and p.phone_number = v_agreement.tenant_phone
         order by o.updated_at desc limit 1;

        update public.offers
           set backup_queued_at = p_occurred_at
         where listing_id = v_agreement.listing_id and backup_queued_at is null
           and status in ('accepted','awaiting_owner','awaiting_tenant')
           and (v_winner_offer is null or id <> v_winner_offer);
      end if;
    end if;
  end if;

  return jsonb_build_object('id', p_agreement_id, 'status', v_next);
end $$;


--
-- Name: _require_broker(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._require_broker() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
    join public.local_broker_profiles lb on lb.id = p.id
   where p.id = auth.uid() and p.role = 'local_broker';
  if v is null then raise exception 'not_broker' using errcode = 'P0001'; end if;
  return v;
end $$;


--
-- Name: _require_call_center_agent(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._require_call_center_agent() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
   where p.id = auth.uid()
     and p.role in ('call_center_agent', 'super_admin')
     and p.assignment_status::text <> 'revoked';
  if v is null then raise exception 'not_call_center' using errcode = 'P0001'; end if;
  return v;
end $$;


--
-- Name: _require_scheduler(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._require_scheduler() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
   where p.id = auth.uid()
     and (
       (p.role = 'local_broker'   and exists (select 1 from public.local_broker_profiles   lb where lb.id = p.id)) or
       (p.role = 'subcity_admin'  and exists (select 1 from public.subcity_admin_profiles sa where sa.id = p.id))
     );
  if v is null then raise exception 'not_broker' using errcode = 'P0001'; end if;
  return v;
end $$;


--
-- Name: _slot_bounds(date, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._slot_bounds(p_date date, p_idx integer, OUT start_at timestamp with time zone, OUT end_at timestamp with time zone) RETURNS record
    LANGUAGE plpgsql IMMUTABLE
    AS $$
begin
  case p_idx
    when 1 then start_at := (p_date || ' 06:00')::timestamptz; end_at := (p_date || ' 09:00')::timestamptz;
    when 2 then start_at := (p_date || ' 09:00')::timestamptz; end_at := (p_date || ' 12:00')::timestamptz;
    when 3 then start_at := (p_date || ' 14:00')::timestamptz; end_at := (p_date || ' 17:00')::timestamptz;
    when 4 then start_at := (p_date || ' 17:00')::timestamptz; end_at := (p_date || ' 20:00')::timestamptz;
    else raise exception 'invalid_input' using errcode = 'P0001';
  end case;
end $$;


--
-- Name: _slot_index(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._slot_index(p_ts timestamp with time zone) RETURNS integer
    LANGUAGE sql IMMUTABLE
    AS $$
  select case extract(hour from p_ts)::int
           when 6 then 1 when 9 then 2 when 14 then 3 when 17 then 4 else 0 end;
$$;


--
-- Name: adopt_guest_activity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.adopt_guest_activity() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid       uuid := auth.uid();
  v_phone_key text;
  v_email     text;
  v_leads     integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select right(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), 9),
         lower(nullif(u.email, ''))
    into v_phone_key, v_email
    from auth.users u
   where u.id = v_uid;

  update public.leads
     set authenticated_prospect_id = v_uid
   where authenticated_prospect_id is null
     and (
       (coalesce(v_phone_key, '') <> ''
         and right(regexp_replace(coalesce(prospect_contact, ''), '\D', '', 'g'), 9) = v_phone_key)
       or (v_email is not null and lower(prospect_email) = v_email)
     );
  get diagnostics v_leads = row_count;

  return jsonb_build_object('linked_leads', v_leads);
end;
$$;


--
-- Name: apply_for_broker(text, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.apply_for_broker(p_phone text, p_sub_city_id uuid, p_note text DEFAULT NULL::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_role public."UserRole";
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role = 'local_broker' then
    raise exception 'already_broker';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if exists (
    select 1 from public.broker_applications
    where applicant_id = auth.uid() and status = 'pending'
  ) then
    raise exception 'application_pending';
  end if;

  insert into public.broker_applications (applicant_id, phone, sub_city_id, note)
    values (auth.uid(), p_phone, p_sub_city_id, nullif(trim(coalesce(p_note, '')), ''));

  return 'pending';
end;
$$;


--
-- Name: approve_boost(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approve_boost(p_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_role    public."UserRole";
  v_listing uuid;
  v_status  public."PaymentStatus";
  v_days    int;
  v_subcity uuid;
  v_cap     int;
  v_active  int;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('super_admin', 'city_admin', 'subcity_admin') then
    raise exception 'forbidden';
  end if;

  select listing_id, status, duration_days into v_listing, v_status, v_days
  from public.listing_boost_records where id = p_id;
  if v_listing is null then
    raise exception 'not_found';
  end if;
  if v_status <> 'pending' then
    raise exception 'invalid_status';
  end if;

  select sub_city_id into v_subcity from public.listings where id = v_listing;
  select boost_cap_per_subcity into v_cap from public.system_configuration where id = 'GLOBAL_SETTINGS';
  v_cap := coalesce(v_cap, 10);
  if v_cap <= 0 then
    raise exception 'boosting_disabled';
  end if;

  select count(*) into v_active
  from public.listings
  where sub_city_id = v_subcity and is_boosted = true and deleted_at is null;
  if v_active >= v_cap then
    raise exception 'subcity_boost_cap_reached';
  end if;

  update public.listing_boost_records
    set status = 'confirmed', approved_by_id = auth.uid(), approved_at = now(),
        expires_at = now() + make_interval(days => coalesce(v_days, 7))
    where id = p_id;

  update public.listings
    set is_boosted = true, boosted_at = now(), updated_at = now()
    where id = v_listing;

  return 'confirmed';
end;
$$;


--
-- Name: become_owner(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.become_owner() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid      uuid;
  v_role     public."UserRole";
  v_is_owner boolean;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  select role, is_owner into v_role, v_is_owner from public.profiles where id = v_uid;

  if v_role is null then
    begin
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      )
      select
        v_uid,
        coalesce(
          nullif(u.raw_user_meta_data ->> 'full_name', ''),
          nullif(u.raw_user_meta_data ->> 'name', ''),
          nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
          'Gezalink User'
        ),
        coalesce(
          nullif(u.phone, ''),
          nullif(u.raw_user_meta_data ->> 'phone', ''),
          'pending:' || v_uid::text
        ),
        'tenant', true, 'unverified', now(), now()
      from (select * from auth.users where id = v_uid) u
      on conflict (id) do nothing;
    exception when unique_violation then
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'tenant', true, 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end;

    if not exists (select 1 from public.profiles where id = v_uid) then
      insert into public.profiles (
        id, full_name, phone_number, role, is_owner, identity_verification_status, created_at, updated_at
      ) values (
        v_uid, 'Gezalink User', 'pending:' || v_uid::text, 'tenant', true, 'unverified', now(), now()
      )
      on conflict (id) do nothing;
    end if;

    return 'tenant';
  end if;

  if v_is_owner then
    return v_role::text;
  end if;

  update public.profiles set is_owner = true, updated_at = now() where id = v_uid;
  return v_role::text;
end;
$$;


--
-- Name: block_broker_slot(date, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.block_broker_slot(p_date date, p_slot_index integer, p_type text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_scheduler();
  s timestamptz; e timestamptz; v_id uuid;
begin
  if p_type not in ('personal_time','company_activity') then raise exception 'invalid_input' using errcode='P0001'; end if;
  select start_at, end_at into s, e from public._slot_bounds(p_date, p_slot_index);

  if exists (
    select 1 from public.calendar_slots
     where owner_id = b and start_at = s and slot_type = 'showing_scheduled'
  ) then raise exception 'slot_taken' using errcode='P0002'; end if;

  delete from public.calendar_slots
   where owner_id = b and start_at = s and slot_type in ('personal_time','company_activity');

  insert into public.calendar_slots (owner_id, slot_type, start_at, end_at, updated_at)
  values (b, p_type::public."CalendarSlotType", s, e, now())
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;


--
-- Name: broker_delete_listing_video(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.broker_delete_listing_video(p_media_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_broker();
begin
  delete from public.listing_media
  where id = p_media_id and media_type = 'video' and listing_id in (
    select id from public.listings where local_broker_id = b
  );
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;


--
-- Name: broker_request_video_upload(uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.broker_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_ext text;
  v_key text;
  v_id uuid;
begin
  if not exists (
    select 1 from public.listings where id = p_listing_id and local_broker_id = b and deleted_at is null
  ) then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  if p_content_type not in ('video/mp4', 'video/webm') then
    raise exception 'unsupported_format' using errcode = 'P0001';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 50 * 1024 * 1024 then
    raise exception 'file_too_large' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.listing_media
    where listing_id = p_listing_id and media_type = 'video' and status <> 'failed'
  ) then
    raise exception 'video_already_exists' using errcode = 'P0001';
  end if;

  v_ext := case when p_content_type = 'video/webm' then 'webm' else 'mp4' end;
  v_key := 'videos/' || p_listing_id || '/' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 8) || '.' || v_ext;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url, upload_source,
    is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes
  ) values (
    p_listing_id, v_key, 'applied', v_key, 'owner_upload',
    false, -1, b, 'video', 'r2', 'pending', p_size_bytes
  ) returning id into v_id;

  return jsonb_build_object('media_id', v_id, 'object_key', v_key, 'content_type', p_content_type);
end $$;


--
-- Name: cancel_showing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_showing(p_showing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid(); v_rows integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.showing_requests
     set status = 'cancelled', last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id and client_id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;


--
-- Name: clear_broker_deal(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_broker_deal(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_broker();
begin
  update public.listings
    set deal_price = null, deal_expires_at = null, deal_started_at = null, updated_at = now()
    where id = p_id and local_broker_id = b and deleted_at is null;
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
end $$;


--
-- Name: close_broker_deal(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_broker_deal(p_lead_id uuid, p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_lead record;
  v_listing record;
  v_city_id uuid;
  v_source public."ListingSource";
  v_contract public."ContractType";
  -- B1: extracted in the body behind a format check, not cast in DECLARE.
  v_price_txt text;
  v_price numeric;
  v_buyer_name text := nullif(btrim(p_payload->>'buyer_name'), '');
  v_buyer_phone text := nullif(btrim(p_payload->>'buyer_phone'), '');
  v_seller_name text := nullif(btrim(p_payload->>'seller_name'), '');
  v_seller_phone text := nullif(btrim(p_payload->>'seller_phone'), '');
  v_pay_channel text := nullif(p_payload->>'payment_channel', '');
  -- B2: restored.
  v_pay_acct_txt text := nullif(btrim(p_payload->>'payment_account_id'), '');
  v_pay_account_id uuid;
  v_expected_kind text;
  v_account record;
  v_pay_ref text := nullif(btrim(p_payload->>'payment_reference'), '');
  v_remarks text := nullif(btrim(p_payload->>'remarks'), '');
  v_code_serial text := nullif(btrim(p_payload->>'agreement_code'), '');
  v_rule record;
  v_total numeric;
  v_new_status public."ListingStatus";
  v_doc_type public."LegalDocumentType";
  v_doc text;
  v_txn uuid;
  v_fin record;
  v_code record;
  v_agreement record;
  v_offer_count int;
  v_offer_id uuid;
  v_offer_amt numeric(15,2);
  v_no_offer_reason text;
  v_confirm_recipient uuid;
begin
  if v_tier <> 'premium' then raise exception 'not_premium' using errcode='P0001'; end if;

  -- B1: accept a decimal string (or a JSON number — ->> renders both as text) with at
  -- most 2 fraction digits, matching the Decimal(15,2) column. Anything else is
  -- invalid_input, never a raw cast error and never a silent round.
  v_price_txt := nullif(btrim(p_payload->>'closing_price'), '');
  if v_price_txt is null or v_price_txt !~ '^[0-9]+(\.[0-9]{1,2})?$' then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  v_price := v_price_txt::numeric;
  if v_price <= 0 then raise exception 'invalid_input' using errcode='P0001'; end if;

  if v_buyer_name is null or v_buyer_phone is null or v_seller_name is null or v_seller_phone is null
     or v_pay_channel is null or v_pay_ref is null or (p_payload->>'contract_type') is null
     or v_code_serial is null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  v_contract := (p_payload->>'contract_type')::public."ContractType";

  -- B2/B1: same treatment for the account id — a malformed uuid is invalid_input.
  if v_pay_acct_txt is not null then
    if v_pay_acct_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'invalid_input' using errcode='P0001';
    end if;
    v_pay_account_id := v_pay_acct_txt::uuid;
  end if;

  select * into v_lead from public.leads where id = p_lead_id;
  if v_lead is null then raise exception 'not_found' using errcode='P0002'; end if;

  select l.id, l.sub_city_id, l.listing_source, l.purpose, l.title, sc.city_id as city_id
    into v_listing
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
   where l.id = v_lead.listing_id and l.local_broker_id = b;
  if v_listing is null then raise exception 'forbidden' using errcode='P0003'; end if;

  if exists (select 1 from public.listing_transactions where listing_id = v_listing.id) then
    raise exception 'duplicate_application' using errcode='P0004';
  end if;

  -- Agreement Code validation + consumption (§9, Phase 2) — unchanged.
  select * into v_code from public.agreement_codes where serial_number = v_code_serial;
  if v_code is null then raise exception 'unknown_code' using errcode='P0006'; end if;
  if v_code.status = 'voided' then raise exception 'code_voided' using errcode='P0007'; end if;
  if v_code.status = 'consumed_on_deal' then raise exception 'code_already_consumed' using errcode='P0008'; end if;
  if v_code.allocated_to_id is distinct from b then raise exception 'wrong_owner' using errcode='P0009'; end if;

  select * into v_agreement from public.agreements
   where listing_id = v_listing.id and filled_by_id = b and status = 'photo_uploaded' and transaction_id is null
   order by created_at desc limit 1;
  if v_agreement is null then raise exception 'no_agreement_for_actor' using errcode='P0010'; end if;

  v_city_id := v_listing.city_id;
  v_source := v_listing.listing_source;

  -- B2 (restored from 2026-07-19-company-payment-accounts.sql:104-113): the selected
  -- company payment account must be active, belong to THIS listing's city, and its kind
  -- must match the chosen channel. Skipped for cash and for the legacy telebirr/chapa
  -- values, which pre-date the account picker.
  if v_pay_account_id is not null then
    v_expected_kind := case v_pay_channel when 'bank_transfer' then 'bank' when 'wallet' then 'wallet' else null end;
    select * into v_account from public.company_payment_accounts
     where id = v_pay_account_id and is_active = true and city_id = v_city_id;
    if v_account is null then raise exception 'invalid_input' using errcode='P0001'; end if;
    if v_expected_kind is not null and v_account.kind::text <> v_expected_kind then
      raise exception 'invalid_input' using errcode='P0001';
    end if;
  end if;

  select * into v_rule from public.commission_rules
   where contract_type = v_contract and listing_source = v_source
     and city_id = v_city_id
     and effective_from <= now() and (effective_to is null or effective_to > now())
   order by effective_from desc limit 1;
  if v_rule is null then
    select * into v_rule from public.commission_rules
     where contract_type = v_contract and listing_source = v_source
       and city_id is null
       and effective_from <= now() and (effective_to is null or effective_to > now())
     order by effective_from desc limit 1;
  end if;
  if v_rule is null then raise exception 'no_commission_rule' using errcode='P0005'; end if;

  -- Frozen commission BASIS only. Deliberately no ledger, no payout, no rating bump
  -- (2026-08-15 defer-commission) — the portal's verifyDeal materializes all three.
  v_total := round(v_price * v_rule.total_commission_pct, 2);

  -- §1/§8 offer resolution (§6 backup-excluded) — unchanged.
  select count(*) into v_offer_count
    from public.offers where listing_id = v_listing.id and status = 'accepted' and backup_queued_at is null;
  if v_offer_count = 1 then
    select id, current_amount into v_offer_id, v_offer_amt
      from public.offers where listing_id = v_listing.id and status = 'accepted' and backup_queued_at is null;
    v_no_offer_reason := null;
  elsif v_offer_count = 0 then
    v_offer_id := null; v_offer_amt := null; v_no_offer_reason := 'no_accepted_offer';
  else
    v_offer_id := null; v_offer_amt := null; v_no_offer_reason := 'ambiguous_accepted_offers';
  end if;

  v_new_status := (case when v_listing.purpose = 'rent' then 'rented' else 'sold' end)::public."ListingStatus";

  insert into public.listing_transactions (
    listing_id, closing_price, closed_at, executed_by_id, listing_source,
    contract_type, buyer_name, buyer_phone, seller_name, seller_phone,
    payment_channel, payment_account_id, payment_reference,   -- B2: payment_account_id restored
    remarks, total_commission, commission_rule_id, verification_status, lead_id,
    offer_id, accepted_offer_amount,
    tenant_confirmation_status   -- §10: premium close ⇒ mandatory tenant confirmation
  ) values (
    v_listing.id, v_price, now(), b, v_source,
    v_contract, v_buyer_name, v_buyer_phone, v_seller_name, v_seller_phone,
    v_pay_channel::public."PaymentChannel", v_pay_account_id, v_pay_ref,
    v_remarks, v_total, v_rule.id, 'pending_financial_verification', p_lead_id,
    v_offer_id, v_offer_amt,
    'pending'
  ) returning id into v_txn;

  update public.agreement_codes set status = 'consumed_on_deal', agreement_id = v_agreement.id, consumed_at = now()
    where id = v_code.id;
  update public.agreements set transaction_id = v_txn, updated_at = now()
    where id = v_agreement.id;
  insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    values (v_agreement.id, b, 'local_broker'::public."UserRole", 'code_consumed', now());

  v_doc_type := (case when v_contract = 'sale' then 'title_deed' else 'lease_agreement' end)::public."LegalDocumentType";
  if jsonb_typeof(p_payload->'documents') = 'array' then
    for v_doc in select jsonb_array_elements_text(p_payload->'documents') loop
      insert into public.legal_documents (doc_type, listing_id, storage_url, uploaded_by_id)
        values (v_doc_type, v_listing.id, v_doc, b);
    end loop;
  end if;

  update public.listings set status = v_new_status, is_public = true, updated_at = now()
    where id = v_listing.id;
  update public.leads set status = 'converted' where id = p_lead_id;

  -- §10 tenant-confirmation prompt — to the lead's authenticated prospect, else
  -- the linked offer's tenant. If neither resolves the status still holds and a
  -- City Admin variance approval is required at verify.
  v_confirm_recipient := coalesce(
    v_lead.authenticated_prospect_id,
    (select tenant_id from public.offers where id = v_offer_id)
  );
  if v_confirm_recipient is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (v_confirm_recipient, 'tenant_confirm_amount',
        jsonb_build_object('transaction_id', v_txn, 'listing_id', v_listing.id, 'amount', v_price),
        'Confirm your agreed amount',
        'Please confirm the agreed monthly rent for "' || v_listing.title || '" is ' || v_price::text || ' ETB.',
        '/offers/' || coalesce(v_offer_id::text, ''));
  end if;

  for v_fin in
    select id from public.city_finance_profiles
     where assigned_city_id = v_city_id and assignment_status = 'active'
  loop
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (v_fin.id, 'deal_pending_verification',
        jsonb_build_object('transaction_id', v_txn),
        'Deal awaiting financial verification',
        'A deal closed for ETB ' || v_price::text || ' is pending your verification.',
        '/dashboard/pending-deals');
  end loop;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
    values ('listing_closeout_committed', 'listing_transaction', v_txn, b,
      jsonb_build_object('listing_id', v_listing.id, 'lead_id', p_lead_id, 'closing_price', v_price,
        'listing_source', v_source, 'new_status', v_new_status,
        'commission_rule_id', v_rule.id, 'total_commission', v_total,
        'agreement_id', v_agreement.id, 'agreement_code', v_code_serial,
        'offer_id', v_offer_id, 'accepted_offer_amount', v_offer_amt,
        'payment_account_id', v_pay_account_id,
        'closed_without_offer', (v_offer_id is null), 'closed_without_offer_reason', v_no_offer_reason),
      'Deal closed by Premium Broker (mobile). Price: ETB ' || v_price::text);

  return jsonb_build_object('transaction_id', v_txn);
end $_$;


--
-- Name: complete_broker_showing(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_scheduler();
  v_sr record;
  v_final text;
begin
  if p_outcome not in ('interested','not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend') then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  select * into v_sr from public.showing_requests
   where id = p_showing_id and (assigned_rep_id = b or assigned_broker_id = b);
  if v_sr is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  if v_sr.status <> 'in_progress' then raise exception 'not_started' using errcode='P0001'; end if;

  if p_outcome = 'tenant_did_not_attend' and v_sr.code_verified_at is not null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_outcome <> 'tenant_did_not_attend' and v_sr.code_verified_at is null then
    raise exception 'code_required' using errcode='P0003';
  end if;
  if p_outcome = 'tenant_did_not_attend' and coalesce(btrim(p_note), '') = '' then
    raise exception 'reason_required' using errcode='P0003';
  end if;

  v_final := case when p_outcome = 'owner_cancelled' then 'cancelled' else 'completed' end;

  update public.showing_requests
     set status = v_final::public."ShowingStatus",
         outcome = p_outcome::public."ShowingOutcome",
         tenant_note = coalesce(p_note, tenant_note),
         updated_at = now()
   where id = p_showing_id;

  if v_sr.lead_id is not null then
    update public.leads set status = case p_outcome
        when 'interested' then 'negotiating'
        when 'not_interested' then 'archived'
        else status end
      where id = v_sr.lead_id;
  end if;

  if p_outcome = 'owner_cancelled' then
    delete from public.calendar_slots where showing_request_id = p_showing_id;
    update public.listings set last_verified_at = null where id = v_sr.listing_id;
  end if;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    values ('showing_completed', 'showing_request', p_showing_id, b,
      jsonb_build_object('status', v_sr.status),
      jsonb_build_object('status', v_final, 'outcome', p_outcome),
      p_note);

  if p_outcome in ('not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend')
     and v_sr.city_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    select cca.profile_id, 'showing_outcome', jsonb_build_object('showing_id', p_showing_id),
      'Showing outcome recorded',
      'A showing was marked "' || replace(p_outcome, '_', ' ') || '". Re-engagement may be needed.',
      '/dashboard/call-center'
    from public.call_center_assignments cca
    where cca.city_id = v_sr.city_id;
  end if;

  return jsonb_build_object('ok', true, 'outcome', p_outcome);
end $$;


--
-- Name: confirm_closing_amount(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid    uuid := auth.uid();
  v_txn    record;
  v_ok     boolean;
  v_status public."TenantConfirmationStatus";
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select id, tenant_confirmation_status, offer_id, lead_id
    into v_txn
    from public.listing_transactions
   where id = p_transaction_id
   for update;
  if v_txn.id is null then raise exception 'not_found'; end if;
  if v_txn.tenant_confirmation_status <> 'pending' then raise exception 'not_pending'; end if;

  -- Authorize: the caller is the linked offer's tenant, or the lead's prospect.
  select
    exists (select 1 from public.offers o where o.id = v_txn.offer_id and o.tenant_id = v_uid)
    or exists (select 1 from public.leads l where l.id = v_txn.lead_id and l.authenticated_prospect_id = v_uid)
    into v_ok;
  if not v_ok then raise exception 'forbidden'; end if;

  v_status := (case when p_agrees then 'confirmed' else 'mismatch' end)::public."TenantConfirmationStatus";
  update public.listing_transactions
     set tenant_confirmation_status = v_status, tenant_confirmed_at = now()
   where id = p_transaction_id;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, note)
    values ('tenant_confirmation_recorded', 'listing_transaction', p_transaction_id, v_uid,
      case when p_agrees then 'Tenant confirmed the closing amount'
                         else 'Tenant reported a MISMATCH on the closing amount' end);

  return jsonb_build_object('status', v_status::text);
end $$;


--
-- Name: confirm_showing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_showing(p_showing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid(); v_rows integer;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.showing_requests
     set client_confirmed = true, last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id and client_id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;


--
-- Name: create_contact_attempt(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_contact_attempt(p_listing_id uuid, p_contact text DEFAULT NULL::text, p_device_id text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_price     numeric;
  v_threshold numeric;
  v_ttl       integer;
  v_phone     text;
  v_whatsapp  text;
  v_telegram  text;
  v_recent    integer;
  v_id        uuid;
begin
  -- Runtime config (fall back to sane defaults if the singleton is missing).
  select coalesce(anti_leakage_threshold_etb, 40000),
         coalesce(contact_attempt_ttl_hours, 2),
         call_center_phone,
         company_whatsapp,
         company_telegram
    into v_threshold, v_ttl, v_phone, v_whatsapp, v_telegram
    from public.system_configuration
   where id = 'GLOBAL_SETTINGS';
  v_threshold := coalesce(v_threshold, 40000);
  v_ttl       := coalesce(v_ttl, 2);

  -- Listing must be publicly visible.
  select l.price into v_price
    from public.listings l
   where l.id = p_listing_id
     and l.is_public = true and l.status = 'active' and l.deleted_at is null;
  if v_price is null then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  -- Only high-value listings route through the managed call center.
  if v_price < v_threshold then
    raise exception 'not_high_value' using errcode = 'P0001';
  end if;

  -- Light anti-spam: max 10 attempts per device per hour.
  if p_device_id is not null then
    select count(*) into v_recent
      from public.contact_attempts
     where device_id = p_device_id
       and created_at > now() - interval '1 hour';
    if v_recent >= 10 then
      raise exception 'rate_limited' using errcode = 'P0003';
    end if;
  end if;

  insert into public.contact_attempts (
    listing_id, prospect_contact, device_id, authenticated_prospect_id,
    status, expires_at, created_at
  ) values (
    p_listing_id, nullif(p_contact, ''), nullif(p_device_id, ''), auth.uid(),
    'pending', now() + make_interval(hours => v_ttl), now()
  )
  returning id into v_id;

  return jsonb_build_object(
    'contact_attempt_id', v_id,
    'call_center_phone', nullif(v_phone, ''),
    'company_whatsapp', nullif(v_whatsapp, ''),
    'company_telegram', nullif(v_telegram, '')
  );
end;
$$;


--
-- Name: create_find_me_request(text, text, text, text[], uuid, numeric, numeric, integer, integer, integer, integer, date, date, integer, text, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_find_me_request(p_contact text, p_name text DEFAULT NULL::text, p_purpose text DEFAULT NULL::text, p_property_types text[] DEFAULT NULL::text[], p_sub_city_id uuid DEFAULT NULL::uuid, p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms_min integer DEFAULT NULL::integer, p_bathrooms_min integer DEFAULT NULL::integer, p_area_min integer DEFAULT NULL::integer, p_area_max integer DEFAULT NULL::integer, p_move_in_from date DEFAULT NULL::date, p_move_in_to date DEFAULT NULL::date, p_occupant_count integer DEFAULT NULL::integer, p_notes text DEFAULT NULL::text, p_saved_search_id uuid DEFAULT NULL::uuid, p_device_id text DEFAULT NULL::text, p_sub_city_name text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_contact     text;
  v_digits      text;
  v_phone       text;
  v_identity    uuid;
  v_city        uuid;
  v_sub_city    uuid;
  v_saved       uuid;
  v_types       public."PropertyType"[];
  v_purpose     public."ListingPurpose";
  v_recent      integer;
  v_existing    uuid;
  v_id          uuid;
  v_budget_min  numeric;
  v_budget_max  numeric;
begin
  v_contact := nullif(btrim(coalesce(p_contact, '')), '');
  if v_contact is null then
    raise exception 'contact_required' using errcode = 'P0001';
  end if;

  -- Normalize an Ethiopian phone to the SAME +251XXXXXXXXX spelling
  -- profiles.phone_number and customer_contact_points.value use. Anything that is
  -- not phone-shaped (a Telegram handle) is stored verbatim and simply does not
  -- participate in the identity lookup below — the agent links it on the call.
  v_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
  v_phone := case
    when v_digits ~ '^251[79][0-9]{8}$'  then '+' || v_digits
    when v_digits ~ '^0[79][0-9]{8}$'    then '+251' || substring(v_digits from 2)
    when v_digits ~ '^[79][0-9]{8}$'     then '+251' || v_digits
    else null
  end;

  -- Per-device velocity guard. Lower than create_contact_attempt's 10/hour: a
  -- brief is a considered request, not a tap, so a burst is far more likely abuse.
  if p_device_id is not null then
    select count(*) into v_recent
      from public.property_requests
     where device_id = p_device_id
       and created_at > now() - interval '1 hour';
    if v_recent >= 3 then
      raise exception 'rate_limited' using errcode = 'P0003';
    end if;
  end if;

  -- Validate the sub-city and denormalize its city (the queue's only scope key).
  -- An unrecognised sub-city is DROPPED, not fatal: losing one filter degrades the
  -- brief, rejecting it loses the customer.
  if p_sub_city_id is not null then
    select sc.id, sc.city_id into v_sub_city, v_city
      from public.sub_cities sc where sc.id = p_sub_city_id;
  elsif nullif(btrim(coalesce(p_sub_city_name, '')), '') is not null then
    select sc.id, sc.city_id into v_sub_city, v_city
      from public.sub_cities sc
     where lower(sc.name) = lower(btrim(p_sub_city_name))
     order by sc.is_active desc
     limit 1;
  end if;

  -- Saved-search provenance, only when it really belongs to the caller.
  if p_saved_search_id is not null and auth.uid() is not null then
    select ss.id into v_saved
      from public.saved_searches ss
     where ss.id = p_saved_search_id and ss.profile_id = auth.uid();
  end if;

  -- Identity: LOOKUP ONLY, strongest signal first (profile, then phone).
  if auth.uid() is not null then
    select ci.id into v_identity
      from public.customer_identities ci where ci.profile_id = auth.uid();
  end if;
  if v_identity is null and v_phone is not null then
    select cp.customer_identity_id into v_identity
      from public.customer_contact_points cp
     where cp.value = v_phone and cp.channel <> 'telegram'
     limit 1;
  end if;

  -- Coerce the caller's strings into the enums, dropping anything unrecognised
  -- rather than failing the whole brief (same tolerance the portal mapper has:
  -- losing one filter degrades the brief, rejecting it loses the customer).
  if p_purpose in ('sale', 'rent') then
    v_purpose := p_purpose::public."ListingPurpose";
  end if;
  select coalesce(array_agg(t::public."PropertyType"), '{}')
    into v_types
    from unnest(coalesce(p_property_types, '{}')) as t
   where t in ('house', 'apartment', 'condo', 'commercial', 'land');

  -- Swap an inverted band rather than storing a brief that can never match.
  v_budget_min := p_budget_min;
  v_budget_max := p_budget_max;
  if v_budget_min is not null and v_budget_max is not null and v_budget_min > v_budget_max then
    select v_budget_max, v_budget_min into v_budget_min, v_budget_max;
  end if;

  -- Merge, not fork: a customer refining their brief is ONE brief, and two open
  -- briefs for one person would be worked twice by two agents. Only possible when
  -- we know who they are; an unidentifiable guest legitimately gets a new row.
  if v_identity is not null then
    select pr.id into v_existing
      from public.property_requests pr
     where pr.customer_identity_id = v_identity and pr.status = 'pending'
     order by pr.created_at desc
     limit 1;
  end if;

  if v_existing is not null then
    update public.property_requests set
      prospect_name = nullif(btrim(coalesce(p_name, '')), ''),
      prospect_contact = coalesce(v_phone, v_contact),
      device_id = nullif(p_device_id, ''),
      authenticated_prospect_id = auth.uid(),
      saved_search_id = v_saved,
      purpose = v_purpose,
      property_types = v_types,
      sub_city_id = v_sub_city,
      city_id = v_city,
      budget_min = v_budget_min,
      budget_max = v_budget_max,
      bedrooms_min = p_bedrooms_min,
      bathrooms_min = p_bathrooms_min,
      area_min = p_area_min,
      area_max = p_area_max,
      move_in_from = p_move_in_from,
      move_in_to = p_move_in_to,
      occupant_count = p_occupant_count,
      notes = nullif(btrim(coalesce(p_notes, '')), '')
    where id = v_existing;
    return jsonb_build_object('property_request_id', v_existing, 'merged', true);
  end if;

  insert into public.property_requests (
    prospect_name, prospect_contact, device_id, authenticated_prospect_id,
    customer_identity_id, saved_search_id,
    purpose, property_types, sub_city_id, city_id,
    budget_min, budget_max, bedrooms_min, bathrooms_min, area_min, area_max,
    move_in_from, move_in_to, occupant_count, notes
  ) values (
    nullif(btrim(coalesce(p_name, '')), ''), coalesce(v_phone, v_contact),
    nullif(p_device_id, ''), auth.uid(),
    v_identity, v_saved,
    v_purpose, v_types, v_sub_city, v_city,
    v_budget_min, v_budget_max, p_bedrooms_min, p_bathrooms_min, p_area_min, p_area_max,
    p_move_in_from, p_move_in_to, p_occupant_count,
    nullif(btrim(coalesce(p_notes, '')), '')
  )
  returning id into v_id;

  return jsonb_build_object('property_request_id', v_id, 'merged', false);
end;
$_$;


--
-- Name: delete_broker_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_broker_listing(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_active int;
begin
  select count(*) into v_active
    from public.listing_transactions t
   where t.listing_id = p_id
     and t.verification_status in ('pending_financial_verification', 'verified');
  if v_active > 0 then
    raise exception 'listing_has_active_deal' using errcode = 'P0003';
  end if;

  update public.listings
     set deleted_at = now(), is_public = false, updated_at = now()
   where id = p_id and local_broker_id = b and deleted_at is null
     and status <> 'closed';
  if not found then raise exception 'listing_not_found' using errcode = 'P0002'; end if;

  return jsonb_build_object('id', p_id, 'deleted', true);
end $$;


--
-- Name: delete_notification(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_notification(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  delete from public.in_app_notifications where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: expire_contact_attempts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expire_contact_attempts() RETURNS integer
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with upd as (
    update public.contact_attempts
       set status = 'expired'
     where status = 'pending'
       and expires_at < now()
    returning 1
  )
  select count(*)::int from upd;
$$;


--
-- Name: fn_lock_invoice_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_lock_invoice_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.invoice_number IS DISTINCT FROM NEW.invoice_number THEN
    RAISE EXCEPTION 'invoice_number is immutable';
  END IF;
  IF OLD.transaction_id IS DISTINCT FROM NEW.transaction_id THEN
    RAISE EXCEPTION 'invoice transaction_id is immutable';
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: fn_lock_transaction_financials(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_lock_transaction_financials() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.closing_price IS DISTINCT FROM NEW.closing_price THEN
    RAISE EXCEPTION 'closing_price is immutable once a deal is closed';
  END IF;
  IF OLD.commission_rule_id IS NOT NULL AND OLD.commission_rule_id IS DISTINCT FROM NEW.commission_rule_id THEN
    RAISE EXCEPTION 'commission_rule_id is frozen once set';
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: fn_set_geo_from_listing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_set_geo_from_listing() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  SELECT l.sub_city_id, sc.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
  WHERE l.id = NEW.listing_id;
  RETURN NEW;
END; $$;


--
-- Name: fn_set_geo_from_transaction(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fn_set_geo_from_transaction() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  SELECT t.sub_city_id, t.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listing_transactions t WHERE t.id = NEW.transaction_id;
  RETURN NEW;
END; $$;


--
-- Name: get_boost_options(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_boost_options() RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select json_build_object(
    'packages', (
      select coalesce(
        json_agg(
          json_build_object(
            'id', id, 'label', label,
            'duration_days', duration_days, 'price_etb', price_etb::text
          ) order by sort_order
        ), '[]'::json)
      from public.boost_packages where is_active
    ),
    'banks', (
      select coalesce(
        json_agg(
          json_build_object(
            'id', id, 'bank_name', bank_name,
            'account_name', account_name, 'account_number', account_number
          ) order by sort_order
        ), '[]'::json)
      from public.boost_bank_accounts where is_active
    )
  );
$$;


--
-- Name: get_broker_context(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_context() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v uuid := auth.uid();
  v_prof record;
  v_lb record;
  v_app record;
  v_email text;
begin
  if v is null then return null; end if;
  select * into v_prof from public.profiles where id = v;
  if v_prof is null then return jsonb_build_object('application_status', 'none'); end if;

  select lb.*, sc.name as subcity_name into v_lb
    from public.local_broker_profiles lb
    left join public.sub_cities sc on sc.id = lb.primary_sub_city_id
   where lb.id = v;

  select * into v_app
    from public.broker_applications
   where applicant_id = v or phone = v_prof.phone_number
   order by created_at desc limit 1;

  select email into v_email from auth.users where id = v;

  return jsonb_build_object(
    'profile_id', v_prof.id,
    'full_name', v_prof.full_name,
    'phone', v_prof.phone_number,
    'email', v_email,
    'avatar_url', coalesce(v_prof.avatar_url, v_app.profile_photo_url),
    'role', v_prof.role,
    'tier', v_lb.tier,
    'subcity_id', v_lb.primary_sub_city_id,
    'subcity_name', v_lb.subcity_name,
    'is_active', coalesce(v_lb.is_active, false),
    'is_blocked', coalesce(v_lb.compliance_flag, false),
    'member_since', v_prof.created_at,
    'identity_status', v_prof.identity_verification_status,
    'license_status', null,
    'application_status', coalesce(
      v_app.status,
      case when v_lb.id is not null then 'approved' else 'none' end
    ),
    'application_reason', v_app.rejection_reason,
    'application_reference', case
      when v_app.id is not null
      then 'KL-' || to_char(v_app.created_at, 'YYYY') || '-' ||
           lpad((abs(hashtext(v_app.id::text)) % 100000)::text, 5, '0')
      else null end
  );
end $$;


--
-- Name: get_broker_dashboard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_dashboard() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: get_broker_deal(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_deal(p_payout_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: get_broker_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_listing(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
    'purpose', l.purpose, 'property_type', l.property_type,
    'status', case when l.status='draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
    'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
    'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
    'floor_count', pm.floor_count,
    'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
    'amenities', (
      select coalesce(jsonb_agg(val), '[]'::jsonb)
      from (
        select 'Parking' as val where pm.has_parking
        union all select 'Generator' where pm.has_generator
        union all select 'Water Tank' where pm.has_water_tank
        union all select 'Elevator' where pm.has_elevator
        union all select 'Security Guard' where pm.has_security_guard
        union all select 'Balcony / Terrace' where pm.has_balcony_terrace
        union all select 'Furnished' where pm.is_furnished
      ) a
    ),
    'cover_url', (select storage_url from public.listing_media m where m.listing_id=l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
    'images', coalesce((select jsonb_agg(storage_url order by sort_order) from public.listing_media m where m.listing_id=l.id and m.media_type = 'image'), '[]'::jsonb),
    'video', (
      select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
      from public.listing_media m
      where m.listing_id = l.id and m.media_type = 'video' and m.status <> 'failed'
      limit 1
    ),
    'active_leads', (select count(*) from public.leads ld where ld.listing_id=l.id and ld.status not in ('archived','converted')),
    'rejection_reason', l.rejection_reason, 'suspended', (l.status='closed'),
    'is_negotiable', l.is_negotiable, 'is_high_value', l.is_high_value,
    'deal_price', l.deal_price, 'deal_expires_at', l.deal_expires_at
  ) into v
  from public.listings l
  left join public.sub_cities sc on sc.id = l.sub_city_id
  left join public.property_metadata pm on pm.id = l.id
  where l.id = p_id and l.local_broker_id = b and l.deleted_at is null;
  if v is null then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return v;
end $$;


--
-- Name: get_broker_notifications(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_notifications() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'title', n.title, 'body', n.body, 'deep_link', n.deep_link,
      'is_read', n.is_read, 'created_at', n.created_at
    ) order by n.created_at desc), '[]'::jsonb)
    from (select * from public.in_app_notifications where recipient_id = b order by created_at desc limit 100) n
  );
end $$;


--
-- Name: get_broker_showing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_showing(p_showing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_scheduler(); v jsonb;
begin
  select jsonb_build_object(
    'id', sr.id, 'status', sr.status, 'outcome', sr.outcome,
    'started_at', sr.started_at, 'code_verified', (sr.code_verified_at is not null),
    'scheduled_at', sr.scheduled_at,
    'lead_id', sr.lead_id,
    'lead_ref', case when ld.id is not null
      then 'LD-' || to_char(ld.created_at,'YYYY') || '-' || lpad((abs(hashtext(ld.id::text)) % 100000)::text,5,'0') end,
    'listing_id', l.id, 'property_title', l.title,
    'tenant_name', coalesce(ld.prospect_name, cp.full_name),
    'tenant_phone', coalesce(ld.prospect_contact, cp.phone_number)
  ) into v
  from public.showing_requests sr
  left join public.leads ld on ld.id = sr.lead_id
  left join public.listings l on l.id = sr.listing_id
  left join public.profiles cp on cp.id = sr.client_id
  where sr.id = p_showing_id and (sr.assigned_rep_id = b or sr.assigned_broker_id = b);
  if v is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  return v;
end $$;


--
-- Name: get_broker_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_broker_status() RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select json_build_object(
    'role', (select role::text from public.profiles where id = auth.uid()),
    'application_status', (
      select status from public.broker_applications
      where applicant_id = auth.uid()
      order by created_at desc limit 1
    )
  );
$$;


--
-- Name: get_deal_commission_preview(uuid, numeric, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_deal_commission_preview(p_lead_id uuid, p_closing_price numeric, p_contract_type text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_listing record;
  v_contract public."ContractType";
  v_rule record;
  v_total numeric;
begin
  if p_closing_price is null or p_closing_price <= 0 then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_contract_type is null then raise exception 'invalid_input' using errcode='P0001'; end if;
  v_contract := p_contract_type::public."ContractType";

  select l.id, l.sub_city_id, l.listing_source, sc.city_id as city_id
    into v_listing
    from public.leads ld
    join public.listings l on l.id = ld.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ld.id = p_lead_id and l.local_broker_id = b;
  if v_listing is null then raise exception 'forbidden' using errcode='P0003'; end if;

  select * into v_rule from public.commission_rules
   where contract_type = v_contract and listing_source = v_listing.listing_source
     and city_id = v_listing.city_id
     and effective_from <= now() and (effective_to is null or effective_to > now())
   order by effective_from desc limit 1;
  if v_rule is null then
    select * into v_rule from public.commission_rules
     where contract_type = v_contract and listing_source = v_listing.listing_source
       and city_id is null
       and effective_from <= now() and (effective_to is null or effective_to > now())
     order by effective_from desc limit 1;
  end if;
  if v_rule is null then raise exception 'no_commission_rule' using errcode='P0005'; end if;

  v_total := round(p_closing_price * v_rule.total_commission_pct, 2);

  return jsonb_build_object(
    'total_commission', v_total::text,
    'total_commission_pct', v_rule.total_commission_pct
  );
end $$;


--
-- Name: get_my_applications(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_applications() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid    uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  select coalesce(jsonb_agg(app_row order by created_at desc), '[]'::jsonb)
    into v_result
  from (
    select
      ld.created_at,
      jsonb_build_object(
        'lead_id', ld.id,
        'listing_id', ld.listing_id,
        'listing_title', l.title,
        'subcity', sc.name,
        'city', c.name,
        'price', l.price,
        'purpose', l.purpose,
        'cover_image', (
          select m.storage_url from public.listing_media m
           where m.listing_id = l.id order by m.is_primary desc, m.created_at asc limit 1
        ),
        'submitted_at', ld.created_at,
        'allow_direct_call', ld.allow_direct_call,
        'status', ld.status,
        'showing', (
          select jsonb_build_object(
            'server_id', s.id, 'status', s.status,
            'client_confirmed', s.client_confirmed, 'owner_confirmed', s.owner_confirmed,
            'scheduled_at', s.scheduled_at
          )
          from public.showing_requests s
          where s.listing_id = ld.listing_id and s.client_id = v_uid
          order by s.created_at desc limit 1
        )
      ) as app_row
    from public.leads ld
    join public.listings l on l.id = ld.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
    join public.cities c on c.id = sc.city_id
    where ld.authenticated_prospect_id = v_uid
  ) t;

  return v_result;
end;
$$;


--
-- Name: get_my_appointments(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_appointments() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid    uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  select coalesce(jsonb_agg(app_row order by scheduled_at desc nulls last), '[]'::jsonb)
    into v_result
  from (
    select
      s.scheduled_at,
      jsonb_build_object(
        'server_id', s.id,
        'status', s.status,
        'client_confirmed', s.client_confirmed,
        'owner_confirmed', s.owner_confirmed,
        'scheduled_at', s.scheduled_at,
        'listing_id', l.id,
        'listing_title', l.title,
        'subcity', sc.name,
        'city', c.name,
        'price', l.price,
        'purpose', l.purpose,
        'cover_image', (
          select m.storage_url from public.listing_media m
           where m.listing_id = l.id order by m.is_primary desc, m.created_at asc limit 1
        )
      ) as app_row
    from public.showing_requests s
    join public.listings l on l.id = s.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
    join public.cities c on c.id = sc.city_id
    where s.client_id = v_uid
  ) t;

  return v_result;
end;
$$;


--
-- Name: get_my_avatar_url(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_avatar_url() RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select avatar_url from public.profiles where id = auth.uid();
$$;


--
-- Name: get_my_boost_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_boost_requests() RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      r.id, r.status::text as status, r.amount::text as amount, r.duration_days,
      r.bank_name, r.bank_reference, r.created_at, r.expires_at,
      l.title as listing_title, l.id as listing_id,
      pk.label as package_label
    from public.listing_boost_records r
    join public.listings l on l.id = r.listing_id
    left join public.boost_packages pk on pk.id = r.package_id
    where r.requested_by_id = auth.uid()
  ) t;
$$;


--
-- Name: get_my_last_broker_application(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_last_broker_application() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v uuid := auth.uid();
  v_phone text;
  v_app record;
begin
  if v is null then return null; end if;
  select phone_number into v_phone from public.profiles where id = v;

  select * into v_app
    from public.broker_applications
   where applicant_id = v or phone = v_phone
   order by created_at desc limit 1;

  if v_app.id is null then return null; end if;

  return jsonb_build_object(
    'status', v_app.status,
    'full_name', v_app.full_name,
    'phone', v_app.phone,
    'email', v_app.email,
    'subcity_id', v_app.sub_city_id,
    'company_name', v_app.company_name,
    'years_experience', v_app.years_experience,
    'national_id_number', v_app.national_id_number,
    'business_license_no', v_app.business_license_no,
    'national_id_url', v_app.national_id_url,
    'profile_photo_url', v_app.profile_photo_url,
    'business_license_url', v_app.business_license_url,
    'additional_doc_urls', coalesce(v_app.additional_docs, '[]'::jsonb)
  );
end $$;


--
-- Name: get_my_listings(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_listings() RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(json_agg(row_to_json(t) order by t.created_at desc), '[]'::json)
  from (
    select
      l.id, l.title, l.price::text as price, l.purpose::text as purpose,
      l.property_type::text as property_type, l.status::text as status,
      l.is_public, l.is_boosted, l.is_demoted, l.created_at,
      l.last_renewed_at, l.activated_at,
      l.deal_price::text as deal_price, l.deal_expires_at,
      sc.name as subcity_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id
        order by m.is_primary desc, m.created_at asc
        limit 1
      ) as cover_url
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;


--
-- Name: get_my_notifications(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_notifications() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'title', title, 'body', body, 'deep_link', deep_link,
           'is_read', is_read, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
    into v from public.in_app_notifications where recipient_id = v_uid;
  return v;
end; $$;


--
-- Name: get_my_offers(integer, timestamp with time zone, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid) RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(json_agg(row_to_json(t) order by t.updated_at desc, t.id desc), '[]'::json)
  from (
    select
      ofr.id, ofr.listing_id,
      ofr.current_amount::text as current_amount,
      ofr.status::text as status, ofr.last_actor_role::text as last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      l.title as listing_title, l.price::text as listing_price,
      adv.full_name as advisor_name,
      (
        select m.storage_url from public.listing_media m
        where m.listing_id = l.id and m.media_type = 'image'
        order by m.is_primary desc, m.created_at asc limit 1
      ) as cover_url
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    left join public.profiles adv on adv.id = ofr.assigned_advisor_id
    where ofr.tenant_id = auth.uid()
      and (
        p_cursor_updated_at is null
        or (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id)
      )
    order by ofr.updated_at desc, ofr.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;


--
-- Name: get_notification_prefs(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_notification_prefs() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v uuid := auth.uid();
  v_prefs jsonb;
begin
  if v is null then raise exception 'unauthorized'; end if;
  select notification_prefs into v_prefs from public.profiles where id = v;
  return jsonb_build_object(
    'push_enabled', coalesce((v_prefs->>'push_enabled')::boolean, true),
    'listings',     coalesce((v_prefs->>'listings')::boolean, true),
    'deals',        coalesce((v_prefs->>'deals')::boolean, true),
    'showings',     coalesce((v_prefs->>'showings')::boolean, true),
    'account',      coalesce((v_prefs->>'account')::boolean, true)
  );
end $$;


--
-- Name: get_offer_contact(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_offer_contact(p_offer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid          uuid := auth.uid();
  v_tenant       uuid;
  v_responder    uuid;
  v_status       public."OfferStatus";
  v_high_value   boolean;
  v_advisor_name text;
  v_target       uuid;
  v_name         text;
  v_phone        text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, ofr.status, coalesce(l.local_broker_id, l.owner_id),
         l.is_high_value, adv.full_name
    into v_tenant, v_status, v_responder, v_high_value, v_advisor_name
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    left join public.profiles adv on adv.id = ofr.assigned_advisor_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_responder) then raise exception 'forbidden'; end if;
  if v_status <> 'accepted' then raise exception 'not_accepted'; end if;

  if v_high_value then
    return jsonb_build_object('mode', 'call_center', 'advisor_name', v_advisor_name);
  end if;

  v_target := case when v_uid = v_tenant then v_responder else v_tenant end;
  select full_name, phone_number into v_name, v_phone from public.profiles where id = v_target;
  return jsonb_build_object('mode', 'direct', 'name', v_name, 'phone', v_phone);
end;
$$;


--
-- Name: get_offer_thread(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_offer_thread(p_offer_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid       uuid := auth.uid();
  v_tenant    uuid;
  v_responder uuid;
  v_result    json;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, coalesce(l.local_broker_id, l.owner_id)
    into v_tenant, v_responder
    from public.offers ofr join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_responder) then raise exception 'forbidden'; end if;

  select json_build_object(
    'id', ofr.id,
    'listing_id', ofr.listing_id,
    'listing_title', l.title,
    'listing_price', l.price::text,
    'is_high_value', l.is_high_value,
    'tenant_id', ofr.tenant_id,
    'tenant_name', p.full_name,
    'owner_id', coalesce(l.local_broker_id, l.owner_id),
    'advisor_name', adv.full_name,
    'occupant_count', ofr.occupant_count,
    'move_in_date', ofr.move_in_date,
    'move_in_end_date', ofr.move_in_end_date,
    'lease_duration_months', ofr.lease_duration_months,
    'occupant_type', ofr.occupant_type::text,
    'has_pets', ofr.has_pets,
    'initial_amount', ofr.initial_amount::text,
    'current_amount', ofr.current_amount::text,
    'status', ofr.status::text,
    'last_actor_role', ofr.last_actor_role::text,
    'backup_queued_at', ofr.backup_queued_at,
    'viewer_role', case when v_uid = ofr.tenant_id then 'tenant' else 'owner' end,
    'events', (
      select coalesce(json_agg(json_build_object(
        'id', e.id, 'actor_role', e.actor_role::text, 'type', e.type::text,
        'amount', e.amount::text, 'created_at', e.created_at
      ) order by e.created_at asc), '[]'::json)
      from public.offer_events e where e.offer_id = ofr.id
    )
  )
  into v_result
  from public.offers ofr
  join public.listings l on l.id = ofr.listing_id
  join public.profiles p on p.id = ofr.tenant_id
  left join public.profiles adv on adv.id = ofr.assigned_advisor_id
  where ofr.id = p_offer_id;

  return v_result;
end;
$$;


--
-- Name: get_public_offer_counts(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_public_offer_counts(p_listing_ids uuid[]) RETURNS TABLE(listing_id uuid, offer_count integer)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select o.listing_id, count(*)::int as offer_count
  from public.offers o
  where o.listing_id = any(p_listing_ids)
    and o.status in ('awaiting_owner', 'awaiting_tenant')
  group by o.listing_id;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.profiles (
    id, full_name, phone_number, role, identity_verification_status, created_at, updated_at
  ) values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Gezalink User'
    ),
    coalesce(
      nullif(new.phone, ''),
      nullif(new.raw_user_meta_data ->> 'phone', ''),
      'pending:' || new.id::text
    ),
    'tenant',
    'unverified',
    now(),
    now()
  )
  on conflict (id) do nothing;

  return new;
exception
  when others then
    -- Never abort the auth signup because of profile creation.
    raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
    return new;
end;
$$;


--
-- Name: list_broker_deals(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_broker_deals(p_bucket text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: list_broker_listings(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_broker_listings(p_status text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'created_at' desc), '[]'::jsonb) from (
      select jsonb_build_object(
        'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
        'purpose', l.purpose, 'property_type', l.property_type,
        'status', case when l.status = 'draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
        'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
        'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'kitchens', pm.kitchens, 'area_sqm', pm.area_sqm,
        'floor_count', pm.floor_count,
        'nearby_schools', pm.nearby_schools, 'nearby_hospitals', pm.nearby_hospitals, 'nearby_markets', pm.nearby_markets,
        'amenities', (
          select coalesce(jsonb_agg(val), '[]'::jsonb)
          from (
            select 'Parking' as val where pm.has_parking
            union all select 'Generator' where pm.has_generator
            union all select 'Water Tank' where pm.has_water_tank
            union all select 'Elevator' where pm.has_elevator
            union all select 'Security Guard' where pm.has_security_guard
            union all select 'Balcony / Terrace' where pm.has_balcony_terrace
            union all select 'Furnished' where pm.is_furnished
          ) a
        ),
        'cover_url', (select storage_url from public.listing_media m where m.listing_id = l.id and m.media_type = 'image' order by is_primary desc, sort_order asc limit 1),
        'images', '[]'::jsonb,
        'active_leads', (select count(*) from public.leads ld where ld.listing_id = l.id and ld.status not in ('archived','converted')),
        'rejection_reason', l.rejection_reason,
        'suspended', (l.status = 'closed'),
        'is_negotiable', l.is_negotiable,
        'is_high_value', l.is_high_value,
        'deal_price', l.deal_price, 'deal_expires_at', l.deal_expires_at,
        'created_at', l.created_at
      ) as row
      from public.listings l
      left join public.sub_cities sc on sc.id = l.sub_city_id
      left join public.property_metadata pm on pm.id = l.id
      where l.local_broker_id = b and l.deleted_at is null
        and (
          p_status is null
          or (p_status = 'rejected' and l.status = 'draft' and l.rejection_reason is not null)
          or (p_status <> 'rejected' and l.status::text = p_status)
        )
    ) q
  );
end $$;


--
-- Name: list_broker_slots(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_broker_slots(p_from date, p_to date) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_scheduler();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', cs.id, 'slot_index', public._slot_index(cs.start_at),
      'slot_type', case
        when cs.slot_type = 'showing_scheduled' and sr.status = 'completed' then 'completed'
        else cs.slot_type::text end,
      'start_at', cs.start_at, 'end_at', cs.end_at, 'note', cs.note,
      'showing_request_id', cs.showing_request_id,
      'showing_status', sr.status, 'showing_outcome', sr.outcome,
      'lead_ref', case when ld.id is not null
        then 'LD-' || to_char(ld.created_at,'YYYY') || '-' || lpad((abs(hashtext(ld.id::text)) % 100000)::text,5,'0') end,
      'listing_id', l.id, 'property_title', l.title,
      'tenant_name', coalesce(ld.prospect_name, cp.full_name),
      'tenant_phone', coalesce(ld.prospect_contact, cp.phone_number)
    )), '[]'::jsonb)
    from public.calendar_slots cs
    left join public.showing_requests sr on sr.id = cs.showing_request_id
    left join public.leads ld on ld.id = sr.lead_id
    left join public.listings l on l.id = sr.listing_id
    left join public.profiles cp on cp.id = sr.client_id
    where cs.owner_id = b
      and cs.start_at >= p_from::timestamptz
      and cs.start_at < (p_to + 1)::timestamptz
  );
end $$;


--
-- Name: list_cities(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_cities() RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name
  ) order by c.name), '[]'::jsonb)
  from public.cities c
  where c.is_active = true;
$$;


--
-- Name: list_deal_payment_accounts(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_deal_payment_accounts(p_lead_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_city_id uuid;
begin
  select sc.city_id into v_city_id
    from public.leads ld
    join public.listings l on l.id = ld.listing_id
    join public.sub_cities sc on sc.id = l.sub_city_id
   where ld.id = p_lead_id and l.local_broker_id = b;

  if v_city_id is null then raise exception 'not_found' using errcode='P0002'; end if;

  return coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'kind', a.kind, 'provider_name', a.provider_name,
    'account_name', a.account_name, 'account_number', a.account_number
  ) order by a.kind, a.sort_order), '[]'::jsonb)
  from public.company_payment_accounts a
  where a.city_id = v_city_id and a.is_active = true;
end $$;


--
-- Name: list_sub_cities(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_sub_cities() RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sc.id, 'name', sc.name, 'city_id', sc.city_id, 'city_name', c.name
  ) order by c.name, sc.name), '[]'::jsonb)
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id
  where sc.is_active = true;
$$;


--
-- Name: mark_agreement_owner_signed(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_agreement_owner_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public._mark_agreement_signed(p_agreement_id, 'owner', p_occurred_at);
$$;


--
-- Name: mark_agreement_tenant_signed(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_agreement_tenant_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public._mark_agreement_signed(p_agreement_id, 'tenant', p_occurred_at);
$$;


--
-- Name: mark_all_broker_notifications_read(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_all_broker_notifications_read() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = b and is_read = false;
  return jsonb_build_object('ok', true);
end $$;


--
-- Name: mark_all_notifications_read(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_all_notifications_read() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = v_uid and is_read = false;
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: mark_broker_notification_read(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_broker_notification_read(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = b;
  return jsonb_build_object('ok', true);
end $$;


--
-- Name: mark_notification_read(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_notification_read(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: notify_overdue_showings(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_overdue_showings() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b       uuid := public._require_scheduler();
  v_rec   record;
  v_count int := 0;
begin
  for v_rec in
    select
      sr.id        as showing_id,
      l.title      as listing_title,
      l.sub_city_id,
      sc.city_id
    from public.calendar_slots cs
    join public.showing_requests sr on sr.id = cs.showing_request_id
    join public.listings          l  on l.id  = sr.listing_id
    join public.sub_cities        sc on sc.id = l.sub_city_id
    where cs.owner_id = b
      and cs.slot_type = 'showing_scheduled'
      and sr.status in ('scheduled','dispatched','confirmed')  -- not yet started
      and cs.end_at < now()
      -- Rep not already notified for this showing in the last 8 h
      and not exists (
        select 1 from public.in_app_notifications n
        where n.recipient_id = b
          and n.template_id = 'showing_overdue'
          and (n.payload->>'showing_id')::uuid = sr.id
          and n.created_at > now() - interval '8 hours'
      )
  loop
    -- 1. Notify the rep.
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    values (
      b, 'showing_overdue',
      jsonb_build_object('showing_id', v_rec.showing_id),
      'Showing time passed',
      'Your showing for ' || coalesce(v_rec.listing_title,'the property')
        || ' was not started on time. Please reschedule or start now if the tenant is present.',
      null
    );
    v_count := v_count + 1;

    -- 2. Notify city admins for the listing's city (deduped per showing).
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    select
      cap.id, 'showing_overdue',
      jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
      'Showing not started on time',
      'A scheduled showing for ' || coalesce(v_rec.listing_title,'a property')
        || ' was not started on time.',
      null
    from public.city_admin_profiles cap
    where cap.assigned_city_id = v_rec.city_id
      and not exists (
        select 1 from public.in_app_notifications n2
        where n2.recipient_id = cap.id
          and n2.template_id = 'showing_overdue'
          and (n2.payload->>'showing_id')::uuid = v_rec.showing_id
          and n2.created_at > now() - interval '8 hours'
      );

    -- 3. Notify call center agents assigned to this city (deduped per showing).
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    select
      cca.profile_id, 'showing_overdue',
      jsonb_build_object('showing_id', v_rec.showing_id, 'rep_id', b),
      'Showing not started on time',
      'A scheduled showing for ' || coalesce(v_rec.listing_title,'a property')
        || ' was not started on time.',
      null
    from public.call_center_assignments cca
    where cca.city_id = v_rec.city_id
      and not exists (
        select 1 from public.in_app_notifications n3
        where n3.recipient_id = cca.profile_id
          and n3.template_id = 'showing_overdue'
          and (n3.payload->>'showing_id')::uuid = v_rec.showing_id
          and n3.created_at > now() - interval '8 hours'
      );
  end loop;

  return jsonb_build_object('notified', v_count);
end $$;


--
-- Name: notify_saved_search_matches(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_saved_search_matches() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  r record;
  v_count integer;
  v_notified integer := 0;
  v_types text[];
begin
  for r in select * from public.saved_searches loop
    v_types := case when jsonb_typeof(r.filters -> 'types') = 'array'
                    then array(select lower(jsonb_array_elements_text(r.filters -> 'types'))) end;

    select count(*) into v_count
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    left join public.property_metadata pm on pm.id = l.id
    where l.is_public = true and l.status = 'active' and l.deleted_at is null
      and (r.last_notified_at is null or l.created_at > r.last_notified_at)
      and (v_types is null or array_length(v_types, 1) is null or l.property_type::text = any (v_types))
      and (r.filters ->> 'purpose' is null or l.purpose::text = (r.filters ->> 'purpose'))
      and ((r.filters ->> 'priceMin') is null or l.price >= (r.filters ->> 'priceMin')::numeric)
      and ((r.filters ->> 'priceMax') is null or l.price <= (r.filters ->> 'priceMax')::numeric)
      and ((r.filters ->> 'minBeds') is null or coalesce(pm.bedrooms, 0) >= (r.filters ->> 'minBeds')::int)
      and ((r.filters ->> 'subcity') is null or sc.name ilike '%' || (r.filters ->> 'subcity') || '%');

    if v_count > 0 then
      insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        r.profile_id, 'saved_search_match',
        jsonb_build_object('saved_search_id', r.id, 'match_count', v_count),
        'New matches for “' || r.name || '”',
        v_count || ' new ' || case when v_count = 1 then 'listing matches' else 'listings match' end || ' your saved search.',
        '/saved-searches'
      );
      update public.saved_searches set last_notified_at = now() where id = r.id;
      v_notified := v_notified + 1;
    end if;
  end loop;
  return jsonb_build_object('notified', v_notified);
end; $$;


--
-- Name: owner_add_listing_media(uuid, text, boolean, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_add_listing_media(p_listing_id uuid, p_storage_url text, p_is_primary boolean DEFAULT false, p_sort_order integer DEFAULT 0) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_id    uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid() and role = 'local_broker') then
    raise exception 'broker_not_allowed';
  end if;

  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  if p_is_primary then
    update public.listing_media set is_primary = false where listing_id = p_listing_id;
  end if;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url,
    upload_source, is_primary, sort_order, uploaded_by_id, created_at
  ) values (
    p_listing_id, p_storage_url, 'applied', p_storage_url,
    'owner_upload', p_is_primary, coalesce(p_sort_order, 0), auth.uid(), now()
  )
  returning id into v_id;

  return v_id;
end;
$$;


--
-- Name: owner_clear_deal(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_clear_deal(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listings
    set deal_price = null, deal_expires_at = null, deal_started_at = null, updated_at = now()
    where id = p_id;
end;
$$;


--
-- Name: owner_create_listing(text, text, numeric, text, text, uuid, integer, integer, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean, numeric, numeric, integer, text, boolean, text, integer, text[], text[], text[], numeric, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_create_listing(p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_role     public."UserRole";
  v_is_owner boolean;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;

  select role, is_owner into v_role, v_is_owner from public.profiles where id = auth.uid();
  if v_role is null then
    raise exception 'not_an_owner';
  end if;
  -- Brokers list exclusively via partner-app; never through the marketplace flow.
  if v_role = 'local_broker' then
    raise exception 'broker_not_allowed';
  end if;
  if coalesce(v_is_owner, false) = false and v_role <> 'direct_owner' then
    raise exception 'not_an_owner';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;
  if p_deal_price is not null and (p_deal_price <= 0 or p_deal_price >= p_price) then
    raise exception 'invalid_deal_price';
  end if;
  if p_deal_price is not null and p_deal_expires_at is null then
    raise exception 'deal_needs_expiry';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long';
  end if;

  insert into public.listings (
    title, description, price, property_type, purpose, sub_city_id,
    is_negotiable, construction_status,
    lat, lng,
    status, listing_tier, is_public, listing_source, owner_id,
    last_renewed_at, created_at, updated_at,
    deal_price, deal_expires_at, deal_started_at
  ) values (
    trim(p_title),
    nullif(trim(coalesce(p_description, '')), ''),
    p_price,
    p_property_type::public."PropertyType",
    p_purpose::public."ListingPurpose",
    p_sub_city_id,
    coalesce(p_is_negotiable, false),
    coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    p_lat, p_lng,
    'draft', 'tier_1_free', false, 'owner_self_listed', auth.uid(),
    now(), now(), now(),
    p_deal_price, p_deal_expires_at, case when p_deal_price is not null then now() else null end
  )
  returning id into v_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    v_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  );

  return v_id;
end;
$$;


--
-- Name: owner_delete_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_delete_listing(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listings
    set deleted_at = now(), is_public = false, updated_at = now()
    where id = p_id;
end;
$$;


--
-- Name: owner_delete_listing_media(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_delete_listing_media(p_media_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner   uuid;
  v_listing uuid;
  v_primary boolean;
begin
  select l.owner_id, m.listing_id, m.is_primary
    into v_owner, v_listing, v_primary
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id;

  -- If the cover was removed, promote the next photo so a cover always exists.
  if v_primary then
    update public.listing_media set is_primary = true
    where id = (
      select id from public.listing_media
      where listing_id = v_listing
      order by sort_order asc, created_at asc
      limit 1
    );
  end if;
end;
$$;


--
-- Name: owner_delete_listing_video(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_delete_listing_video(p_media_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
begin
  select l.owner_id into v_owner
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and m.media_type = 'video' and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  delete from public.listing_media where id = p_media_id and media_type = 'video';
end;
$$;


--
-- Name: owner_get_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_get_listing(p_id uuid) RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select row_to_json(t)
  from (
    select
      l.id, l.title, l.description, l.price::text as price,
      l.property_type::text as property_type, l.purpose::text as purpose,
      l.sub_city_id, l.status::text as status,
      l.lat::text as lat, l.lng::text as lng,
      l.is_negotiable,
      l.construction_status::text as construction_status,
      l.deal_price::text as deal_price, l.deal_expires_at,
      pm.bedrooms, pm.bathrooms, pm.kitchens, pm.area_sqm::text as area_sqm,
      pm.floor_count, pm.woreda,
      pm.nearby_schools, pm.nearby_hospitals, pm.nearby_markets,
      pm.is_furnished, pm.has_parking, pm.has_generator, pm.has_water_tank,
      pm.has_elevator, pm.has_security_guard, pm.has_balcony_terrace
    from public.listings l
    left join public.property_metadata pm on pm.id = l.id
    where l.id = p_id and l.owner_id = auth.uid() and l.deleted_at is null
  ) t;
$$;


--
-- Name: owner_get_listing_video(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_get_listing_video(p_listing_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_out   jsonb;
begin
  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select jsonb_build_object('id', m.id, 'storage_url', m.storage_url, 'status', m.status::text)
    into v_out
  from public.listing_media m
  where m.listing_id = p_listing_id and m.media_type = 'video' and m.status <> 'failed'
  limit 1;

  return v_out; -- null when the listing has no video
end;
$$;


--
-- Name: owner_get_single_unit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_get_single_unit(p_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_owner uuid; v_val boolean;
begin
  select owner_id, is_single_unit into v_owner, v_val from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  return v_val;
end;
$$;


--
-- Name: owner_list_listing_media(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_list_listing_media(p_listing_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_out   json;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  select coalesce(json_agg(row_to_json(t) order by t.is_primary desc, t.sort_order asc, t.created_at asc), '[]'::json)
    into v_out
  from (
    select id, storage_url, is_primary, sort_order, created_at
    from public.listing_media
    where listing_id = p_listing_id and media_type = 'image'
  ) t;
  return v_out;
end;
$$;


--
-- Name: owner_list_offers(integer, timestamp with time zone, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_list_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_bucket text DEFAULT 'all'::text) RETURNS json
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(json_agg(row_to_json(t) order by t.updated_at desc, t.id desc), '[]'::json)
  from (
    select
      ofr.id, ofr.listing_id,
      ofr.current_amount::text as current_amount,
      ofr.status::text as status, ofr.last_actor_role::text as last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      ofr.backup_queued_at,
      p.full_name as tenant_name,
      l.title as listing_title, l.price::text as listing_price
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    join public.profiles p on p.id = ofr.tenant_id
    where coalesce(l.local_broker_id, l.owner_id) = auth.uid()
      and (
        coalesce(p_bucket, 'all') = 'all'
        or (p_bucket = 'pending' and ofr.status in ('awaiting_owner', 'awaiting_tenant', 'ghost'))
        or (p_bucket = 'accepted' and ofr.status = 'accepted')
        or (p_bucket = 'declined' and ofr.status in ('declined', 'withdrawn', 'auto_declined', 'fell_through', 'expired'))
      )
      and (
        p_cursor_updated_at is null
        or (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id)
      )
    order by ofr.updated_at desc, ofr.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;


--
-- Name: owner_notify_self(text, text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_notify_self(p_template text, p_title text, p_body text, p_deep_link text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then
    return;
  end if;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
  values (auth.uid(), p_template, coalesce(p_payload, '{}'::jsonb), p_title, p_body, p_deep_link);
exception when others then
  -- Best-effort: a notification failure must never abort the owner's action.
  null;
end;
$$;


--
-- Name: owner_renew_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_renew_listing(p_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner  uuid;
  v_status public."ListingStatus";
  v_title  text;
begin
  select owner_id, status, title into v_owner, v_status, v_title
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'active' then
    raise exception 'invalid_status';
  end if;

  update public.listings
    set last_renewed_at = now(), is_demoted = false, updated_at = now()
    where id = p_id;

  perform public.owner_notify_self(
    'listing_renewed',
    'Listing renewed',
    '“' || v_title || '” is renewed and back in top placement for the next 30 days.',
    '/owner',
    jsonb_build_object('listing_id', p_id)
  );

  return 'renewed';
end;
$$;


--
-- Name: owner_request_video_upload(uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_uid   uuid := auth.uid();
  v_ext   text;
  v_key   text;
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;
  if exists (select 1 from public.profiles where id = v_uid and role = 'local_broker') then
    raise exception 'broker_not_allowed';
  end if;

  select owner_id into v_owner
  from public.listings
  where id = p_listing_id and deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> v_uid then
    raise exception 'forbidden';
  end if;

  if p_content_type not in ('video/mp4', 'video/webm') then
    raise exception 'unsupported_format';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 50 * 1024 * 1024 then
    raise exception 'file_too_large';
  end if;

  if exists (
    select 1 from public.listing_media
    where listing_id = p_listing_id and media_type = 'video' and status <> 'failed'
  ) then
    raise exception 'video_already_exists';
  end if;

  v_ext := case when p_content_type = 'video/webm' then 'webm' else 'mp4' end;
  v_key := 'videos/' || p_listing_id || '/' || extract(epoch from now())::bigint || '-' || substr(md5(random()::text), 1, 8) || '.' || v_ext;

  insert into public.listing_media (
    listing_id, storage_url, watermark_status, watermarked_url, upload_source,
    is_primary, sort_order, uploaded_by_id, media_type, provider, status, size_bytes
  ) values (
    p_listing_id, v_key, 'applied', v_key, 'owner_upload',
    false, -1, v_uid, 'video', 'r2', 'pending', p_size_bytes
  ) returning id into v_id;

  return jsonb_build_object('media_id', v_id, 'object_key', v_key, 'content_type', p_content_type);
end;
$$;


--
-- Name: owner_set_media_order(uuid, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_set_media_order(p_listing_id uuid, p_ids uuid[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media m
     set sort_order = t.ord - 1
  from unnest(p_ids) with ordinality as t(mid, ord)
  where m.id = t.mid and m.listing_id = p_listing_id;
end;
$$;


--
-- Name: owner_set_primary_media(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_set_primary_media(p_media_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner   uuid;
  v_listing uuid;
begin
  select l.owner_id, m.listing_id into v_owner, v_listing
  from public.listing_media m
  join public.listings l on l.id = m.listing_id
  where m.id = p_media_id and l.deleted_at is null;

  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;

  update public.listing_media set is_primary = false where listing_id = v_listing;
  update public.listing_media set is_primary = true  where id = p_media_id;
end;
$$;


--
-- Name: owner_set_single_unit(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_set_single_unit(p_id uuid, p_value boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  update public.listings set is_single_unit = coalesce(p_value, true), updated_at = now() where id = p_id;
end;
$$;


--
-- Name: owner_submit_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_submit_listing(p_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner uuid;
  v_status public."ListingStatus";
begin
  select owner_id, status into v_owner, v_status from public.listings where id = p_id;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'draft' then
    raise exception 'invalid_status';
  end if;

  update public.listings
    set status = 'pending_verification', updated_at = now()
    where id = p_id;

  return 'pending_verification';
end;
$$;


--
-- Name: owner_update_listing(uuid, text, text, numeric, text, text, uuid, integer, integer, numeric, boolean, boolean, boolean, boolean, boolean, boolean, boolean, numeric, numeric, integer, text, boolean, text, integer, text[], text[], text[], numeric, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner            uuid;
  v_status           public."ListingStatus";
  v_new              public."ListingStatus";
  v_prev_deal_price  numeric;
  v_prev_deal_expiry timestamptz;
  v_deal_started_at  timestamptz;
begin
  select owner_id, status, deal_price, deal_expires_at
    into v_owner, v_status, v_prev_deal_price, v_prev_deal_expiry
  from public.listings where id = p_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status not in ('draft', 'pending_verification', 'active') then
    raise exception 'invalid_status';
  end if;

  if p_title is null or length(trim(p_title)) < 10 then
    raise exception 'invalid_title';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'invalid_price';
  end if;
  if not exists (select 1 from public.sub_cities where id = p_sub_city_id) then
    raise exception 'invalid_sub_city';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'invalid_coordinates';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'invalid_coordinates';
  end if;
  if p_deal_price is not null and (p_deal_price <= 0 or p_deal_price >= p_price) then
    raise exception 'invalid_deal_price';
  end if;
  if p_deal_price is not null and p_deal_expires_at is null then
    raise exception 'deal_needs_expiry';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past';
  end if;
  if p_deal_expires_at is not null and p_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long';
  end if;

  v_new := case when v_status = 'active'
                then 'pending_verification'::public."ListingStatus"
                else v_status end;

  -- Reset the deal clock only when the deal is newly set or its terms changed;
  -- an unchanged deal keeps its original deal_started_at.
  v_deal_started_at := case
    when p_deal_price is null then null
    when v_prev_deal_price is distinct from p_deal_price
      or v_prev_deal_expiry is distinct from p_deal_expires_at then now()
    else (select deal_started_at from public.listings where id = p_id)
  end;

  update public.listings set
    title                = trim(p_title),
    description          = nullif(trim(coalesce(p_description, '')), ''),
    price                = p_price,
    property_type        = p_property_type::public."PropertyType",
    purpose              = p_purpose::public."ListingPurpose",
    sub_city_id          = p_sub_city_id,
    is_negotiable        = coalesce(p_is_negotiable, false),
    construction_status  = coalesce(p_construction_status, 'ready_to_move')::public."ConstructionStatus",
    lat                  = p_lat,
    lng                  = p_lng,
    status               = v_new,
    deal_price           = p_deal_price,
    deal_expires_at      = p_deal_expires_at,
    deal_started_at      = v_deal_started_at,
    updated_at           = now()
  where id = p_id;

  insert into public.property_metadata (
    id, bedrooms, bathrooms, kitchens, area_sqm, floor_count, is_furnished, woreda,
    nearby_schools, nearby_hospitals, nearby_markets,
    has_parking, has_generator, has_water_tank, has_elevator,
    has_security_guard, has_balcony_terrace, created_at, updated_at
  ) values (
    p_id,
    coalesce(p_bedrooms, 0), coalesce(p_bathrooms, 0), p_kitchens, p_area_sqm,
    coalesce(p_floor_count, 0), coalesce(p_is_furnished, false),
    nullif(trim(coalesce(p_woreda, '')), ''),
    p_nearby_schools, p_nearby_hospitals, p_nearby_markets,
    coalesce(p_has_parking, false), coalesce(p_has_generator, false),
    coalesce(p_has_water_tank, false), coalesce(p_has_elevator, false),
    coalesce(p_has_security_guard, false), coalesce(p_has_balcony_terrace, false),
    now(), now()
  )
  on conflict (id) do update set
    bedrooms              = excluded.bedrooms,
    bathrooms             = excluded.bathrooms,
    kitchens              = excluded.kitchens,
    area_sqm              = excluded.area_sqm,
    floor_count           = excluded.floor_count,
    is_furnished          = excluded.is_furnished,
    woreda                = excluded.woreda,
    nearby_schools        = excluded.nearby_schools,
    nearby_hospitals      = excluded.nearby_hospitals,
    nearby_markets        = excluded.nearby_markets,
    has_parking           = excluded.has_parking,
    has_generator         = excluded.has_generator,
    has_water_tank        = excluded.has_water_tank,
    has_elevator          = excluded.has_elevator,
    has_security_guard    = excluded.has_security_guard,
    has_balcony_terrace   = excluded.has_balcony_terrace,
    updated_at            = now();

  return v_new::text;
end;
$$;


--
-- Name: register_agreement_photo(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_actor uuid := public._require_scheduler();
  v_agreement record;
  v_doc uuid;
begin
  select * into v_agreement from public.agreements where id = p_agreement_id;
  if v_agreement is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_agreement.status <> 'owner_signed' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  insert into public.legal_documents (doc_type, listing_id, storage_url, file_hash, uploaded_by_id)
    values ('signed_agreement_photo', v_agreement.listing_id, p_storage_path, p_file_hash, v_actor)
    returning id into v_doc;

  update public.agreements set status = 'photo_uploaded', photo_document_id = v_doc, updated_at = now()
    where id = p_agreement_id;

  insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
    values (p_agreement_id, v_actor, (select role from public.profiles where id = v_actor)::public."UserRole", 'photo_uploaded', now());

  return jsonb_build_object('id', p_agreement_id, 'status', 'photo_uploaded');
end $$;


--
-- Name: register_push_token(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_push_token(p_token text, p_platform text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if coalesce(p_token, '') = '' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  insert into public.device_push_tokens (profile_id, expo_token, platform, updated_at)
  values (v_uid, p_token, p_platform, now())
  on conflict (expo_token) do update
    set profile_id = excluded.profile_id, platform = excluded.platform, updated_at = now();
  return jsonb_build_object('ok', true);
end; $$;


--
-- Name: reject_boost(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_boost(p_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_role public."UserRole";
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('super_admin', 'city_admin', 'subcity_admin') then
    raise exception 'forbidden';
  end if;

  update public.listing_boost_records
    set status = 'failed', approved_by_id = auth.uid(), approved_at = now()
    where id = p_id and status = 'pending';

  return 'failed';
end;
$$;


--
-- Name: renew_broker_listing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.renew_broker_listing(p_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_status public."ListingStatus";
begin
  select status into v_status
  from public.listings where id = p_id and local_broker_id = b and deleted_at is null;
  if v_status is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'invalid_status' using errcode = 'P0001'; end if;

  update public.listings
    set last_renewed_at = now(), is_demoted = false, updated_at = now()
    where id = p_id;

  return jsonb_build_object('id', p_id, 'renewed', true);
end $$;


--
-- Name: report_fall_through(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.report_fall_through(p_offer_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid           uuid := auth.uid();
  v_listing_id    uuid;
  v_tenant_id     uuid;
  v_status        public."OfferStatus";
  v_backup_queued timestamptz;
  v_owner         uuid;
  v_broker        uuid;
  v_responder     uuid;
  v_single        boolean;
  v_high_value    boolean;
  v_advisor_id    uuid;
  v_listing_title text;
  v_listing_status public."ListingStatus";
  v_role          public."OfferActorRole";
  v_recipient     uuid;
  v_actor_name    text;
  b               record;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.backup_queued_at, ofr.assigned_advisor_id,
         l.owner_id, l.local_broker_id, l.is_single_unit, l.is_high_value, l.title, l.status
    into v_listing_id, v_tenant_id, v_status, v_backup_queued, v_advisor_id,
         v_owner, v_broker, v_single, v_high_value, v_listing_title, v_listing_status
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  v_responder := coalesce(v_broker, v_owner);
  if v_uid = v_tenant_id then v_role := 'tenant';
  elsif v_uid = v_responder then v_role := 'owner';
  else raise exception 'forbidden';
  end if;

  if v_status <> 'accepted' then raise exception 'not_accepted'; end if;

  -- The offer itself always closes — a backup tenant's arrangement genuinely can
  -- collapse, and that report must be recorded either way (audit trail).
  update public.offers
     set status = 'fell_through', last_actor_role = v_role, updated_at = now()
   where id = p_offer_id and status = 'accepted';
  if not found then raise exception 'offer_closed'; end if;

  insert into public.offer_events (offer_id, actor_id, actor_role, type)
    values (p_offer_id, v_uid, v_role, 'fell_through');

  -- Tier-aware reopen — B3 GUARD: only the offer that HOLDS the reserve may
  -- collapse it. A backup-queued offer (backup_queued_at is not null) is by
  -- definition NOT the reserve holder; a different tenant signed first and their
  -- 72h clock is running. Reporting a backup's fall-through must leave the
  -- listing, the reserve fields and the rest of the queue completely untouched.
  if v_single and v_backup_queued is null then
    if v_listing_status = 'reserved' then
      -- Tier 2 winner collapsed: reopen clean + clear the 72h reserve fields.
      update public.listings
         set status = 'active', reserved_at = null, reserved_deadline_at = null,
             reservation_extension_used = false, updated_at = now()
       where id = v_listing_id and status = 'reserved';

      -- Revive the suspended backup queue: clear flags + one consolidated notify each.
      for b in
        select id, tenant_id from public.offers
         where listing_id = v_listing_id and backup_queued_at is not null
      loop
        update public.offers set backup_queued_at = null, updated_at = now() where id = b.id;
        insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
          values (
            b.tenant_id, 'reservation_lapsed',
            jsonb_build_object('offer_id', b.id, 'listing_id', v_listing_id),
            'Listing available again',
            'A reservation on a listing you offered on fell through — the listing is open again and your offer is active.',
            '/offers/' || b.id
          );
      end loop;

    elsif v_listing_status = 'under_offer' then
      -- Tier 1: reopen to active only if no other accepted offer remains.
      if not exists (
        select 1 from public.offers
         where listing_id = v_listing_id and status = 'accepted' and id <> p_offer_id
      ) then
        update public.listings set status = 'active', updated_at = now()
         where id = v_listing_id and status = 'under_offer';
      end if;
    end if;
  end if;

  -- Notify the counterparty ("not a terms rejection"). High-value routes via advisor.
  -- A backup fall-through must NOT claim the listing reopened — it didn't.
  v_recipient := case when v_role = 'tenant' then v_responder else v_tenant_id end;
  select full_name into v_actor_name from public.profiles where id = v_uid;

  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_fell_through',
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing_id),
      'Arrangement fell through',
      coalesce(v_actor_name, 'The other party')
        || ' reported the accepted offer fell through — this is not a rejection of your terms. '
        || case when v_backup_queued is not null
                then 'This offer was a backup — the listing stays reserved for the tenant who signed first.'
                when v_high_value
                then 'Your GezaLink advisor will follow up on next steps.'
                else 'The listing is open again for new offers.' end,
      '/offers/' || p_offer_id
    );

  if v_high_value and v_advisor_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        v_advisor_id, 'offer_fell_through_advisor',
        jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing_id),
        'Accepted offer fell through',
        case when v_backup_queued is not null
             then 'A BACKUP offer on "' || coalesce(v_listing_title, 'a listing')
                  || '" fell through — the listing''s reserve is unaffected and still held by the signing tenant.'
             else 'An accepted offer on "' || coalesce(v_listing_title, 'a listing')
                  || '" fell through — re-coordinate with the parties and re-market the listing.' end,
        '/offers/' || p_offer_id
      );
  end if;

  -- `backup_queued` (additive) lets a caller tell the two paths apart without
  -- re-reading the offer. Existing keys unchanged.
  return jsonb_build_object(
    'status', 'fell_through',
    'recipient_id', v_recipient,
    'backup_queued', (v_backup_queued is not null)
  );
end;
$$;


--
-- Name: report_listing(uuid, text[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.report_listing(p_listing_id uuid, p_reasons text[], p_note text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_id   uuid;
begin
  if not exists (
    select 1 from public.listings
    where id = p_listing_id and deleted_at is null
  ) then
    raise exception 'not_found';
  end if;

  if (p_reasons is null or array_length(p_reasons, 1) is null) and v_note is null then
    raise exception 'empty_report';
  end if;

  insert into public.listing_reports (listing_id, reporter_id, reasons, note)
  values (p_listing_id, auth.uid(), coalesce(p_reasons, '{}'), v_note)
  returning id into v_id;

  return v_id;
end;
$$;


--
-- Name: request_boost(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_owner    uuid;
  v_status   public."ListingStatus";
  v_price    numeric;
  v_days     int;
  v_bankname text;
  v_id       uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated';
  end if;
  if p_bank_reference is null or length(trim(p_bank_reference)) < 3 then
    raise exception 'invalid_reference';
  end if;

  select owner_id, status into v_owner, v_status
  from public.listings where id = p_listing_id and deleted_at is null;
  if v_owner is null then
    raise exception 'not_found';
  end if;
  if v_owner <> auth.uid() then
    raise exception 'forbidden';
  end if;
  if v_status <> 'active' then
    raise exception 'listing_not_active';
  end if;

  select price_etb, duration_days into v_price, v_days
  from public.boost_packages where id = p_package_id and is_active;
  if v_price is null then
    raise exception 'invalid_package';
  end if;

  select bank_name into v_bankname
  from public.boost_bank_accounts where id = p_bank_account_id and is_active;
  if v_bankname is null then
    raise exception 'invalid_bank';
  end if;

  -- Block a second pending/active request for the same listing.
  if exists (
    select 1 from public.listing_boost_records
    where listing_id = p_listing_id and status = 'pending'
  ) then
    raise exception 'boost_pending';
  end if;

  insert into public.listing_boost_records (
    listing_id, requested_by_id, amount, duration_days, status,
    package_id, bank_account_id, bank_name, bank_reference, payment_channel, created_at
  ) values (
    p_listing_id, auth.uid(), v_price, v_days, 'pending',
    p_package_id, p_bank_account_id, v_bankname, trim(p_bank_reference), 'bank_transfer', now()
  )
  returning id into v_id;

  return v_id;
end;
$$;


--
-- Name: request_broker_boost(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_broker_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_status   public."ListingStatus";
  v_price    numeric;
  v_days     int;
  v_bankname text;
  v_id       uuid;
begin
  if p_bank_reference is null or length(trim(p_bank_reference)) < 3 then
    raise exception 'invalid_reference' using errcode = 'P0001';
  end if;

  select status into v_status
  from public.listings where id = p_listing_id and local_broker_id = b and deleted_at is null;
  if v_status is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;
  if v_status <> 'active' then raise exception 'listing_not_active' using errcode = 'P0001'; end if;

  select price_etb, duration_days into v_price, v_days
  from public.boost_packages where id = p_package_id and is_active;
  if v_price is null then raise exception 'invalid_package' using errcode = 'P0001'; end if;

  select bank_name into v_bankname
  from public.boost_bank_accounts where id = p_bank_account_id and is_active;
  if v_bankname is null then raise exception 'invalid_bank' using errcode = 'P0001'; end if;

  -- Block a second pending request for the same listing.
  if exists (
    select 1 from public.listing_boost_records
    where listing_id = p_listing_id and status = 'pending'
  ) then
    raise exception 'boost_pending' using errcode = 'P0001';
  end if;

  insert into public.listing_boost_records (
    listing_id, requested_by_id, amount, duration_days, status,
    package_id, bank_account_id, bank_name, bank_reference, payment_channel, created_at
  ) values (
    p_listing_id, b, v_price, v_days, 'pending',
    p_package_id, p_bank_account_id, v_bankname, trim(p_bank_reference), 'bank_transfer', now()
  )
  returning id into v_id;

  return v_id;
end $$;


--
-- Name: request_showing(uuid, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_showing(p_listing_id uuid, p_preferred_date date) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid        uuid := auth.uid();
  v_exists     boolean;
  v_showing_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  select true into v_exists from public.listings
   where id = p_listing_id and is_public = true and status = 'active' and deleted_at is null;
  if v_exists is null then raise exception 'listing_not_found' using errcode = 'P0002'; end if;

  insert into public.showing_requests (
    listing_id, client_id, status, scheduled_at, last_client_interaction_at, created_at, updated_at
  ) values (
    p_listing_id, v_uid, 'requested', p_preferred_date::timestamptz, now(), now(), now()
  )
  returning id into v_showing_id;

  return jsonb_build_object('showing_id', v_showing_id, 'status', 'requested', 'owner_confirmed', false);
end;
$$;


--
-- Name: reschedule_broker_showing(uuid, date, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_scheduler();
  s timestamptz; e timestamptz; v_slot uuid; v_client uuid; v_title text;
begin
  if not public._can_reschedule(b) then raise exception 'not_premium' using errcode='P0001'; end if;
  select start_at, end_at into s, e from public._slot_bounds(p_date, p_slot_index);

  select cs.id into v_slot from public.calendar_slots cs
   where cs.showing_request_id = p_showing_id and cs.owner_id = b;
  if v_slot is null then raise exception 'showing_not_found' using errcode='P0002'; end if;

  if exists (select 1 from public.calendar_slots where owner_id=b and start_at=s and id <> v_slot) then
    raise exception 'slot_taken' using errcode='P0003';
  end if;

  update public.calendar_slots set start_at = s, end_at = e, updated_at = now() where id = v_slot;
  update public.showing_requests
     set scheduled_at = s, updated_at = now(),
         bypass_note = coalesce(bypass_note,'')
   where id = p_showing_id
   returning client_id into v_client;

  select l.title into v_title from public.showing_requests sr join public.listings l on l.id = sr.listing_id where sr.id = p_showing_id;

  if v_client is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (v_client, 'showing_rescheduled', jsonb_build_object('showing_id', p_showing_id),
            'Showing rescheduled',
            'Your showing for ' || coalesce(v_title,'the property') || ' has been moved to ' || to_char(s, 'Mon DD, HH24:MI') || '.',
            null);
  end if;

  return jsonb_build_object('ok', true);
end $$;


--
-- Name: resolve_offer_advisor(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_offer_advisor(p_listing_id uuid, p_tenant_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with target as (
    select l.sub_city_id, sc.city_id
    from public.listings l
    join public.sub_cities sc on sc.id = l.sub_city_id
    where l.id = p_listing_id
  ),
  -- This tenant's customer identity, if one exists. Two ways in, mirroring how
  -- resolveCustomerIdentity() links things on the TypeScript side:
  --   • profile_id — set the first time this person was resolved while signed in;
  --     this is the guest→authenticated bridge, and the whole reason a guest-era
  --     lead is reachable from a Profile created later.
  --   • a contact point equal to profiles.phone_number — catches the identity
  --     created from the GUEST side (captured on a call) before the bridge was ever
  --     set. Safe to compare directly because contact-point values and
  --     profiles.phone_number are written by the same normalizer.
  my_identity as (
    select ci.id
      from public.customer_identities ci
     where p_tenant_id is not null
       and ci.profile_id = p_tenant_id
    union
    select cp.customer_identity_id as id
      from public.customer_contact_points cp
      join public.profiles pr2 on pr2.id = p_tenant_id
     where p_tenant_id is not null
       and pr2.phone_number is not null
       and cp.value = pr2.phone_number
  ),
  -- Tier 0 — C2.3. Null p_tenant_id short-circuits every arm to no rows
  -- (pre-C2.3 behaviour). Gated on the incumbent still being active, so a
  -- blocked/revoked advisor is never handed new work, and accepting a
  -- call_center_agent incumbent because pre-split cases are legitimately
  -- agent-owned — continuity is about the person, not the role label.
  incumbent as (
    select pr.id
    from public.profiles pr
    where p_tenant_id is not null
      and pr.assignment_status::text = 'active'
      and pr.role::text in ('advisor', 'call_center_agent')
      and (
        -- (1) by tenant id — a lead of theirs this advisor owns.
        exists (
          select 1 from public.leads l2
           where l2.authenticated_prospect_id = p_tenant_id
             and l2.owning_advisor_id = pr.id
             and l2.status::text not in ('converted', 'archived')
        )
        -- (2) by tenant id — another of their open offers.
        or exists (
          select 1 from public.offers o2
           where o2.tenant_id = p_tenant_id
             and o2.assigned_advisor_id = pr.id
             and o2.status::text in ('awaiting_owner', 'awaiting_tenant')
        )
        -- (3) NEW, by identity — a lead this advisor owns that belongs to this
        -- customer's identity even though it carries no authenticated_prospect_id.
        -- This is the guest-era case (1) structurally cannot see.
        or exists (
          select 1 from public.leads l3
           where l3.customer_identity_id in (select id from my_identity)
             and l3.owning_advisor_id = pr.id
             and l3.status::text not in ('converted', 'archived')
        )
        -- (4) NEW, by identity — an open offer from ANOTHER Profile linked to the
        -- same identity. Rare but real: a customer who re-registered on a second
        -- account still has one advisor.
        or exists (
          select 1 from public.offers o3
            join public.customer_identities ci3 on ci3.profile_id = o3.tenant_id
           where ci3.id in (select id from my_identity)
             and o3.assigned_advisor_id = pr.id
             and o3.status::text in ('awaiting_owner', 'awaiting_tenant')
        )
      )
  ),
  active_advisors as (
    select p.id, ap.assigned_sub_city_id, sc.city_id
    from public.profiles p
    join public.advisor_profiles ap on ap.id = p.id
    join public.sub_cities sc on sc.id = ap.assigned_sub_city_id
    where p.role = 'advisor'
      and p.assignment_status::text = 'active'
  ),
  legacy_agents as (
    select p.id
    from public.profiles p
    where p.role::text = 'call_center_agent'
      and p.assignment_status::text = 'active'
  ),
  candidates as (
    select id, 0 as tier from incumbent
    union all
    select a.id, 1 from active_advisors a
      where a.assigned_sub_city_id = (select sub_city_id from target)
    union all
    select a.id, 2 from active_advisors a
      where a.city_id = (select city_id from target)
    union all
    select a.id, 3 from active_advisors a
    union all
    select la.id, 4 from legacy_agents la
      where not exists (select 1 from active_advisors)
  )
  select c.id
  from candidates c
  left join (
    select assigned_advisor_id, count(*)::int as load
    from public.offers
    where status in ('awaiting_owner', 'awaiting_tenant')
    group by assigned_advisor_id
  ) ld on ld.assigned_advisor_id = c.id
  order by c.tier asc, coalesce(ld.load, 0) asc, random()
  limit 1;
$$;


--
-- Name: respond_offer(uuid, text, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.respond_offer(p_offer_id uuid, p_action text, p_counter_amount numeric DEFAULT NULL::numeric) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid            uuid := auth.uid();
  v_listing_id     uuid;
  v_tenant_id      uuid;
  v_status         public."OfferStatus";
  v_last_actor     public."OfferActorRole";
  v_owner          uuid;
  v_broker         uuid;
  v_responder      uuid;
  v_price          numeric;
  v_single         boolean;
  v_awaited        public."OfferActorRole";
  v_role           public."OfferActorRole";
  v_recipient      uuid;
  v_new_status     public."OfferStatus";
  v_actor_name     text;
  v_counter_rounds int;
  v_max_counter_rounds constant int := 10;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.last_actor_role,
         l.owner_id, l.local_broker_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status, v_last_actor,
         v_owner, v_broker, v_price, v_single
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  v_responder := coalesce(v_broker, v_owner);
  if v_uid = v_tenant_id then v_role := 'tenant';
  elsif v_uid = v_responder then v_role := 'owner';
  else raise exception 'forbidden';
  end if;

  -- §4 ghost (A1): the party the ladder is awaiting. For a `ghost` offer the
  -- awaiting direction is frozen, but last_actor_role encodes it losslessly (the
  -- waiting party is the last actor ⇒ the AWAITED party is the opposite). Same
  -- derivation as respond_offer_on_behalf — see the PARITY CONTRACT above.
  if v_status = 'awaiting_owner' then
    v_awaited := 'owner';
  elsif v_status = 'awaiting_tenant' then
    v_awaited := 'tenant';
  elsif v_status = 'ghost' then
    v_awaited := case when v_last_actor = 'tenant' then 'owner'::public."OfferActorRole"
                                                   else 'tenant'::public."OfferActorRole" end;
  else
    raise exception 'offer_closed';
  end if;
  if v_role <> v_awaited then raise exception 'not_your_turn'; end if;

  v_recipient := case when v_role = 'tenant' then v_responder else v_tenant_id end;

  if p_action = 'counter' then
    if p_counter_amount is null or p_counter_amount <= 0 then raise exception 'invalid_amount'; end if;
    if p_counter_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
    if p_counter_amount > v_price * 5 then raise exception 'invalid_amount'; end if;

    select count(*) into v_counter_rounds
      from public.offer_events where offer_id = p_offer_id and type = 'counter';
    if v_counter_rounds >= v_max_counter_rounds then
      raise exception 'counter_limit_reached';
    end if;

    v_new_status := case when v_role = 'tenant' then 'awaiting_owner' else 'awaiting_tenant' end;
    update public.offers
       set current_amount = p_counter_amount, status = v_new_status, last_actor_role = v_role,
           ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
      values (p_offer_id, v_uid, v_role, 'counter', p_counter_amount);

  elsif p_action = 'accept' then
    -- Tier 1 (§6): accepting does NOT auto-decline rivals and does NOT hard-lock.
    -- Multiple offers may be accepted in parallel on a single-unit listing; the
    -- hard `reserved` lock is taken later, at the first tenant's signature. There
    -- is no longer a "one accepted per single-unit" guard here (index dropped).
    v_new_status := 'accepted';
    update public.offers
       set status = 'accepted', last_actor_role = v_role, is_single_unit = v_single,
           ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type)
      values (p_offer_id, v_uid, v_role, 'accept');

    -- Single-unit listing: move to Tier-1 soft reserve (`under_offer`) so it reads
    -- as "showings in progress", but stays discoverable and open to new offers.
    -- No-op if it is already under_offer (a rival was accepted first).
    if v_single then
      update public.listings
         set status = 'under_offer', updated_at = now()
       where id = v_listing_id and status = 'active';
    end if;

    -- §3 Path B (Phase 6): auto-create + attach the warm Lead (high-value only).
    perform public._attach_or_create_offer_lead(p_offer_id);

  elsif p_action = 'decline' then
    v_new_status := 'declined';
    update public.offers
       set status = 'declined', last_actor_role = v_role, ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type)
      values (p_offer_id, v_uid, v_role, 'decline');

  else
    raise exception 'invalid_action';
  end if;

  select full_name into v_actor_name from public.profiles where id = v_uid;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_' || p_action,
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing_id, 'amount', p_counter_amount),
      case p_action when 'accept' then 'Offer accepted'
                    when 'decline' then 'Offer declined'
                    else 'New counter-offer' end,
      case p_action
        when 'counter' then coalesce(v_actor_name, 'The other party') || ' countered at '
                            || to_char(p_counter_amount, 'FM999,999,999') || ' ETB'
        when 'accept'  then coalesce(v_actor_name, 'The other party') || ' accepted the offer'
        else                coalesce(v_actor_name, 'The other party') || ' declined the offer'
      end,
      '/offers/' || p_offer_id
    );

  return jsonb_build_object('status', v_new_status::text, 'recipient_id', v_recipient);
end;
$$;


--
-- Name: respond_offer_on_behalf(uuid, text, text, numeric, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.respond_offer_on_behalf(p_offer_id uuid, p_on_behalf_of text, p_action text, p_counter_amount numeric DEFAULT NULL::numeric, p_call_outcome text DEFAULT NULL::text, p_verbal_consent text DEFAULT NULL::text, p_call_reference text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_agent          uuid := public._require_call_center_agent();
  v_agent_role     text;
  v_listing_id     uuid;
  v_tenant_id      uuid;
  v_status         public."OfferStatus";
  v_last_actor     public."OfferActorRole";
  v_owner          uuid;
  v_broker         uuid;
  v_responder      uuid;
  v_advisor        uuid;
  v_price          numeric;
  v_single         boolean;
  v_awaited        public."OfferActorRole";
  v_role           public."OfferActorRole";
  v_actor_id       uuid;
  v_recipient      uuid;
  v_new_status     public."OfferStatus";
  v_actor_name     text;
  v_counter_rounds int;
  v_max_counter_rounds constant int := 10;
  v_action_type    public."CallCenterActionType";
  v_call_record    uuid;
begin
  if p_on_behalf_of not in ('tenant', 'owner') then raise exception 'invalid_party'; end if;
  if p_verbal_consent is null or btrim(p_verbal_consent) = '' then raise exception 'consent_required'; end if;
  if p_call_outcome is null or p_call_outcome not in
     ('reached_declined', 'reached_continuing', 'unreachable_documented') then
    raise exception 'invalid_call_outcome';
  end if;

  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.last_actor_role, ofr.assigned_advisor_id,
         l.owner_id, l.local_broker_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status, v_last_actor, v_advisor,
         v_owner, v_broker, v_price, v_single
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  -- Scoping (widened): only advised offers are advisor-scoped. Below-threshold
  -- offers (no advisor) are resolvable by any active call_center_agent.
  select role::text into v_agent_role from public.profiles where id = v_agent;
  if v_advisor is not null and v_agent_role = 'call_center_agent' and v_advisor <> v_agent then
    raise exception 'not_your_offer';
  end if;

  v_responder := coalesce(v_broker, v_owner);

  -- The party the ladder is awaiting. For a `ghost` offer the direction is frozen
  -- in last_actor_role (waiting party = last actor ⇒ awaited = opposite).
  if v_status = 'awaiting_owner' then
    v_awaited := 'owner';
  elsif v_status = 'awaiting_tenant' then
    v_awaited := 'tenant';
  elsif v_status = 'ghost' then
    v_awaited := case when v_last_actor = 'tenant' then 'owner'::public."OfferActorRole"
                                                   else 'tenant'::public."OfferActorRole" end;
  else
    raise exception 'offer_closed';
  end if;
  if p_on_behalf_of <> v_awaited::text then raise exception 'not_your_turn'; end if;
  v_role := v_awaited;

  if v_role = 'tenant' then
    v_actor_id := v_tenant_id;
    v_recipient := v_responder;
  else
    v_actor_id := v_responder;
    v_recipient := v_tenant_id;
  end if;

  if p_action = 'counter' then
    v_action_type := 'offer_counter';
    if p_counter_amount is null or p_counter_amount <= 0 then raise exception 'invalid_amount'; end if;
    if p_counter_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
    if p_counter_amount > v_price * 5 then raise exception 'invalid_amount'; end if;

    select count(*) into v_counter_rounds
      from public.offer_events where offer_id = p_offer_id and type = 'counter';
    if v_counter_rounds >= v_max_counter_rounds then
      raise exception 'counter_limit_reached';
    end if;
  elsif p_action = 'accept' then
    v_action_type := 'offer_accept';
  elsif p_action = 'decline' then
    v_action_type := 'offer_decline';
  else
    raise exception 'invalid_action';
  end if;

  -- Audit FIRST: the call record whose id the offer_events row references.
  insert into public.call_center_on_behalf_actions (
    agent_id, offer_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) values (
    v_agent, p_offer_id, v_action_type, p_on_behalf_of::public."CallCenterOnBehalfParty",
    case when p_action = 'counter' then p_counter_amount else null end,
    p_call_outcome::public."CallCenterActionOutcome", btrim(p_verbal_consent), nullif(btrim(p_call_reference), '')
  ) returning id into v_call_record;

  if p_action = 'counter' then
    v_new_status := case when v_role = 'tenant' then 'awaiting_owner' else 'awaiting_tenant' end;
    update public.offers
       set current_amount = p_counter_amount, status = v_new_status, last_actor_role = v_role,
           ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'counter', p_counter_amount, 'call_center', v_agent, v_call_record);

  elsif p_action = 'accept' then
    v_new_status := 'accepted';
    update public.offers
       set status = 'accepted', last_actor_role = v_role, is_single_unit = v_single,
           ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'accept', 'call_center', v_agent, v_call_record);

    if v_single then
      update public.listings
         set status = 'under_offer', updated_at = now()
       where id = v_listing_id and status = 'active';
    end if;

    -- §3 Path B (Phase 6): auto-create + attach the warm Lead (high-value only).
    perform public._attach_or_create_offer_lead(p_offer_id);

  else -- decline
    v_new_status := 'declined';
    update public.offers
       set status = 'declined', last_actor_role = v_role, ghost_at = null, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant', 'ghost');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, actor_type, on_behalf_agent_id, call_record_id)
      values (p_offer_id, v_actor_id, v_role, 'decline', 'call_center', v_agent, v_call_record);
  end if;

  select full_name into v_actor_name from public.profiles where id = v_actor_id;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_' || p_action,
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing_id, 'amount', p_counter_amount),
      case p_action when 'accept' then 'Offer accepted'
                    when 'decline' then 'Offer declined'
                    else 'New counter-offer' end,
      case p_action
        when 'counter' then coalesce(v_actor_name, 'The other party') || ' countered at '
                            || to_char(p_counter_amount, 'FM999,999,999') || ' ETB'
        when 'accept'  then coalesce(v_actor_name, 'The other party') || ' accepted the offer'
        else                coalesce(v_actor_name, 'The other party') || ' declined the offer'
      end,
      '/offers/' || p_offer_id
    );

  return jsonb_build_object('status', v_new_status::text, 'recipient_id', v_recipient, 'call_record_id', v_call_record);
end;
$$;


--
-- Name: save_agreement_draft(text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_agreement_draft(p_client_draft_id text, p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_actor uuid := public._require_scheduler();
  v_role text;
  v_existing record;
  v_agreement uuid;
  v_filled boolean;
  v_device_at timestamptz := coalesce((p_payload->>'device_filled_at')::timestamptz, now());
  v_listing_id uuid := (p_payload->>'listing_id')::uuid;
begin
  select role into v_role from public.profiles where id = v_actor;
  if v_listing_id is null then raise exception 'invalid_input' using errcode = 'P0001'; end if;

  v_filled := (p_payload->>'owner_name') is not null and (p_payload->>'owner_phone') is not null
    and (p_payload->>'tenant_name') is not null and (p_payload->>'tenant_phone') is not null
    and (p_payload->>'agreed_amount') is not null;

  select * into v_existing from public.agreements where client_draft_id = p_client_draft_id;

  if v_existing is null then
    insert into public.agreements (
      client_draft_id, listing_id, showing_request_id, lead_id, filled_by_id,
      owner_name, owner_phone, tenant_name, tenant_phone, agreed_amount,
      lease_period_months, other_terms, device_filled_at, fill_lat, fill_lng,
      status, updated_at
    ) values (
      p_client_draft_id, v_listing_id,
      nullif(p_payload->>'showing_request_id','')::uuid, nullif(p_payload->>'lead_id','')::uuid,
      v_actor,
      p_payload->>'owner_name', p_payload->>'owner_phone', p_payload->>'tenant_name', p_payload->>'tenant_phone',
      nullif(p_payload->>'agreed_amount','')::numeric,
      nullif(p_payload->>'lease_period_months','')::int, p_payload->>'other_terms',
      v_device_at, nullif(p_payload->>'fill_lat','')::numeric, nullif(p_payload->>'fill_lng','')::numeric,
      case when v_filled then 'filled' else 'draft' end, now()
    ) returning id into v_agreement;

    insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
      values (v_agreement, v_actor, v_role::public."UserRole", 'drafted', v_device_at);
    if v_filled then
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'filled', v_device_at);
      -- Discrete, timestamped anti-leakage boundary event (Objective 3).
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'contact_exchanged', v_device_at);
    end if;
  else
    v_agreement := v_existing.id;
    update public.agreements set
      listing_id = v_listing_id,
      showing_request_id = coalesce(nullif(p_payload->>'showing_request_id','')::uuid, showing_request_id),
      lead_id = coalesce(nullif(p_payload->>'lead_id','')::uuid, lead_id),
      owner_name = coalesce(p_payload->>'owner_name', owner_name),
      owner_phone = coalesce(p_payload->>'owner_phone', owner_phone),
      tenant_name = coalesce(p_payload->>'tenant_name', tenant_name),
      tenant_phone = coalesce(p_payload->>'tenant_phone', tenant_phone),
      agreed_amount = coalesce(nullif(p_payload->>'agreed_amount','')::numeric, agreed_amount),
      lease_period_months = coalesce(nullif(p_payload->>'lease_period_months','')::int, lease_period_months),
      other_terms = coalesce(p_payload->>'other_terms', other_terms),
      device_filled_at = v_device_at,
      fill_lat = coalesce(nullif(p_payload->>'fill_lat','')::numeric, fill_lat),
      fill_lng = coalesce(nullif(p_payload->>'fill_lng','')::numeric, fill_lng),
      -- Never regress status — a later sync of an earlier draft edit must not
      -- undo tenant_signed/owner_signed/photo_uploaded already recorded.
      status = case when v_filled and status = 'draft' then 'filled'::public."AgreementStatus" else status end,
      updated_at = now()
    where id = v_existing.id;

    if v_filled and v_existing.status = 'draft' then
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'filled', v_device_at);
      insert into public.agreement_events (agreement_id, actor_id, actor_role, type, occurred_at)
        values (v_agreement, v_actor, v_role::public."UserRole", 'contact_exchanged', v_device_at);
    end if;
  end if;

  return jsonb_build_object('id', v_agreement, 'status',
    (select status from public.agreements where id = v_agreement));
end $$;


--
-- Name: set_broker_listing_status(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_broker_listing_status(p_id uuid, p_status text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_new text;
  v_public boolean;
begin
  if p_status = 'reactivate' then
    v_new := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
    v_public := (v_new = 'active');
  elsif p_status in ('rented_outside_platform','sold_outside_platform','temporarily_closed') then
    v_new := p_status;
    v_public := false;
  else
    raise exception 'invalid_input' using errcode='P0001';
  end if;

  update public.listings
     set status = v_new::public."ListingStatus", is_public = v_public, updated_at = now(),
         activated_at = case when v_public and activated_at is null then now() else activated_at end
   where id = p_id and local_broker_id = b and deleted_at is null
     and status not in ('closed');  -- admin-suspended listings can't be self-changed
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return jsonb_build_object('id', p_id, 'status', v_new);
end $$;


--
-- Name: set_listing_high_value(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_listing_high_value() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  thr numeric;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.status::text = 'active')
     OR (TG_OP = 'UPDATE' AND NEW.status::text = 'active' AND OLD.status IS DISTINCT FROM NEW.status) THEN
    SELECT anti_leakage_threshold_etb INTO thr
      FROM public.system_configuration
      ORDER BY created_at DESC
      LIMIT 1;
    NEW.is_high_value := (NEW.price >= COALESCE(thr, 30000));
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: start_broker_showing(uuid, numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b         uuid := public._require_scheduler();
  v_sr      record;
  v_started timestamptz;
  v_client  uuid;
  v_code    text;
  v_title   text;
  v_fresh   boolean := false;
  v_located boolean;
begin
  select sr.id, sr.status, sr.started_at, sr.start_lat, sr.client_id, sr.verification_code
    into v_sr
    from public.showing_requests sr
   where sr.id = p_showing_id
     and (sr.assigned_rep_id = b or sr.assigned_broker_id = b);

  if v_sr.id is null then raise exception 'showing_not_found' using errcode = 'P0002'; end if;
  if v_sr.status in ('completed','cancelled') then
    raise exception 'already_finished' using errcode = 'P0001';
  end if;

  if v_sr.status = 'in_progress' then
    v_started := v_sr.started_at;
    v_client  := v_sr.client_id;
    v_code    := v_sr.verification_code;
    v_located := v_sr.start_lat is not null;
  else
    v_fresh   := true;
    v_started := now();

    update public.showing_requests
       set status     = 'in_progress',
           started_at = v_started,
           start_lat  = p_lat,
           start_lng  = p_lng,
           updated_at = now()
     where id = p_showing_id
     returning client_id, verification_code into v_client, v_code;

    v_located := p_lat is not null;

    insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    values (
      'showing_started', 'showing_request', p_showing_id, b,
      jsonb_build_object('status','in_progress','started_at',v_started,'lat',p_lat,'lng',p_lng)
    );
  end if;

  select l.title into v_title
    from public.listings l
    join public.showing_requests sr on sr.listing_id = l.id
   where sr.id = p_showing_id;

  if v_client is not null then
    insert into public.in_app_notifications
      (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_client,
      'showing_started',
      jsonb_build_object('showing_id', p_showing_id, 'code', coalesce(v_code,'')),
      'Your representative has arrived',
      'Your Gezalink representative is at "' || coalesce(v_title,'the property') || '". '
        || case
             when v_code is not null
             then 'Show them your code: ' || v_code || '.'
             else 'Have your showing code ready.'
           end,
      '/applications'
    );
  end if;

  return jsonb_build_object('started_at', v_started, 'located', v_located, 'fresh', v_fresh);
end $$;


--
-- Name: submit_broker_application(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_broker_application(p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v uuid := auth.uid();
  v_phone text := regexp_replace(coalesce(p_payload->>'phone', ''), '\s', '', 'g');
  v_subcity uuid := (p_payload->>'subcity_id')::uuid;
  v_id uuid;
  v_dup int;
begin
  if length(coalesce(p_payload->>'full_name','')) = 0
     or length(v_phone) = 0 or v_subcity is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  select count(*) into v_dup from public.broker_applications
   where phone = v_phone and status = 'pending';
  if v_dup > 0 then raise exception 'duplicate_application' using errcode = 'P0002'; end if;

  insert into public.broker_applications (
    applicant_id, phone, sub_city_id, status,
    full_name, email, company_name, years_experience,
    national_id_number, business_license_no,
    national_id_url, profile_photo_url, business_license_url, additional_docs,
    note
  ) values (
    v, v_phone, v_subcity, 'pending',
    p_payload->>'full_name', p_payload->>'email', p_payload->>'company_name',
    p_payload->>'years_experience', p_payload->>'national_id_number',
    p_payload->>'business_license_no', p_payload->>'national_id_url',
    p_payload->>'profile_photo_url', p_payload->>'business_license_url',
    coalesce(p_payload->'additional_doc_urls', '[]'::jsonb),
    coalesce(p_payload->>'company_name','')
  )
  returning id into v_id;

  return jsonb_build_object(
    'application_id', v_id,
    'reference', 'KL-' || to_char(now(), 'YYYY') || '-' ||
                 lpad((abs(hashtext(v_id::text)) % 100000)::text, 5, '0')
  );
end $$;


--
-- Name: submit_lead(uuid, text, text, text, text, boolean, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_lead(p_listing_id uuid, p_name text, p_contact text, p_email text DEFAULT NULL::text, p_message text DEFAULT NULL::text, p_allow_direct_call boolean DEFAULT false, p_tc_accepted boolean DEFAULT false, p_device_id text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_sub_city    uuid;
  v_owner_phone text;
  v_admin_id    uuid;
  v_admin_phone text;
  v_lead_id     uuid;
  v_contact     text := regexp_replace(coalesce(p_contact, ''), '\s', '', 'g');
  v_ip          text;
  v_count       integer;
begin
  if p_tc_accepted is not true then
    raise exception 'tc_required' using errcode = 'P0001';
  end if;
  if length(coalesce(p_name, '')) = 0 or length(v_contact) = 0 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- Client IP from the PostgREST request GUC (null when called outside PostgREST).
  begin
    v_ip := nullif(btrim(split_part(
      coalesce((current_setting('request.headers', true))::json ->> 'x-forwarded-for', ''), ',', 1)), '');
  exception when others then
    v_ip := null;
  end;

  -- Velocity caps over the last hour.
  select count(*) into v_count from public.lead_submission_log
    where phone = v_contact and created_at > now() - interval '1 hour';
  if v_count >= 5 then raise exception 'rate_limited' using errcode = 'P0003'; end if;

  if p_device_id is not null then
    select count(*) into v_count from public.lead_submission_log
      where device_id = p_device_id and created_at > now() - interval '1 hour';
    if v_count >= 8 then raise exception 'rate_limited' using errcode = 'P0003'; end if;
  end if;

  if v_ip is not null then
    select count(*) into v_count from public.lead_submission_log
      where ip = v_ip and created_at > now() - interval '1 hour';
    if v_count >= 30 then raise exception 'rate_limited' using errcode = 'P0003'; end if;
  end if;

  -- Listing must be publicly visible.
  select l.sub_city_id, o.phone_number
    into v_sub_city, v_owner_phone
    from public.listings l
    left join public.profiles o on o.id = l.owner_id
   where l.id = p_listing_id
     and l.is_public = true and l.status = 'active' and l.deleted_at is null;
  if v_sub_city is null then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;

  -- Route to the sub-city's admin, else any active admin.
  select id, subcity_phone_number into v_admin_id, v_admin_phone
    from public.subcity_admin_profiles
   where assigned_sub_city_id = v_sub_city and is_active
   order by created_at limit 1;
  if v_admin_id is null then
    select id, subcity_phone_number into v_admin_id, v_admin_phone
      from public.subcity_admin_profiles where is_active order by created_at limit 1;
  end if;
  if v_admin_id is null then
    raise exception 'no_route' using errcode = 'P0004';
  end if;

  -- Dedupe: reuse a recent lead for the same listing + contact.
  select id into v_lead_id
    from public.leads
   where listing_id = p_listing_id and prospect_contact = v_contact
     and created_at > now() - interval '1 hour'
   order by created_at desc limit 1;

  if v_lead_id is null then
    insert into public.leads (
      listing_id, prospect_name, prospect_contact, prospect_email, message,
      allow_direct_call, authenticated_prospect_id, assigned_subcity_admin_id,
      status, unlocked_at, sla_due_at, tc_accepted_at, created_at
    ) values (
      p_listing_id, p_name, v_contact, nullif(p_email, ''), coalesce(p_message, ''),
      coalesce(p_allow_direct_call, false), auth.uid(), v_admin_id,
      'unlocked', now(), now() + interval '2 hours', now(), now()
    )
    returning id into v_lead_id;
  end if;

  -- Record the attempt for velocity accounting.
  insert into public.lead_submission_log (ip, device_id, phone, listing_id)
  values (v_ip, p_device_id, v_contact, p_listing_id);

  return jsonb_build_object(
    'lead_id', v_lead_id,
    'routing_phone', coalesce(nullif(v_admin_phone, ''), v_owner_phone),
    'routed_to', case when nullif(v_admin_phone, '') is not null then 'subcity' else 'owner' end
  );
end;
$$;


--
-- Name: submit_offer(uuid, numeric, integer, date, integer, text, boolean, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_offer(p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid         uuid := auth.uid();
  v_price       numeric;
  v_owner       uuid;
  v_broker      uuid;
  v_recipient   uuid;
  v_single      boolean;
  v_high_value  boolean;
  v_advisor_id  uuid;
  v_offer_id    uuid;
  v_tenant_name text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  -- Tier 1: a listing under offer still takes new offers (rivals negotiate in
  -- parallel until one tenant signs). Only the hard `reserved` lock blocks new offers.
  select price, owner_id, local_broker_id, is_single_unit, is_high_value
    into v_price, v_owner, v_broker, v_single, v_high_value
    from public.listings
   where id = p_listing_id and is_public = true
     and status in ('active', 'under_offer') and deleted_at is null;
  if v_price is null then raise exception 'listing_not_found'; end if;

  v_recipient := coalesce(v_broker, v_owner);
  if v_recipient = v_uid then raise exception 'own_listing'; end if;

  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if p_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
  if p_amount > v_price * 5 then raise exception 'invalid_amount'; end if;
  if p_occupant_count is null or p_occupant_count < 1 or p_occupant_count > 50 then
    raise exception 'invalid_occupants';
  end if;
  if p_move_in_date is null or p_move_in_date < current_date then
    raise exception 'invalid_move_in_date';
  end if;
  if p_move_in_end is not null and p_move_in_end < p_move_in_date then
    raise exception 'invalid_move_in_date';
  end if;

  if exists (
    select 1 from public.offers
     where listing_id = p_listing_id and tenant_id = v_uid
       and status in ('awaiting_owner', 'awaiting_tenant')
  ) then
    raise exception 'offer_exists';
  end if;

  -- Managed marketplace: assign the buyer's advisor up front so they never see
  -- a "waiting" void. Below-threshold listings leave this null (owner-direct).
  -- v_uid is passed so a returning buyer keeps the advisor already working their
  -- case (C2.3) instead of being handed a second one.
  if v_high_value then
    v_advisor_id := public.resolve_offer_advisor(p_listing_id, v_uid);
  end if;

  begin
    insert into public.offers (
      listing_id, tenant_id, occupant_count, move_in_date, move_in_end_date, lease_duration_months,
      occupant_type, has_pets, initial_amount, current_amount, status, last_actor_role,
      is_single_unit, assigned_advisor_id, updated_at
    ) values (
      p_listing_id, v_uid, p_occupant_count, p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
      p_amount, p_amount, 'awaiting_owner', 'tenant',
      coalesce(v_single, true), v_advisor_id, now()
    ) returning id into v_offer_id;
  exception when unique_violation then
    raise exception 'offer_exists';
  end;

  insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
    values (v_offer_id, v_uid, 'tenant', 'offer', p_amount);

  select full_name into v_tenant_name from public.profiles where id = v_uid;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_received',
      jsonb_build_object('offer_id', v_offer_id, 'listing_id', p_listing_id, 'amount', p_amount),
      'New offer received',
      coalesce(v_tenant_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
      '/offers/' || v_offer_id
    );

  -- ...and the assigned advisor (they represent the buyer + chase the owner).
  if v_advisor_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        v_advisor_id, 'offer_assigned',
        jsonb_build_object('offer_id', v_offer_id, 'listing_id', p_listing_id, 'amount', p_amount),
        'New offer to advise',
        coalesce(v_tenant_name, 'A buyer') || ' submitted an offer — follow up with the owner.',
        '/offers/' || v_offer_id
      );
  end if;

  return v_offer_id;
end;
$$;


--
-- Name: submit_offer_on_behalf(uuid, numeric, integer, date, text, integer, text, boolean, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_offer_on_behalf(p_lead_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date, p_call_reference text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_agent       uuid := public._require_call_center_agent();
  v_listing_id  uuid;
  v_tenant_id   uuid;
  v_lead_status public."LeadStatus";
  v_price       numeric;
  v_owner       uuid;
  v_broker      uuid;
  v_single      boolean;
  v_high_value  boolean;
  v_advisor_id  uuid;
  v_recipient   uuid;
  v_offer_id    uuid;
  v_call_record uuid;
  v_tenant_name text;
begin
  if p_verbal_consent is null or btrim(p_verbal_consent) = '' then raise exception 'consent_required'; end if;

  -- The lead this offer belongs to (its tenant + listing).
  select listing_id, authenticated_prospect_id, status
    into v_listing_id, v_tenant_id, v_lead_status
    from public.leads where id = p_lead_id;
  if v_listing_id is null then raise exception 'lead_not_found'; end if;
  if v_lead_status in ('converted', 'archived') then raise exception 'lead_closed'; end if;
  if v_tenant_id is null then raise exception 'tenant_not_registered'; end if;

  -- Listing must still be takeable (Tier 1 `under_offer` still accepts new offers;
  -- only the hard `reserved` lock blocks them — same rule as submit_offer).
  select price, owner_id, local_broker_id, is_single_unit, is_high_value
    into v_price, v_owner, v_broker, v_single, v_high_value
    from public.listings
   where id = v_listing_id and status in ('active', 'under_offer') and deleted_at is null;
  if v_price is null then raise exception 'listing_not_available'; end if;

  v_recipient := coalesce(v_broker, v_owner);

  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if p_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
  if p_amount > v_price * 5 then raise exception 'invalid_amount'; end if;
  if p_occupant_count is null or p_occupant_count < 1 or p_occupant_count > 50 then
    raise exception 'invalid_occupants';
  end if;
  if p_move_in_date is null or p_move_in_date < current_date then
    raise exception 'invalid_move_in_date';
  end if;
  if p_move_in_end is not null and p_move_in_end < p_move_in_date then
    raise exception 'invalid_move_in_date';
  end if;

  -- One live offer per (tenant, listing) — mirrors submit_offer's guard.
  if exists (
    select 1 from public.offers
     where listing_id = v_listing_id and tenant_id = v_tenant_id
       and status in ('awaiting_owner', 'awaiting_tenant', 'accepted', 'ghost')
  ) then
    raise exception 'offer_exists';
  end if;

  -- Managed marketplace: assign the buyer's advisor up front, same as
  -- submit_offer — an on-behalf offer is otherwise never picked up by anyone.
  -- v_tenant_id (the represented buyer, NOT the acting agent) drives C2.3.
  if v_high_value then
    v_advisor_id := public.resolve_offer_advisor(v_listing_id, v_tenant_id);
  end if;

  -- Audit FIRST: the call record the offer_events row references (§11).
  insert into public.call_center_on_behalf_actions (
    agent_id, offer_id, action_type, on_behalf_of, counter_amount,
    call_outcome, verbal_consent_note, call_reference
  ) values (
    v_agent, null, 'offer_submit', 'tenant', p_amount,
    'reached_continuing', btrim(p_verbal_consent), nullif(btrim(p_call_reference), '')
  ) returning id into v_call_record;

  insert into public.offers (
    listing_id, tenant_id, lead_id, occupant_count, move_in_date, move_in_end_date,
    lease_duration_months, occupant_type, has_pets, initial_amount, current_amount,
    status, last_actor_role, is_single_unit, assigned_advisor_id, updated_at
  ) values (
    v_listing_id, v_tenant_id, p_lead_id, p_occupant_count, p_move_in_date, p_move_in_end,
    p_lease_duration_months, nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
    p_amount, p_amount, 'awaiting_owner', 'tenant', coalesce(v_single, true), v_advisor_id, now()
  ) returning id into v_offer_id;

  -- Back-link the call record to its offer (parity with the response RPCs, whose
  -- call record carries offer_id from the start).
  update public.call_center_on_behalf_actions set offer_id = v_offer_id where id = v_call_record;

  -- The negotiation-thread round: actor is the represented TENANT (so the thread
  -- reads naturally), tagged call_center with the acting agent + call record.
  insert into public.offer_events (
    offer_id, actor_id, actor_role, type, amount, actor_type, on_behalf_agent_id, call_record_id
  ) values (
    v_offer_id, v_tenant_id, 'tenant', 'offer', p_amount, 'call_center', v_agent, v_call_record
  );

  select full_name into v_tenant_name from public.profiles where id = v_tenant_id;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_received',
      jsonb_build_object('offer_id', v_offer_id, 'listing_id', v_listing_id, 'amount', p_amount),
      'New offer received',
      coalesce(v_tenant_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
      '/offers/' || v_offer_id
    );

  -- ...and the assigned advisor, same as submit_offer.
  if v_advisor_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
      values (
        v_advisor_id, 'offer_assigned',
        jsonb_build_object('offer_id', v_offer_id, 'listing_id', v_listing_id, 'amount', p_amount),
        'New offer to advise',
        coalesce(v_tenant_name, 'A buyer') || ' submitted an offer — follow up with the owner.',
        '/offers/' || v_offer_id
      );
  end if;

  return jsonb_build_object('offer_id', v_offer_id, 'call_record_id', v_call_record);
end;
$$;


--
-- Name: unblock_broker_slot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.unblock_broker_slot(p_slot_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare b uuid := public._require_scheduler();
begin
  delete from public.calendar_slots
   where id = p_slot_id and owner_id = b and slot_type in ('personal_time','company_activity');
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  return jsonb_build_object('ok', true);
end $$;


--
-- Name: update_my_avatar(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_my_avatar(p_avatar_url text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.profiles set avatar_url = p_avatar_url, updated_at = now() where id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$$;


--
-- Name: update_notification_prefs(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_notification_prefs(p_prefs jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v uuid := auth.uid();
begin
  if v is null then raise exception 'unauthorized'; end if;
  update public.profiles
     set notification_prefs = coalesce(notification_prefs, '{}'::jsonb) || jsonb_build_object(
           'push_enabled', coalesce((p_prefs->>'push_enabled')::boolean, true),
           'listings',     coalesce((p_prefs->>'listings')::boolean, true),
           'deals',        coalesce((p_prefs->>'deals')::boolean, true),
           'showings',     coalesce((p_prefs->>'showings')::boolean, true),
           'account',      coalesce((p_prefs->>'account')::boolean, true)
         ),
         updated_at = now()
   where id = v;
  return jsonb_build_object('ok', true);
end $$;


--
-- Name: update_partner_profile(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_partner_profile(p_full_name text DEFAULT NULL::text, p_avatar_url text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update public.profiles set
    full_name = coalesce(nullif(trim(coalesce(p_full_name, '')), ''), full_name),
    avatar_url = coalesce(p_avatar_url, avatar_url),
    updated_at = now()
  where id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;


--
-- Name: upsert_broker_listing(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.upsert_broker_listing(p_id uuid, p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_status text;
  v_public boolean;
  v_source text := case when v_tier = 'premium' then 'premium_broker_sourced' else 'standard_broker_sourced' end;
  v_id uuid := p_id;
  v_imgs jsonb := coalesce(p_payload->'images', '[]'::jsonb);
  v_key text;
  v_i int := 0;
  v_price numeric := (p_payload->>'price')::numeric;
  v_deal_price numeric := nullif(p_payload->>'deal_price', '')::numeric;
  v_deal_expires_at timestamptz := nullif(p_payload->>'deal_expires_at', '')::timestamptz;
  v_nearby_schools text[] := case when p_payload->'nearby_schools' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_schools')) end;
  v_nearby_hospitals text[] := case when p_payload->'nearby_hospitals' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_hospitals')) end;
  v_nearby_markets text[] := case when p_payload->'nearby_markets' is null then null
    else array(select jsonb_array_elements_text(p_payload->'nearby_markets')) end;
  v_prev_deal_price numeric;
  v_prev_deal_expiry timestamptz;
  v_deal_started_at timestamptz;
begin
  -- Standard → Pending Approval; Verified/Premium → Active immediately (pr-broker §7.2).
  v_status := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
  v_public := (v_status = 'active');

  if v_deal_price is not null and (v_deal_price <= 0 or v_deal_price >= v_price) then
    raise exception 'invalid_deal_price' using errcode = 'P0001';
  end if;
  if v_deal_price is not null and v_deal_expires_at is null then
    raise exception 'deal_needs_expiry' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at <= now() then
    raise exception 'deal_expiry_in_past' using errcode = 'P0001';
  end if;
  if v_deal_expires_at is not null and v_deal_expires_at > now() + interval '30 days' then
    raise exception 'deal_duration_too_long' using errcode = 'P0001';
  end if;

  if v_id is null then
    v_deal_started_at := case when v_deal_price is not null then now() else null end;

    insert into public.listings (
      title, description, price, is_negotiable, property_type, purpose, sub_city_id, listing_source,
      owner_id, local_broker_id, status, is_public, activated_at, updated_at, rejection_reason,
      lat, lng, deal_price, deal_expires_at, deal_started_at
    ) values (
      p_payload->>'title', nullif(p_payload->>'description', ''),
      v_price, coalesce((p_payload->>'is_negotiable')::boolean, false), (p_payload->>'property_type')::public."PropertyType",
      (p_payload->>'purpose')::public."ListingPurpose", (p_payload->>'subcity_id')::uuid, v_source::public."ListingSource",
      b, b, v_status::public."ListingStatus", v_public,
      case when v_public then now() else null end, now(), null,
      nullif(p_payload->>'lat', '')::numeric, nullif(p_payload->>'lng', '')::numeric,
      v_deal_price, v_deal_expires_at, v_deal_started_at
    ) returning id into v_id;
  else
    select deal_price, deal_expires_at into v_prev_deal_price, v_prev_deal_expiry
    from public.listings where id = v_id and local_broker_id = b and deleted_at is null;

    -- Reset the deal clock only when the deal is newly set or its terms changed;
    -- an unchanged deal keeps its original deal_started_at.
    v_deal_started_at := case
      when v_deal_price is null then null
      when v_prev_deal_price is distinct from v_deal_price
        or v_prev_deal_expiry is distinct from v_deal_expires_at then now()
      else (select deal_started_at from public.listings where id = v_id)
    end;

    update public.listings set
      title = p_payload->>'title',
      description = nullif(p_payload->>'description', ''),
      price = v_price,
      is_negotiable = coalesce((p_payload->>'is_negotiable')::boolean, false),
      property_type = (p_payload->>'property_type')::public."PropertyType",
      purpose = (p_payload->>'purpose')::public."ListingPurpose",
      sub_city_id = (p_payload->>'subcity_id')::uuid,
      status = v_status::public."ListingStatus",
      is_public = v_public,
      lat = nullif(p_payload->>'lat', '')::numeric,
      lng = nullif(p_payload->>'lng', '')::numeric,
      deal_price = v_deal_price,
      deal_expires_at = v_deal_expires_at,
      deal_started_at = v_deal_started_at,
      -- Keep prior rejection_reason so the SubCity review screen can show a
      -- "Resubmission" badge with context; it is cleared on approval.
      activated_at = case when v_public and activated_at is null then now() else activated_at end,
      updated_at = now()
    where id = v_id and local_broker_id = b and deleted_at is null;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  end if;

  -- property_metadata (1:1 with listing id)
  insert into public.property_metadata (
    id, woreda, bedrooms, bathrooms, kitchens, area_sqm, floor_count,
    nearby_schools, nearby_hospitals, nearby_markets,
    is_furnished, has_parking, has_generator, has_water_tank, has_elevator, has_security_guard, has_balcony_terrace,
    updated_at
  )
  values (
    v_id, p_payload->>'woreda',
    coalesce((p_payload->>'bedrooms')::int, 0), coalesce((p_payload->>'bathrooms')::int, 0),
    nullif(p_payload->>'kitchens', '')::int,
    nullif(p_payload->>'area_sqm','')::numeric, coalesce((p_payload->>'floor')::int, 0),
    v_nearby_schools, v_nearby_hospitals, v_nearby_markets,
    (p_payload->'amenities') ? 'Furnished',
    (p_payload->'amenities') ? 'Parking',
    (p_payload->'amenities') ? 'Generator',
    (p_payload->'amenities') ? 'Water Tank',
    (p_payload->'amenities') ? 'Elevator',
    (p_payload->'amenities') ? 'Security Guard',
    (p_payload->'amenities') ? 'Balcony / Terrace',
    now()
  )
  on conflict (id) do update set
    woreda = excluded.woreda, bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms,
    kitchens = excluded.kitchens,
    area_sqm = excluded.area_sqm, floor_count = excluded.floor_count,
    nearby_schools = excluded.nearby_schools, nearby_hospitals = excluded.nearby_hospitals,
    nearby_markets = excluded.nearby_markets,
    is_furnished = excluded.is_furnished, has_parking = excluded.has_parking,
    has_generator = excluded.has_generator, has_water_tank = excluded.has_water_tank,
    has_elevator = excluded.has_elevator, has_security_guard = excluded.has_security_guard,
    has_balcony_terrace = excluded.has_balcony_terrace,
    updated_at = now();

  -- Replace photos with the submitted ordered set. Scoped to media_type =
  -- 'image' so a video row uploaded via broker_request_video_upload survives
  -- unrelated listing edits.
  delete from public.listing_media where listing_id = v_id and media_type = 'image';
  for v_key in select jsonb_array_elements_text(v_imgs) loop
    insert into public.listing_media (listing_id, storage_url, upload_source, is_primary, sort_order, uploaded_by_id, media_type)
    values (v_id, v_key, 'owner_upload', v_i = 0, v_i, b, 'image');
    v_i := v_i + 1;
  end loop;

  return jsonb_build_object('id', v_id, 'status', v_status);
end $$;


--
-- Name: verify_broker_showing_code(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.verify_broker_showing_code(p_showing_id uuid, p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  b uuid := public._require_scheduler();
  v_sr record;
begin
  select id, status, verification_code, code_verified_at into v_sr
    from public.showing_requests
   where id = p_showing_id and (assigned_rep_id = b or assigned_broker_id = b);
  if v_sr.id is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  if v_sr.code_verified_at is not null then return jsonb_build_object('verified', true); end if;
  if v_sr.status <> 'in_progress' then raise exception 'not_started' using errcode='P0001'; end if;
  if v_sr.verification_code is null then raise exception 'no_code' using errcode='P0001'; end if;
  if v_sr.verification_code <> regexp_replace(coalesce(p_code,''), '\s', '', 'g') then
    raise exception 'code_mismatch' using errcode='P0003';
  end if;

  update public.showing_requests
     set client_confirmed = true, code_verified_at = now(),
         last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value)
    values ('showing_verified', 'showing_request', p_showing_id, b, jsonb_build_object('code_verified', true));

  return jsonb_build_object('verified', true);
end $$;


--
-- Name: withdraw_offer(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.withdraw_offer(p_offer_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid       uuid := auth.uid();
  v_tenant    uuid;
  v_status    public."OfferStatus";
  v_owner     uuid;
  v_listing   uuid;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, ofr.status, ofr.listing_id, l.owner_id
    into v_tenant, v_status, v_listing, v_owner
    from public.offers ofr join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_tenant <> v_uid then raise exception 'forbidden'; end if;
  if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'; end if;

  update public.offers set status = 'withdrawn', updated_at = now() where id = p_offer_id;
  insert into public.offer_events (offer_id, actor_id, actor_role, type)
    values (p_offer_id, v_uid, 'tenant', 'withdraw');
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_owner, 'offer_withdrawn',
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing),
      'Offer withdrawn', 'A tenant withdrew their offer.', '/offers/' || p_offer_id
    );
end;
$$;


--
-- Name: allow_any_operation(text[]); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.allow_any_operation(expected_operations text[]) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  WITH current_operation AS (
    SELECT storage.operation() AS raw_operation
  ),
  normalized AS (
    SELECT CASE
      WHEN raw_operation LIKE 'storage.%' THEN substr(raw_operation, 9)
      ELSE raw_operation
    END AS current_operation
    FROM current_operation
  )
  SELECT EXISTS (
    SELECT 1
    FROM normalized n
    CROSS JOIN LATERAL unnest(expected_operations) AS expected_operation
    WHERE expected_operation IS NOT NULL
      AND expected_operation <> ''
      AND n.current_operation = CASE
        WHEN expected_operation LIKE 'storage.%' THEN substr(expected_operation, 9)
        ELSE expected_operation
      END
  );
$$;


--
-- Name: allow_only_operation(text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.allow_only_operation(expected_operation text) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  WITH current_operation AS (
    SELECT storage.operation() AS raw_operation
  ),
  normalized AS (
    SELECT
      CASE
        WHEN raw_operation LIKE 'storage.%' THEN substr(raw_operation, 9)
        ELSE raw_operation
      END AS current_operation,
      CASE
        WHEN expected_operation LIKE 'storage.%' THEN substr(expected_operation, 9)
        ELSE expected_operation
      END AS requested_operation
    FROM current_operation
  )
  SELECT CASE
    WHEN requested_operation IS NULL OR requested_operation = '' THEN FALSE
    ELSE COALESCE(current_operation = requested_operation, FALSE)
  END
  FROM normalized;
$$;


--
-- Name: can_insert_object(text, text, uuid, jsonb); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.can_insert_object(bucketid text, name text, owner uuid, metadata jsonb) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO "storage"."objects" ("bucket_id", "name", "owner", "metadata") VALUES (bucketid, name, owner, metadata);
  -- hack to rollback the successful insert
  RAISE sqlstate 'PT200' using
  message = 'ROLLBACK',
  detail = 'rollback successful insert';
END
$$;


--
-- Name: enforce_bucket_lifecycle_service_role(); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.enforce_bucket_lifecycle_service_role() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF current_user::text IS DISTINCT FROM TG_ARGV[0]
     AND (
       OLD.lifecycle_configuration IS DISTINCT FROM NEW.lifecycle_configuration
       OR OLD.lifecycle_configuration_generation IS DISTINCT FROM NEW.lifecycle_configuration_generation
     ) THEN
    -- AFTER runs only after caller RLS has accepted the proposed row. The API
    -- recognizes this specific error after rolling back its permission probe;
    -- direct non-service writes still fail and cannot persist the change.
    RAISE EXCEPTION 'bucket control columns may only be changed by the configured storage service role'
      USING ERRCODE = 'PST01',
            SCHEMA = TG_TABLE_SCHEMA,
            TABLE = TG_TABLE_NAME,
            CONSTRAINT = TG_NAME;
  END IF;

  RETURN NULL;
END;
$$;


--
-- Name: enforce_bucket_name_length(); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.enforce_bucket_name_length() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
    if length(new.name) > 100 then
        raise exception 'bucket name "%" is too long (% characters). Max is 100.', new.name, length(new.name);
    end if;
    return new;
end;
$$;


--
-- Name: extension(text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.extension(name text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    AS $$
DECLARE
    _parts text[];
    _filename text;
BEGIN
    -- Split on "/" to get path segments
    SELECT string_to_array(name, '/') INTO _parts;
    -- Get the last path segment (the actual filename)
    SELECT _parts[array_length(_parts, 1)] INTO _filename;
    -- Extract extension: reverse, split on '.', then reverse again
    RETURN reverse(split_part(reverse(_filename), '.', 1));
END
$$;


--
-- Name: filename(text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.filename(name text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    AS $$
DECLARE
    _parts text[];
BEGIN
    SELECT string_to_array(name, '/') INTO _parts;
    RETURN _parts[array_length(_parts, 1)];
END
$$;


--
-- Name: foldername(text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.foldername(name text) RETURNS text[]
    LANGUAGE plpgsql IMMUTABLE
    AS $$
DECLARE
    _parts text[];
BEGIN
    -- Split on "/" to get path segments
    SELECT string_to_array(name, '/') INTO _parts;
    -- Return everything except the last segment
    RETURN _parts[1 : array_length(_parts,1) - 1];
END
$$;


--
-- Name: get_common_prefix(text, text, text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.get_common_prefix(p_key text, p_prefix text, p_delimiter text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
SELECT CASE
    WHEN p_delimiter <> ''
         AND position(p_delimiter IN substring(p_key FROM length(p_prefix) + 1)) > 0
    THEN left(
        p_key,
        length(p_prefix)
            + position(p_delimiter IN substring(p_key FROM length(p_prefix) + 1))
            + length(p_delimiter) - 1
    )
    ELSE NULL
END;
$$;


--
-- Name: get_size_by_bucket(text, text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.get_size_by_bucket(noncurrent_versions text DEFAULT 'include'::text, delete_markers text DEFAULT 'include'::text) RETURNS TABLE(size bigint, bucket_id text)
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
    -- COALESCE first: NULL NOT IN (...) evaluates to NULL (not TRUE), so a
    -- bare NOT IN check silently leaves an explicit NULL argument unreset.
    noncurrent_versions := COALESCE(noncurrent_versions, 'include');
    delete_markers := COALESCE(delete_markers, 'include');
    IF noncurrent_versions NOT IN ('exclude', 'only', 'include') THEN
        noncurrent_versions := 'include';
    END IF;
    IF delete_markers NOT IN ('exclude', 'only', 'include') THEN
        delete_markers := 'include';
    END IF;

    return query
        select sum((metadata->>'size')::bigint)::bigint as size, obj.bucket_id
        from "storage".objects as obj
        where (noncurrent_versions != 'exclude' OR obj.archived_at IS NULL)
          and (noncurrent_versions != 'only' OR obj.archived_at IS NOT NULL)
          and (delete_markers != 'exclude' OR NOT obj.is_delete_marker)
          and (delete_markers != 'only' OR obj.is_delete_marker)
        group by obj.bucket_id;
END
$$;


--
-- Name: list_multipart_uploads_with_delimiter(text, text, text, integer, text, text, text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.list_multipart_uploads_with_delimiter(bucket_id text, prefix_param text, delimiter_param text, max_keys integer DEFAULT 100, next_key_token text DEFAULT ''::text, next_upload_token text DEFAULT ''::text, raw_prefix_param text DEFAULT NULL::text) RETURNS TABLE(key text, id text, created_at timestamp with time zone)
    LANGUAGE sql STABLE
    AS $_$
WITH candidates AS (
    SELECT
        upload.key AS object_key,
        CASE
            WHEN position($3 IN substring(upload.key FROM length(coalesce($7, $2)) + 1)) > 0
            THEN left(
                upload.key,
                length(coalesce($7, $2))
                    + position($3 IN substring(upload.key FROM length(coalesce($7, $2)) + 1))
                    + length($3) - 1
            )
            ELSE upload.key
        END AS result_key,
        upload.id,
        upload.created_at,
        position($3 IN substring(upload.key FROM length(coalesce($7, $2)) + 1)) > 0 AS is_common_prefix
    FROM storage.s3_multipart_uploads AS upload
    WHERE upload.bucket_id = $1
      AND upload.key COLLATE "C" LIKE $2 || '%'
), filtered AS (
    SELECT candidate.*
    FROM candidates AS candidate
    WHERE $5 = ''
       OR candidate.result_key COLLATE "C" > $5
       OR (
           candidate.result_key COLLATE "C" = $5
           AND NOT candidate.is_common_prefix
           AND $6 <> ''
           -- A completed or aborted marker repeats the remaining same-key uploads.
           AND COALESCE(
               (candidate.created_at, candidate.id COLLATE "C") > (
                   SELECT marker.created_at, marker.id COLLATE "C"
                   FROM storage.s3_multipart_uploads AS marker
                   WHERE marker.bucket_id = $1
                     AND marker.key COLLATE "C" = $5
                     AND marker.id = $6
               ),
               TRUE
           )
       )
), ranked AS (
    SELECT
        filtered.*,
        row_number() OVER (
            PARTITION BY filtered.result_key COLLATE "C"
            ORDER BY filtered.created_at, filtered.id COLLATE "C"
        ) AS prefix_rank
    FROM filtered
)
SELECT ranked.result_key, ranked.id, ranked.created_at
FROM ranked
WHERE NOT ranked.is_common_prefix OR ranked.prefix_rank = 1
ORDER BY ranked.result_key COLLATE "C", ranked.created_at, ranked.id COLLATE "C"
LIMIT $4;
$_$;


--
-- Name: list_objects_with_delimiter(text, text, text, integer, text, text, text, text, text, timestamp with time zone, text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.list_objects_with_delimiter(_bucket_id text, prefix_param text, delimiter_param text, max_keys integer DEFAULT 100, start_after text DEFAULT ''::text, next_token text DEFAULT ''::text, sort_order text DEFAULT 'asc'::text, noncurrent_versions text DEFAULT 'exclude'::text, delete_markers text DEFAULT 'exclude'::text, next_token_archived_at timestamp with time zone DEFAULT NULL::timestamp with time zone, next_token_version text DEFAULT ''::text) RETURNS TABLE(name text, id uuid, metadata jsonb, updated_at timestamp with time zone, created_at timestamp with time zone, last_accessed_at timestamp with time zone, version text, archived_at timestamp with time zone, is_delete_marker boolean, is_versioned boolean)
    LANGUAGE plpgsql STABLE
    AS $_$
DECLARE
    v_peek_name TEXT;
    v_current RECORD;
    v_common_prefix TEXT;

    -- Configuration
    v_is_asc BOOLEAN;
    v_prefix TEXT;
    v_start TEXT;
    v_start_relative TEXT;
    v_upper_bound TEXT;
    v_file_batch_size INT;
    v_version_filter TEXT;

    -- true when noncurrent_versions can return >1 row per name; keeps them
    -- ordered most-recent-first and lets pagination resume mid-key
    v_multi_row BOOLEAN;
    v_name_order TEXT;
    v_exact_range_predicate TEXT;
    v_strict_range_predicate TEXT;
    v_inclusive_range_predicate TEXT;

    -- Seek state for the current name. archived_at is normalized to JavaScript's
    -- millisecond precision and version breaks ties within the same millisecond.
    -- Current rows use 'infinity'; NULL means no tiebreak has been established.
    v_next_seek TEXT;
    v_next_seek_at TIMESTAMPTZ;
    v_next_seek_version TEXT;
    v_next_seek_strict BOOLEAN := false;
    v_cursor_is_folder BOOLEAN;
    v_count INT := 0;
    v_previous_seek TEXT;
    v_previous_seek_at TIMESTAMPTZ;
    v_previous_seek_version TEXT;
    v_previous_count INT;

    -- Dynamic SQL for batch query only
    v_batch_query TEXT;
    v_batch_query_strict TEXT;
    v_delete_marker_peek_query TEXT;
    v_delete_marker_peek_query_strict TEXT;

BEGIN
    -- ========================================================================
    -- INITIALIZATION
    -- ========================================================================
    v_is_asc := lower(coalesce(sort_order, 'asc')) = 'asc';
    v_prefix := coalesce(prefix_param, '');
    v_start := CASE WHEN coalesce(next_token, '') <> '' THEN next_token ELSE coalesce(start_after, '') END;
    v_file_batch_size := LEAST(GREATEST(max_keys * 2, 100), 1000);
    v_next_seek_at := NULL;
    v_next_seek_version := '';

    -- COALESCE first: NULL NOT IN (...) evaluates to NULL (not TRUE), so a
    -- bare NOT IN check silently leaves an explicit NULL argument unreset.
    noncurrent_versions := COALESCE(noncurrent_versions, 'exclude');
    delete_markers := COALESCE(delete_markers, 'exclude');
    IF noncurrent_versions NOT IN ('exclude', 'only', 'include') THEN
        noncurrent_versions := 'exclude';
    END IF;
    IF delete_markers NOT IN ('exclude', 'only', 'include') THEN
        delete_markers := 'exclude';
    END IF;

    v_multi_row := noncurrent_versions IN ('only', 'include');
    v_name_order := CASE WHEN v_is_asc THEN 'ASC' ELSE 'DESC' END;

    v_version_filter := '';
    IF noncurrent_versions = 'exclude' THEN
        v_version_filter := v_version_filter || ' AND o.archived_at IS NULL';
    ELSIF noncurrent_versions = 'only' THEN
        v_version_filter := v_version_filter || ' AND o.archived_at IS NOT NULL';
    END IF;
    IF delete_markers = 'exclude' THEN
        v_version_filter := v_version_filter || ' AND NOT o.is_delete_marker';
    ELSIF delete_markers = 'only' THEN
        v_version_filter := v_version_filter || ' AND o.is_delete_marker';
    END IF;

    -- Calculate upper bound for prefix filtering (bytewise, using COLLATE "C")
    IF v_prefix = '' THEN
        v_upper_bound := NULL;
    ELSE
        v_upper_bound := left(v_prefix, -1) || chr(ascii(right(v_prefix, 1)) + 1);
    END IF;

    -- Keep caller-provided cursors inside the requested prefix range.
    IF v_start <> '' AND v_upper_bound IS NOT NULL THEN
        IF v_is_asc THEN
            IF v_start COLLATE "C" < v_prefix COLLATE "C" THEN
                v_start := '';
            ELSIF v_start COLLATE "C" >= v_upper_bound COLLATE "C" THEN
                RETURN;
            END IF;
        ELSE
            IF v_start COLLATE "C" < v_prefix COLLATE "C" THEN
                RETURN;
            ELSIF v_start COLLATE "C" >= v_upper_bound COLLATE "C" THEN
                v_start := '';
            END IF;
        END IF;
    END IF;

    v_start_relative := substring(v_start FROM length(v_prefix) + 1);

    -- Direction affects only the indexed name range and its ordering. Cursor
    -- state transitions and within-key version ordering stay shared.
    IF v_is_asc THEN
        v_exact_range_predicate := 'TRUE';
        v_strict_range_predicate := 'o.name COLLATE "C" > $2';
        v_inclusive_range_predicate := 'o.name COLLATE "C" >= $2';
        IF v_upper_bound IS NOT NULL THEN
            v_exact_range_predicate := 'o.name COLLATE "C" < $3';
            v_strict_range_predicate := v_strict_range_predicate || ' AND o.name COLLATE "C" < $3';
            v_inclusive_range_predicate := v_inclusive_range_predicate || ' AND o.name COLLATE "C" < $3';
        END IF;
    ELSE
        v_exact_range_predicate := 'TRUE';
        v_strict_range_predicate := 'o.name COLLATE "C" < $2';
        v_inclusive_range_predicate := 'o.name COLLATE "C" < $2';
        IF v_prefix <> '' THEN
            v_exact_range_predicate := 'o.name COLLATE "C" >= $3';
            v_strict_range_predicate := v_strict_range_predicate || ' AND o.name COLLATE "C" >= $3';
            v_inclusive_range_predicate := v_inclusive_range_predicate || ' AND o.name COLLATE "C" >= $3';
        END IF;
    END IF;

    -- Build batch query (dynamic SQL - called infrequently, amortized over many rows)
    -- The multi-row order matches the externally serialized cursor exactly:
    -- archived_at at millisecond precision, then version as the final tiebreak.
    --
    -- When v_multi_row, the seek is a keyset tuple comparison ("name > $2 OR
    -- (name = $2 AND tiebreak)") - Postgres won't split that OR into indexable
    -- form (confirmed even with fully literal values), so as one WHERE clause
    -- it forces a full bucket scan filtered row-by-row. Splitting it into two
    -- independently-indexable branches (exact name match with the tiebreak
    -- filter, vs. strictly-past names) combined with UNION ALL lets each
    -- branch keep name as a real index condition; the outer ORDER BY/LIMIT
    -- re-merges them into the same page the single query used to produce.
    IF v_multi_row THEN
        v_batch_query := format(
            $sql$
            SELECT *
            FROM (
                (
                    SELECT o.name, o.id, o.updated_at, o.created_at,
                           o.last_accessed_at, o.metadata, o.version,
                           o.archived_at, o.is_delete_marker, o.is_versioned
                    FROM storage.objects o
                    WHERE o.bucket_id = $1
                      AND o.name COLLATE "C" = $2
                      AND %s
                      AND NOT $7::boolean
                      AND (
                          $5::timestamptz IS NULL
                          OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < $5
                          OR (
                              COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = $5
                              AND COALESCE(o.version, '') > $6
                          )
                      )
                      %s
                    ORDER BY
                        COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC,
                        COALESCE(o.version, '') ASC
                    LIMIT $4
                )
                UNION ALL
                (
                    SELECT o.name, o.id, o.updated_at, o.created_at,
                           o.last_accessed_at, o.metadata, o.version,
                           o.archived_at, o.is_delete_marker, o.is_versioned
                    FROM storage.objects o
                    WHERE o.bucket_id = $1
                      AND %s
                      %s
                    ORDER BY
                        o.name COLLATE "C" %s,
                        COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC,
                        COALESCE(o.version, '') ASC
                    LIMIT $4
                )
            ) sub
            ORDER BY
                sub.name COLLATE "C" %s,
                COALESCE(date_trunc('milliseconds', sub.archived_at), 'infinity'::timestamptz) DESC,
                COALESCE(sub.version, '') ASC
            LIMIT $4
            $sql$,
            v_exact_range_predicate,
            v_version_filter,
            v_strict_range_predicate,
            v_version_filter,
            v_name_order,
            v_name_order
        );
    ELSE
        v_batch_query := format(
            $sql$
            SELECT o.name, o.id, o.updated_at, o.created_at,
                   o.last_accessed_at, o.metadata, o.version,
                   o.archived_at, o.is_delete_marker, o.is_versioned
            FROM storage.objects o
            WHERE o.bucket_id = $1
              AND %s
              %s
            ORDER BY o.name COLLATE "C" %s, o.archived_at DESC
            LIMIT $4
            $sql$,
            v_inclusive_range_predicate,
            v_version_filter,
            v_name_order
        );

        -- Strict counterpart of the query above: used once the single-row
        -- ASC batch advance (below) has left v_next_seek pointing at the
        -- last row already emitted, so an inclusive predicate would
        -- re-match it forever. Only single-row mode ever sets strict mode,
        -- so this variant is never needed when v_multi_row.
        v_batch_query_strict := format(
            $sql$
            SELECT o.name, o.id, o.updated_at, o.created_at,
                   o.last_accessed_at, o.metadata, o.version,
                   o.archived_at, o.is_delete_marker, o.is_versioned
            FROM storage.objects o
            WHERE o.bucket_id = $1
              AND %s
              %s
            ORDER BY o.name COLLATE "C" %s, o.archived_at DESC
            LIMIT $4
            $sql$,
            v_strict_range_predicate,
            v_version_filter,
            v_name_order
        );
    END IF;

    -- The static peek predicates cannot use the partial delete-marker index
    -- once PL/pgSQL switches to a generic plan because whether
    -- is_delete_marker is required remains parameter-dependent. Reuse the
    -- already-specialized batch query with a one-row limit for this sparse
    -- filter so the plan sees a literal `o.is_delete_marker` predicate.
    IF delete_markers = 'only' THEN
        v_delete_marker_peek_query :=
            'SELECT marker_page.name FROM (' || v_batch_query || ') marker_page LIMIT 1';
        IF NOT v_multi_row THEN
            v_delete_marker_peek_query_strict :=
                'SELECT marker_page.name FROM (' || v_batch_query_strict || ') marker_page LIMIT 1';
        END IF;
    END IF;

    -- ========================================================================
    -- SEEK INITIALIZATION: Determine starting position
    -- ========================================================================
    IF v_start = '' THEN
        IF v_is_asc THEN
            v_next_seek := v_prefix;
        ELSE
            -- DESC without cursor performs one specialized initial seek so
            -- partial current-version and delete-marker indexes remain available.
            EXECUTE format(
                'SELECT o.name FROM storage.objects o WHERE o.bucket_id = $1%s%s ORDER BY o.name COLLATE "C" DESC LIMIT 1',
                CASE WHEN v_upper_bound IS NOT NULL
                    THEN ' AND o.name COLLATE "C" >= $2 AND o.name COLLATE "C" < $3'
                    ELSE ''
                END,
                v_version_filter
            )
            INTO v_next_seek
            USING _bucket_id, v_prefix, v_upper_bound;

            IF v_next_seek IS NOT NULL THEN
                v_next_seek := v_next_seek || delimiter_param;
            ELSE
                RETURN;
            END IF;
        END IF;
    ELSE
        -- Folder continuation tokens retain their trailing delimiter. A
        -- delimiter-less startAfter is always a literal key boundary.
        v_cursor_is_folder := delimiter_param <> ''
            AND v_start_relative <> ''
            AND right(v_start_relative, length(delimiter_param)) = delimiter_param;

        IF v_cursor_is_folder THEN
            v_next_seek := CASE
                WHEN right(v_start, length(delimiter_param)) = delimiter_param
                    THEN v_start
                ELSE v_start || delimiter_param
            END;
            IF v_is_asc THEN
                v_next_seek := left(v_next_seek, -1)
                    || chr(ascii(right(v_next_seek, 1)) + 1);
            END IF;
            v_next_seek_strict := NOT v_is_asc;
        ELSE
            -- leaf object: when v_multi_row, stay on v_start with the
            -- caller-supplied tiebreak so a page boundary mid-key resumes
            -- that key's remaining rows instead of skipping them. Truncate
            -- to milliseconds like every other v_next_seek_at assignment -
            -- harmless today since object.ts's cursor always round-trips
            -- through JS Date first, but this shouldn't rely on that.
            IF v_multi_row THEN
                v_next_seek := v_start;
                v_next_seek_at := date_trunc('milliseconds', next_token_archived_at);
                v_next_seek_version := coalesce(next_token_version, '');
                v_next_seek_strict := coalesce(next_token, '') = '';
            ELSIF v_is_asc THEN
                v_next_seek := v_start;
                v_next_seek_strict := true;
            ELSE
                v_next_seek := v_start;
            END IF;
        END IF;
    END IF;

    -- ========================================================================
    -- MAIN LOOP: Hybrid peek-then-batch algorithm
    -- Uses STATIC SQL for peek (hot path) and DYNAMIC SQL for batch
    -- ========================================================================
    LOOP
        EXIT WHEN v_count >= max_keys;

        v_previous_seek := v_next_seek;
        v_previous_seek_at := v_next_seek_at;
        v_previous_seek_version := v_next_seek_version;
        v_previous_count := v_count;

        -- STEP 1: PEEK using STATIC SQL (plan cached, very fast)
        -- v_multi_row is branched here (rather than folded into the WHERE
        -- clause as a bound parameter) so each concrete query keeps an
        -- unconditional seek predicate - once PL/pgSQL switches to its
        -- cached generic plan (after 5 calls), a parameter-gated
        -- "(NOT v_multi_row AND name >= $x) OR (v_multi_row AND ...)"
        -- predicate stops the planner from using name as an index
        -- condition at all, degrading every subsequent peek to a full
        -- index scan filtered row-by-row instead of a bounded range scan.
        -- v_multi_row's seek predicate is a keyset tuple comparison
        -- ("name > x OR (name = x AND tiebreak)") - Postgres does not
        -- split this OR into indexable form even with fully literal
        -- values, so it falls back to a full scan filtered row-by-row.
        -- Splitting it into two independently-indexable branches (exact
        -- name match with the tiebreak filter, vs. strictly-past name)
        -- combined with UNION ALL lets each branch keep name as a real
        -- index condition; the outer ORDER BY/LIMIT picks whichever of
        -- the (at most 2) rows sorts first.
        IF delete_markers = 'only' THEN
            EXECUTE CASE WHEN v_next_seek_strict AND NOT v_multi_row
                THEN v_delete_marker_peek_query_strict
                ELSE v_delete_marker_peek_query
            END
                INTO v_peek_name
                USING _bucket_id, v_next_seek,
                    CASE WHEN v_is_asc THEN COALESCE(v_upper_bound, v_prefix) ELSE v_prefix END,
                    1, v_next_seek_at, v_next_seek_version, v_next_seek_strict;
        ELSIF v_multi_row THEN
            IF v_is_asc THEN
                IF v_upper_bound IS NOT NULL THEN
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" = v_next_seek
                           AND o.name COLLATE "C" < v_upper_bound
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" > v_next_seek AND o.name COLLATE "C" < v_upper_bound
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE "C" ASC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE "C" ASC LIMIT 1;
                ELSE
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" = v_next_seek
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" > v_next_seek
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE "C" ASC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE "C" ASC LIMIT 1;
                END IF;
            ELSE
                IF v_upper_bound IS NOT NULL THEN
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" = v_next_seek
                           AND o.name COLLATE "C" >= v_prefix
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" < v_next_seek AND o.name COLLATE "C" >= v_prefix
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE "C" DESC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE "C" DESC LIMIT 1;
                ELSE
                    SELECT sub.name INTO v_peek_name FROM (
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" = v_next_seek
                           AND NOT v_next_seek_strict
                           AND (v_next_seek_at IS NULL
                                OR COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) < v_next_seek_at
                                OR (COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) = v_next_seek_at
                                    AND COALESCE(o.version, '') > v_next_seek_version))
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY COALESCE(date_trunc('milliseconds', o.archived_at), 'infinity'::timestamptz) DESC, COALESCE(o.version, '') ASC LIMIT 1)
                        UNION ALL
                        (SELECT o.name FROM storage.objects o
                         WHERE o.bucket_id = _bucket_id AND o.name COLLATE "C" < v_next_seek
                           AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                           AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                           AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                           AND (delete_markers != 'only' OR o.is_delete_marker)
                         ORDER BY o.name COLLATE "C" DESC LIMIT 1)
                    ) sub ORDER BY sub.name COLLATE "C" DESC LIMIT 1;
                END IF;
            END IF;
        ELSE
            -- Single-row mode is always noncurrent_versions='exclude'. Keep
            -- this predicate literal so generic plans use the current index.
            IF v_is_asc THEN
                IF v_next_seek_strict AND v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE "C" > v_next_seek
                      AND o.name COLLATE "C" < v_upper_bound
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE "C" ASC LIMIT 1;
                ELSIF v_next_seek_strict THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE "C" > v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE "C" ASC LIMIT 1;
                ELSIF v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE "C" >= v_next_seek
                      AND o.name COLLATE "C" < v_upper_bound
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE "C" ASC LIMIT 1;
                ELSE
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE "C" >= v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE "C" ASC LIMIT 1;
                END IF;
            ELSE
                IF v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE "C" < v_next_seek
                      AND o.name COLLATE "C" >= v_prefix
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE "C" DESC LIMIT 1;
                ELSE
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = _bucket_id
                      AND o.name COLLATE "C" < v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                      AND (delete_markers != 'only' OR o.is_delete_marker)
                    ORDER BY o.name COLLATE "C" DESC LIMIT 1;
                END IF;
            END IF;
        END IF;

        EXIT WHEN v_peek_name IS NULL;

        -- STEP 2: Check if this is a FOLDER or FILE
        v_common_prefix := storage.get_common_prefix(v_peek_name, v_prefix, delimiter_param);

        IF v_common_prefix IS NOT NULL THEN
            -- FOLDER: Emit and skip to next folder (no heap access needed)
            name := v_common_prefix;
            id := NULL;
            updated_at := NULL;
            created_at := NULL;
            last_accessed_at := NULL;
            metadata := NULL;
            version := NULL;
            archived_at := NULL;
            is_delete_marker := NULL;
            is_versioned := NULL;
            RETURN NEXT;
            v_count := v_count + 1;

            -- Advance seek past the folder range
            IF v_is_asc THEN
                v_next_seek := left(v_common_prefix, -1)
                    || chr(ascii(right(v_common_prefix, 1)) + 1);
            ELSE
                v_next_seek := v_common_prefix;
            END IF;
            v_next_seek_at := NULL;
            v_next_seek_version := '';
            v_next_seek_strict := NOT v_is_asc;
        ELSE
            -- FILE: Batch fetch using DYNAMIC SQL (overhead amortized over many rows)
            -- For ASC: upper_bound is the exclusive upper limit (< condition)
            -- For DESC: prefix is the inclusive lower limit (>= condition)
            FOR v_current IN EXECUTE CASE WHEN v_next_seek_strict AND NOT v_multi_row THEN v_batch_query_strict ELSE v_batch_query END
                USING _bucket_id, v_next_seek,
                CASE WHEN v_is_asc THEN COALESCE(v_upper_bound, v_prefix) ELSE v_prefix END, v_file_batch_size, v_next_seek_at, v_next_seek_version,
                v_next_seek_strict
            LOOP
                v_common_prefix := storage.get_common_prefix(v_current.name, v_prefix, delimiter_param);

                IF v_common_prefix IS NOT NULL THEN
                    -- Hit a folder: exit batch, let peek handle it. Reset
                    -- strict mode too it may have been set by an earlier
                    -- row in this same batch (see the single-row ASC advance
                    -- below), and v_next_seek here is the folder-triggering
                    -- row's own name, which the next peek must find inclusively.
                    v_next_seek := CASE
                        WHEN v_is_asc THEN v_current.name
                        ELSE v_current.name || delimiter_param
                    END;
                    v_next_seek_at := NULL;
                    v_next_seek_version := '';
                    v_next_seek_strict := false;
                    EXIT;
                END IF;

                -- Emit file
                name := v_current.name;
                id := v_current.id;
                updated_at := v_current.updated_at;
                created_at := v_current.created_at;
                last_accessed_at := v_current.last_accessed_at;
                metadata := v_current.metadata;
                version := v_current.version;
                archived_at := v_current.archived_at;
                is_delete_marker := v_current.is_delete_marker;
                is_versioned := v_current.is_versioned;
                RETURN NEXT;
                v_count := v_count + 1;

                -- when v_multi_row, stay on this name and record its
                -- archived_at as the new tiebreak so remaining rows for the
                -- same key are picked up before moving to the next name
                IF v_multi_row THEN
                    v_next_seek := v_current.name;
                    v_next_seek_at := COALESCE(date_trunc('milliseconds', v_current.archived_at), 'infinity'::timestamptz);
                    v_next_seek_version := COALESCE(v_current.version, '');
                    v_next_seek_strict := false;
                ELSIF v_is_asc THEN
                    -- Appending the delimiter as a fake lexical successor
                    -- would skip a real key like `name || '!'` (or any
                    -- character sorting below the delimiter), which sorts
                    -- between `name` and `name || delimiter`. Track the real
                    -- name and mark the next comparison strict instead.
                    v_next_seek := v_current.name;
                    v_next_seek_strict := true;
                ELSE
                    v_next_seek := v_current.name;
                END IF;

                EXIT WHEN v_count >= max_keys;
            END LOOP;
        END IF;

        IF v_count = v_previous_count
           AND v_next_seek IS NOT DISTINCT FROM v_previous_seek
           AND v_next_seek_at IS NOT DISTINCT FROM v_previous_seek_at
           AND v_next_seek_version IS NOT DISTINCT FROM v_previous_seek_version THEN
            RAISE EXCEPTION 'storage.list_objects_with_delimiter made no progress at seek (%, %, %)',
                v_next_seek, v_next_seek_at, v_next_seek_version;
        END IF;
    END LOOP;
END;
$_$;


--
-- Name: operation(); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.operation() RETURNS text
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
    RETURN current_setting('storage.operation', true);
END;
$$;


--
-- Name: protect_bucket_control_columns(); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.protect_bucket_control_columns() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  configuration_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.lifecycle_configuration IS NOT NULL
       OR NEW.lifecycle_configuration_generation IS NOT NULL THEN
      IF NOT pg_has_role(current_user, TG_ARGV[0], 'MEMBER') THEN
        RAISE EXCEPTION 'only members of the configured storage service role may insert lifecycle policy state'
          USING ERRCODE = '42501',
                HINT = format(
                  'Insert with both lifecycle columns NULL and configure lifecycle through the Storage API afterward, or insert as a member of %I.',
                  TG_ARGV[0]
                );
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  configuration_changed =
    OLD.lifecycle_configuration IS DISTINCT FROM NEW.lifecycle_configuration
    OR OLD.lifecycle_configuration_generation IS DISTINCT FROM NEW.lifecycle_configuration_generation;

  IF NOT configuration_changed THEN
    RETURN NEW;
  END IF;

  IF NEW.type IS DISTINCT FROM 'STANDARD' THEN
    RAISE EXCEPTION 'bucket versioning and lifecycle controls require a Standard bucket'
      USING ERRCODE = '0A000';
  END IF;

  IF NEW.lifecycle_configuration IS NULL
     AND NEW.lifecycle_configuration_generation IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.lifecycle_configuration IS NULL
     OR NEW.lifecycle_configuration_generation IS NULL
     OR OLD.lifecycle_configuration IS NOT DISTINCT FROM NEW.lifecycle_configuration
     OR OLD.lifecycle_configuration_generation IS NOT DISTINCT FROM NEW.lifecycle_configuration_generation THEN
    RAISE EXCEPTION 'a changed lifecycle policy requires a new non-null generation'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: protect_delete(); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.protect_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- Check if storage.allow_delete_query is set to 'true'
    IF COALESCE(current_setting('storage.allow_delete_query', true), 'false') != 'true' THEN
        RAISE EXCEPTION 'Direct deletion from storage tables is not allowed. Use the Storage API instead.'
            USING HINT = 'This prevents accidental data loss from orphaned objects.',
                  ERRCODE = '42501';
    END IF;
    RETURN NULL;
END;
$$;


--
-- Name: search(text, text, integer, integer, integer, text, text, text, text, text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.search(prefix text, bucketname text, limits integer DEFAULT 100, levels integer DEFAULT 1, offsets integer DEFAULT 0, search text DEFAULT ''::text, sortcolumn text DEFAULT 'name'::text, sortorder text DEFAULT 'asc'::text, noncurrent_versions text DEFAULT 'exclude'::text, delete_markers text DEFAULT 'exclude'::text) RETURNS TABLE(name text, id uuid, updated_at timestamp with time zone, created_at timestamp with time zone, last_accessed_at timestamp with time zone, metadata jsonb, version text, archived_at timestamp with time zone, is_delete_marker boolean, is_versioned boolean)
    LANGUAGE plpgsql STABLE
    AS $_$
DECLARE
    v_peek_name TEXT;
    v_current RECORD;
    v_common_prefix TEXT;
    v_delimiter CONSTANT TEXT := '/';

    -- Configuration
    v_limit INT;
    v_prefix TEXT;
    v_prefix_lower TEXT;
    v_prefix_len INT;
    v_prefix_start INT;
    v_combined_levels INT;
    v_is_asc BOOLEAN;
    v_order_by TEXT;
    v_sort_order TEXT;
    v_upper_bound TEXT;
    v_file_batch_size INT;
    v_version_filter TEXT;
    v_multi_row BOOLEAN;

    -- Dynamic SQL for batch query only
    v_batch_query TEXT;
    v_delete_marker_peek_query TEXT;
    v_delete_marker_peek_query_strict TEXT;

    -- Seek state
    v_next_seek TEXT;
    v_next_seek_at TIMESTAMPTZ;
    v_next_seek_version TEXT;
    v_next_seek_strict BOOLEAN := false;
    v_count INT := 0;
    v_skipped INT := 0;
    v_previous_seek TEXT;
    v_previous_seek_at TIMESTAMPTZ;
    v_previous_seek_version TEXT;
    v_previous_count INT;
    v_previous_skipped INT;
BEGIN
    -- ========================================================================
    -- INITIALIZATION
    -- ========================================================================
    v_limit := LEAST(coalesce(limits, 100), 1500);
    v_prefix := coalesce(prefix, '') || coalesce(search, '');
    v_prefix_lower := lower(v_prefix);
    v_prefix_len := length(coalesce(prefix, ''));
    v_prefix_start := coalesce(array_length(string_to_array(coalesce(prefix, ''), v_delimiter), 1), 1);
    v_combined_levels := coalesce(array_length(string_to_array(v_prefix, v_delimiter), 1), 1);
    v_is_asc := lower(coalesce(sortorder, 'asc')) = 'asc';
    v_file_batch_size := LEAST(GREATEST(v_limit * 2, 100), 1000);
    v_next_seek_at := NULL;
    v_next_seek_version := '';

    -- COALESCE first: NULL NOT IN (...) evaluates to NULL (not TRUE), so a
    -- bare NOT IN check silently leaves an explicit NULL argument unreset.
    noncurrent_versions := COALESCE(noncurrent_versions, 'exclude');
    delete_markers := COALESCE(delete_markers, 'exclude');
    IF noncurrent_versions NOT IN ('exclude', 'only', 'include') THEN
        noncurrent_versions := 'exclude';
    END IF;
    IF delete_markers NOT IN ('exclude', 'only', 'include') THEN
        delete_markers := 'exclude';
    END IF;

    v_multi_row := noncurrent_versions IN ('only', 'include');

    v_version_filter := '';
    IF noncurrent_versions = 'exclude' THEN
        v_version_filter := v_version_filter || ' AND o.archived_at IS NULL';
    ELSIF noncurrent_versions = 'only' THEN
        v_version_filter := v_version_filter || ' AND o.archived_at IS NOT NULL';
    END IF;
    IF delete_markers = 'exclude' THEN
        v_version_filter := v_version_filter || ' AND NOT o.is_delete_marker';
    ELSIF delete_markers = 'only' THEN
        v_version_filter := v_version_filter || ' AND o.is_delete_marker';
    END IF;

    -- Validate sort column
    CASE lower(coalesce(sortcolumn, 'name'))
        WHEN 'name' THEN v_order_by := 'name';
        WHEN 'updated_at' THEN v_order_by := 'updated_at';
        WHEN 'created_at' THEN v_order_by := 'created_at';
        WHEN 'last_accessed_at' THEN v_order_by := 'last_accessed_at';
        ELSE v_order_by := 'name';
    END CASE;

    v_sort_order := CASE WHEN v_is_asc THEN 'asc' ELSE 'desc' END;

    -- ========================================================================
    -- NON-NAME SORTING: Use path_tokens approach
    -- ========================================================================
    IF v_order_by != 'name' THEN
        RETURN QUERY EXECUTE format(
            $sql$
            WITH folders AS (
                SELECT array_to_string(path_tokens[$1:$2], '/') AS folder
                FROM storage.objects
                WHERE objects.name ILIKE $3 || '%%'
                  AND bucket_id = $4
                  AND array_length(objects.path_tokens, 1) <> $2
                  AND ($7 != 'exclude' OR objects.archived_at IS NULL)
                  AND ($7 != 'only' OR objects.archived_at IS NOT NULL)
                  AND ($8 != 'exclude' OR NOT objects.is_delete_marker)
                  AND ($8 != 'only' OR objects.is_delete_marker)
                GROUP BY folder
                ORDER BY folder %s
            )
            (SELECT folder AS "name",
                   NULL::uuid AS id,
                   NULL::timestamptz AS updated_at,
                   NULL::timestamptz AS created_at,
                   NULL::timestamptz AS last_accessed_at,
                   NULL::jsonb AS metadata,
                   NULL::text AS version,
                   NULL::timestamptz AS archived_at,
                   NULL::boolean AS is_delete_marker,
                   NULL::boolean AS is_versioned FROM folders)
            UNION ALL
            (SELECT array_to_string(path_tokens[$1:$2], '/') AS "name",
                   id, updated_at, created_at, last_accessed_at, metadata,
                   version, archived_at, is_delete_marker, is_versioned
             FROM storage.objects
             WHERE objects.name ILIKE $3 || '%%'
               AND bucket_id = $4
               AND array_length(objects.path_tokens, 1) = $2
               AND ($7 != 'exclude' OR objects.archived_at IS NULL)
               AND ($7 != 'only' OR objects.archived_at IS NOT NULL)
               AND ($8 != 'exclude' OR NOT objects.is_delete_marker)
               AND ($8 != 'only' OR objects.is_delete_marker)
             -- name, then version, as tiebreaks so two versions of the same
             -- key tying on the sort column still sort deterministically
             ORDER BY %I %s, name COLLATE "C" %s, COALESCE(version, '') %s)
            LIMIT $5 OFFSET $6
            $sql$, v_sort_order, v_order_by, v_sort_order, v_sort_order, v_sort_order
        ) USING v_prefix_start, v_combined_levels, v_prefix, bucketname, v_limit, offsets, noncurrent_versions, delete_markers;
        RETURN;
    END IF;

    -- ========================================================================
    -- NAME SORTING: Hybrid skip-scan with batch optimization
    -- ========================================================================

    -- Calculate upper bound for prefix filtering
    IF v_prefix_lower = '' THEN
        v_upper_bound := NULL;
    ELSIF right(v_prefix_lower, 1) = v_delimiter THEN
        v_upper_bound := left(v_prefix_lower, -1) || chr(ascii(v_delimiter) + 1);
    ELSE
        v_upper_bound := left(v_prefix_lower, -1) || chr(ascii(right(v_prefix_lower, 1)) + 1);
    END IF;

    -- Build a resume-safe batch query. The exact-name branch returns remaining
    -- versions after the current (archived_at, version) boundary; the strict
    -- name branch returns subsequent keys. UNION ALL keeps both predicates
    -- independently indexable.
    IF v_is_asc THEN
        IF v_upper_bound IS NOT NULL THEN
            v_batch_query := 'SELECT * FROM (' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" = $2 AND ($5::timestamptz IS NULL OR COALESCE(o.archived_at, ''infinity''::timestamptz) < $5 OR (COALESCE(o.archived_at, ''infinity''::timestamptz) = $5 AND COALESCE(o.version, '''') > $6))' ||
                v_version_filter || ' ORDER BY COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4) UNION ALL ' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" > $2 AND lower(o.name) COLLATE "C" < $3' || v_version_filter ||
                ' ORDER BY lower(o.name) COLLATE "C" ASC, COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4)' ||
                ') sub ORDER BY lower(sub.name) COLLATE "C" ASC, COALESCE(sub.archived_at, ''infinity''::timestamptz) DESC, COALESCE(sub.version, '''') ASC LIMIT $4';
        ELSE
            v_batch_query := 'SELECT * FROM (' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" = $2 AND ($5::timestamptz IS NULL OR COALESCE(o.archived_at, ''infinity''::timestamptz) < $5 OR (COALESCE(o.archived_at, ''infinity''::timestamptz) = $5 AND COALESCE(o.version, '''') > $6))' ||
                v_version_filter || ' ORDER BY COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4) UNION ALL ' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" > $2' || v_version_filter ||
                ' ORDER BY lower(o.name) COLLATE "C" ASC, COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4)' ||
                ') sub ORDER BY lower(sub.name) COLLATE "C" ASC, COALESCE(sub.archived_at, ''infinity''::timestamptz) DESC, COALESCE(sub.version, '''') ASC LIMIT $4';
        END IF;
    ELSE
        IF v_upper_bound IS NOT NULL THEN
            v_batch_query := 'SELECT * FROM (' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" = $2 AND ($5::timestamptz IS NULL OR COALESCE(o.archived_at, ''infinity''::timestamptz) < $5 OR (COALESCE(o.archived_at, ''infinity''::timestamptz) = $5 AND COALESCE(o.version, '''') > $6))' ||
                v_version_filter || ' ORDER BY COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4) UNION ALL ' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" < $2 AND lower(o.name) COLLATE "C" >= $3' || v_version_filter ||
                ' ORDER BY lower(o.name) COLLATE "C" DESC, COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4)' ||
                ') sub ORDER BY lower(sub.name) COLLATE "C" DESC, COALESCE(sub.archived_at, ''infinity''::timestamptz) DESC, COALESCE(sub.version, '''') ASC LIMIT $4';
        ELSE
            v_batch_query := 'SELECT * FROM (' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" = $2 AND ($5::timestamptz IS NULL OR COALESCE(o.archived_at, ''infinity''::timestamptz) < $5 OR (COALESCE(o.archived_at, ''infinity''::timestamptz) = $5 AND COALESCE(o.version, '''') > $6))' ||
                v_version_filter || ' ORDER BY COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4) UNION ALL ' ||
                '(SELECT o.name, o.id, o.updated_at, o.created_at, o.last_accessed_at, o.metadata, o.version, o.archived_at, o.is_delete_marker, o.is_versioned FROM storage.objects o ' ||
                'WHERE o.bucket_id = $1 AND lower(o.name) COLLATE "C" < $2' || v_version_filter ||
                ' ORDER BY lower(o.name) COLLATE "C" DESC, COALESCE(o.archived_at, ''infinity''::timestamptz) DESC, COALESCE(o.version, '''') ASC LIMIT $4)' ||
                ') sub ORDER BY lower(sub.name) COLLATE "C" DESC, COALESCE(sub.archived_at, ''infinity''::timestamptz) DESC, COALESCE(sub.version, '''') ASC LIMIT $4';
        END IF;
    END IF;

    -- Keep the delete-marker predicate literal so the cached generic
    -- plan can use idx_objects_delete_markers during the main-loop peek.
    IF delete_markers = 'only' THEN
        IF v_multi_row THEN
            v_delete_marker_peek_query :=
                'SELECT marker_page.name FROM (' || v_batch_query || ') marker_page LIMIT 1';
        ELSIF v_is_asc THEN
            -- Two separate literal query strings, not one gated by a bound
            -- boolean: folding "$n AND op1 OR NOT $n AND op2" into a single
            -- query defeats the generic plan's ability to push either
            -- comparison into the index. Branching in PL/pgSQL control flow
            -- instead keeps each query's index condition intact.
            v_delete_marker_peek_query :=
                'SELECT o.name FROM storage.objects o WHERE o.bucket_id = $1 ' ||
                'AND lower(o.name) COLLATE "C" >= $2' ||
                CASE WHEN v_upper_bound IS NOT NULL
                    THEN ' AND lower(o.name) COLLATE "C" < $3'
                    ELSE ''
                END ||
                v_version_filter ||
                ' ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1';
            -- Strict variant: used once the single-row ASC batch advance
            -- (below) has left v_next_seek pointing at the last row already
            -- emitted, so a plain >= would re-match it forever.
            v_delete_marker_peek_query_strict :=
                'SELECT o.name FROM storage.objects o WHERE o.bucket_id = $1 ' ||
                'AND lower(o.name) COLLATE "C" > $2' ||
                CASE WHEN v_upper_bound IS NOT NULL
                    THEN ' AND lower(o.name) COLLATE "C" < $3'
                    ELSE ''
                END ||
                v_version_filter ||
                ' ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1';
        ELSE
            v_delete_marker_peek_query :=
                'SELECT o.name FROM storage.objects o WHERE o.bucket_id = $1 ' ||
                'AND lower(o.name) COLLATE "C" < $2' ||
                CASE WHEN v_upper_bound IS NOT NULL
                    THEN ' AND lower(o.name) COLLATE "C" >= $3'
                    ELSE ''
                END ||
                v_version_filter ||
                ' ORDER BY lower(o.name) COLLATE "C" DESC LIMIT 1';
        END IF;
    END IF;

    -- Initialize seek position
    IF v_is_asc THEN
        v_next_seek := v_prefix_lower;
    ELSE
        -- DESC performs one specialized initial seek so partial current-version
        -- and delete-marker indexes remain available.
        EXECUTE format(
            'SELECT o.name FROM storage.objects o WHERE o.bucket_id = $1%s%s ORDER BY lower(o.name) COLLATE "C" DESC LIMIT 1',
            CASE WHEN v_upper_bound IS NOT NULL
                THEN ' AND lower(o.name) COLLATE "C" >= $2 AND lower(o.name) COLLATE "C" < $3'
                ELSE ''
            END,
            v_version_filter
        )
        INTO v_peek_name
        USING bucketname, v_prefix_lower, v_upper_bound;

        IF v_peek_name IS NOT NULL THEN
            v_next_seek := lower(v_peek_name) || v_delimiter;
        ELSE
            RETURN;
        END IF;
    END IF;

    -- ========================================================================
    -- MAIN LOOP: Hybrid peek-then-batch algorithm
    -- Uses STATIC SQL for peek (hot path) and DYNAMIC SQL for batch and
    -- the delete-marker-only path
    -- ========================================================================
    LOOP
        EXIT WHEN v_count >= v_limit;

        v_previous_seek := v_next_seek;
        v_previous_seek_at := v_next_seek_at;
        v_previous_seek_version := v_next_seek_version;
        v_previous_count := v_count;
        v_previous_skipped := v_skipped;

        -- STEP 1: PEEK
        v_peek_name := NULL;
        IF delete_markers = 'only' THEN
            EXECUTE CASE WHEN v_next_seek_strict
                THEN v_delete_marker_peek_query_strict
                ELSE v_delete_marker_peek_query
            END
                INTO v_peek_name
                USING bucketname, v_next_seek,
                    CASE WHEN v_is_asc THEN COALESCE(v_upper_bound, v_prefix_lower) ELSE v_prefix_lower END,
                    1, v_next_seek_at, v_next_seek_version;
        ELSIF v_multi_row AND v_next_seek_at IS NOT NULL THEN
            SELECT o.name INTO v_peek_name
            FROM storage.objects o
            WHERE o.bucket_id = bucketname
              AND lower(o.name) COLLATE "C" = v_next_seek
              AND (COALESCE(o.archived_at, 'infinity'::timestamptz) < v_next_seek_at
                   OR (COALESCE(o.archived_at, 'infinity'::timestamptz) = v_next_seek_at
                       AND COALESCE(o.version, '') > v_next_seek_version))
              AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
              AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
              AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
              AND (delete_markers != 'only' OR o.is_delete_marker)
            ORDER BY COALESCE(o.archived_at, 'infinity'::timestamptz) DESC,
                     COALESCE(o.version, '') ASC
            LIMIT 1;

            -- The current key is exhausted. Clear its version boundary and
            -- make the following ASC name peek strict. Appending '/' is not a
            -- valid lexical successor because keys ending in characters such
            -- as '!' sort between the exhausted name and name || '/'.
            IF v_peek_name IS NULL THEN
                IF v_is_asc THEN
                    v_next_seek_strict := true;
                END IF;
                v_next_seek_at := NULL;
                v_next_seek_version := '';
            END IF;
        END IF;

        -- Single-row mode is always noncurrent_versions='exclude'. Keep the
        -- current-row predicate literal so generic plans use the current index.
        IF delete_markers != 'only' AND v_peek_name IS NULL AND NOT v_multi_row THEN
            IF v_is_asc THEN
                IF v_next_seek_strict AND v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" > v_next_seek AND lower(o.name) COLLATE "C" < v_upper_bound
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                    ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
                ELSIF v_next_seek_strict THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" > v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                    ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
                ELSIF v_upper_bound IS NOT NULL THEN
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" >= v_next_seek AND lower(o.name) COLLATE "C" < v_upper_bound
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                    ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
                ELSE
                    SELECT o.name INTO v_peek_name FROM storage.objects o
                    WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" >= v_next_seek
                      AND o.archived_at IS NULL
                      AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                    ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
                END IF;
            ELSIF v_upper_bound IS NOT NULL THEN
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" < v_next_seek AND lower(o.name) COLLATE "C" >= v_prefix_lower
                  AND o.archived_at IS NULL
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" DESC LIMIT 1;
            ELSE
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" < v_next_seek
                  AND o.archived_at IS NULL
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" DESC LIMIT 1;
            END IF;
        ELSIF delete_markers != 'only' AND v_peek_name IS NULL AND v_is_asc THEN
            IF v_next_seek_strict AND v_upper_bound IS NOT NULL THEN
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" > v_next_seek AND lower(o.name) COLLATE "C" < v_upper_bound
                  AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                  AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                  AND (delete_markers != 'only' OR o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
            ELSIF v_next_seek_strict THEN
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" > v_next_seek
                  AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                  AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                  AND (delete_markers != 'only' OR o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
            ELSIF v_upper_bound IS NOT NULL THEN
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" >= v_next_seek AND lower(o.name) COLLATE "C" < v_upper_bound
                  AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                  AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                  AND (delete_markers != 'only' OR o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
            ELSE
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" >= v_next_seek
                  AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                  AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                  AND (delete_markers != 'only' OR o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" ASC LIMIT 1;
            END IF;
        ELSIF delete_markers != 'only' AND v_peek_name IS NULL THEN
            IF v_upper_bound IS NOT NULL THEN
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" < v_next_seek AND lower(o.name) COLLATE "C" >= v_prefix_lower
                  AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                  AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                  AND (delete_markers != 'only' OR o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" DESC LIMIT 1;
            ELSE
                SELECT o.name INTO v_peek_name FROM storage.objects o
                WHERE o.bucket_id = bucketname AND lower(o.name) COLLATE "C" < v_next_seek
                  AND (noncurrent_versions != 'exclude' OR o.archived_at IS NULL)
                  AND (noncurrent_versions != 'only' OR o.archived_at IS NOT NULL)
                  AND (delete_markers != 'exclude' OR NOT o.is_delete_marker)
                  AND (delete_markers != 'only' OR o.is_delete_marker)
                ORDER BY lower(o.name) COLLATE "C" DESC LIMIT 1;
            END IF;
        END IF;

        EXIT WHEN v_peek_name IS NULL;

        -- If the peek landed on a different key than we were tracking, any
        -- version boundary belongs to the OLD key and must not leak into the
        -- new one - e.g. the deleteMarkers='only' peek doesn't know or care
        -- whether it's continuing the same key or jumping to a new one, so
        -- it never clears these itself.
        IF lower(v_peek_name) IS DISTINCT FROM v_next_seek THEN
            v_next_seek_at := NULL;
            v_next_seek_version := '';
        END IF;

        -- The peek is authoritative for the next key to process. This is
        -- especially important after exhausting a multi-version key: the
        -- version boundary has been cleared, so executing the batch against
        -- a stale v_next_seek would replay every version of that old key.
        v_next_seek := lower(v_peek_name);
        v_next_seek_strict := false;

        -- STEP 2: Check if this is a FOLDER or FILE
        v_common_prefix := storage.get_common_prefix(lower(v_peek_name), v_prefix_lower, v_delimiter);

        IF v_common_prefix IS NOT NULL THEN
            -- FOLDER: Handle offset, emit if needed, skip to next folder
            IF v_skipped < offsets THEN
                v_skipped := v_skipped + 1;
            ELSE
                name := substring(rtrim(storage.get_common_prefix(v_peek_name, v_prefix, v_delimiter), v_delimiter) from v_prefix_len + 1);
                id := NULL;
                updated_at := NULL;
                created_at := NULL;
                last_accessed_at := NULL;
                metadata := NULL;
                version := NULL;
                archived_at := NULL;
                is_delete_marker := NULL;
                is_versioned := NULL;
                RETURN NEXT;
                v_count := v_count + 1;
            END IF;

            -- Advance seek past the folder range
            IF v_is_asc THEN
                v_next_seek := lower(left(v_common_prefix, -1)) || chr(ascii(v_delimiter) + 1);
            ELSE
                v_next_seek := lower(v_common_prefix);
            END IF;
            v_next_seek_at := NULL;
            v_next_seek_version := '';
        ELSE
            -- FILE: Batch fetch using DYNAMIC SQL (overhead amortized over many rows)
            -- For ASC: upper_bound is the exclusive upper limit (< condition)
            -- For DESC: prefix_lower is the inclusive lower limit (>= condition)
            FOR v_current IN EXECUTE v_batch_query
                USING bucketname, v_next_seek,
                    CASE WHEN v_is_asc THEN COALESCE(v_upper_bound, v_prefix_lower) ELSE v_prefix_lower END, v_file_batch_size,
                    v_next_seek_at, v_next_seek_version
            LOOP
                v_common_prefix := storage.get_common_prefix(lower(v_current.name), v_prefix_lower, v_delimiter);

                IF v_common_prefix IS NOT NULL THEN
                    -- Hit a folder: exit batch, let peek handle it. Reset
                    -- strict mode too - it may have been set by an earlier
                    -- row in this same batch (see the single-row ASC advance
                    -- below), and v_next_seek here is the folder-triggering
                    -- row's own name, which the next peek must find inclusively.
                    v_next_seek := CASE
                        WHEN v_is_asc THEN lower(v_current.name)
                        ELSE lower(v_current.name) || v_delimiter
                    END;
                    v_next_seek_at := NULL;
                    v_next_seek_version := '';
                    v_next_seek_strict := false;
                    EXIT;
                END IF;

                -- Handle offset skipping
                IF v_skipped < offsets THEN
                    v_skipped := v_skipped + 1;
                ELSE
                    -- Emit file
                    name := substring(v_current.name from v_prefix_len + 1);
                    id := v_current.id;
                    updated_at := v_current.updated_at;
                    created_at := v_current.created_at;
                    last_accessed_at := v_current.last_accessed_at;
                    metadata := v_current.metadata;
                    version := v_current.version;
                    archived_at := v_current.archived_at;
                    is_delete_marker := v_current.is_delete_marker;
                    is_versioned := v_current.is_versioned;
                    RETURN NEXT;
                    v_count := v_count + 1;
                END IF;

                -- Multi-row mode must remain on this key until all of its
                -- versions have crossed the internal batch boundary.
                IF v_multi_row THEN
                    v_next_seek := lower(v_current.name);
                    v_next_seek_at := COALESCE(v_current.archived_at, 'infinity'::timestamptz);
                    v_next_seek_version := COALESCE(v_current.version, '');
                ELSIF v_is_asc THEN
                    -- Appending the delimiter as a fake lexical successor would
                    -- skip a real key like `name || '!'` (or any character
                    -- sorting below the delimiter), which sorts between `name`
                    -- and `name || delimiter`. Track the real name and mark the
                    -- next comparison strict instead - same fix as the
                    -- exhausted-key case above.
                    v_next_seek := lower(v_current.name);
                    v_next_seek_strict := true;
                ELSE
                    v_next_seek := lower(v_current.name);
                END IF;

                EXIT WHEN v_count >= v_limit;
            END LOOP;
        END IF;

        IF v_count = v_previous_count
           AND v_skipped = v_previous_skipped
           AND v_next_seek IS NOT DISTINCT FROM v_previous_seek
           AND v_next_seek_at IS NOT DISTINCT FROM v_previous_seek_at
           AND v_next_seek_version IS NOT DISTINCT FROM v_previous_seek_version THEN
            RAISE EXCEPTION 'storage.search made no progress at seek (%, %, %)',
                v_next_seek, v_next_seek_at, v_next_seek_version;
        END IF;
    END LOOP;
END;
$_$;


--
-- Name: search_by_timestamp(text, text, integer, integer, text, text, text, text, text, text, text); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.search_by_timestamp(p_prefix text, p_bucket_id text, p_limit integer, p_level integer, p_start_after text, p_sort_order text, p_sort_column text, p_sort_column_after text, noncurrent_versions text DEFAULT 'exclude'::text, delete_markers text DEFAULT 'exclude'::text, p_start_after_version text DEFAULT ''::text) RETURNS TABLE(key text, name text, id uuid, updated_at timestamp with time zone, created_at timestamp with time zone, last_accessed_at timestamp with time zone, metadata jsonb, version text, archived_at timestamp with time zone, is_delete_marker boolean, is_versioned boolean)
    LANGUAGE plpgsql STABLE
    AS $_$
DECLARE
    v_cursor_op text;
    v_query text;
    v_prefix text;
    v_prefix_pattern text;
    v_sort_order text;
    v_sort_column text;
    v_version_tiebreak text;
BEGIN
    v_prefix := coalesce(p_prefix, '');
    -- Keep the raw prefix for common-prefix calculations and escape only LIKE metacharacters.
    v_prefix_pattern := replace(v_prefix, chr(92), chr(92) || chr(92));
    v_prefix_pattern := replace(v_prefix_pattern, '%', chr(92) || '%');
    v_prefix_pattern := replace(v_prefix_pattern, '_', chr(92) || '_');

    -- COALESCE first: NULL NOT IN (...) evaluates to NULL (not TRUE), so a
    -- bare NOT IN check silently leaves an explicit NULL argument unreset.
    noncurrent_versions := COALESCE(noncurrent_versions, 'exclude');
    delete_markers := COALESCE(delete_markers, 'exclude');
    IF noncurrent_versions NOT IN ('exclude', 'only', 'include') THEN
        noncurrent_versions := 'exclude';
    END IF;
    IF delete_markers NOT IN ('exclude', 'only', 'include') THEN
        delete_markers := 'exclude';
    END IF;

    -- $9 is only populated in multi-row mode; it's always '' otherwise, so
    -- only use each row's real version as a tiebreak in multi-row mode.
    v_version_tiebreak := CASE WHEN noncurrent_versions IN ('only', 'include') THEN 'COALESCE(version, '''')' ELSE '''''' END;

    -- Defense-in-depth: this function is independently reachable and must
    -- not trust p_sort_order/p_sort_column to already be validated by a
    -- caller. Normalize to the same strict allow-list storage.search_v2
    -- uses before interpolating anything into dynamic SQL below.
    v_sort_order := lower(coalesce(p_sort_order, 'asc'));
    IF v_sort_order NOT IN ('asc', 'desc') THEN
        v_sort_order := 'asc';
    END IF;

    v_sort_column := lower(coalesce(p_sort_column, 'updated_at'));
    IF v_sort_column NOT IN ('updated_at', 'created_at') THEN
        v_sort_column := 'updated_at';
    END IF;

    IF v_sort_order = 'asc' THEN
        v_cursor_op := '>';
    ELSE
        v_cursor_op := '<';
    END IF;

    v_query := format($sql$
        WITH raw_objects AS (
            SELECT
                o.name AS obj_name,
                o.id AS obj_id,
                o.updated_at AS obj_updated_at,
                o.created_at AS obj_created_at,
                o.last_accessed_at AS obj_last_accessed_at,
                o.metadata AS obj_metadata,
                o.version AS obj_version,
                o.archived_at AS obj_archived_at,
                o.is_delete_marker AS obj_is_delete_marker,
                o.is_versioned AS obj_is_versioned,
                storage.get_common_prefix(o.name, $1, '/') AS common_prefix
            FROM storage.objects o
            WHERE o.bucket_id = $2
              AND o.name COLLATE "C" LIKE $10 || '%%'
              AND ($7 != 'exclude' OR o.archived_at IS NULL)
              AND ($7 != 'only' OR o.archived_at IS NOT NULL)
              AND ($8 != 'exclude' OR NOT o.is_delete_marker)
              AND ($8 != 'only' OR o.is_delete_marker)
        ),
        -- Aggregate common prefixes (folders)
        -- Both created_at and updated_at use MIN(obj_created_at) to match the old prefixes table behavior
        aggregated_prefixes AS (
            SELECT
                common_prefix AS name,
                NULL::uuid AS id,
                MIN(obj_created_at) AS updated_at,
                MIN(obj_created_at) AS created_at,
                NULL::timestamptz AS last_accessed_at,
                NULL::jsonb AS metadata,
                NULL::text AS version,
                NULL::timestamptz AS archived_at,
                NULL::boolean AS is_delete_marker,
                NULL::boolean AS is_versioned,
                TRUE AS is_prefix
            FROM raw_objects
            WHERE common_prefix IS NOT NULL
            GROUP BY common_prefix
        ),
        leaf_objects AS (
            SELECT
                obj_name AS name,
                obj_id AS id,
                obj_updated_at AS updated_at,
                obj_created_at AS created_at,
                obj_last_accessed_at AS last_accessed_at,
                obj_metadata AS metadata,
                obj_version AS version,
                obj_archived_at AS archived_at,
                obj_is_delete_marker AS is_delete_marker,
                obj_is_versioned AS is_versioned,
                FALSE AS is_prefix
            FROM raw_objects
            WHERE common_prefix IS NULL
        ),
        combined AS (
            SELECT * FROM aggregated_prefixes
            UNION ALL
            SELECT * FROM leaf_objects
        ),
        filtered AS (
            SELECT *
            FROM combined
            WHERE (
                $5 = ''
                OR ROW(
                    COALESCE(date_trunc('milliseconds', %I), 'epoch'::timestamptz),
                    name COLLATE "C",
                    %s
                ) %s ROW(
                    -- truncated the same way as the stored value above
                    date_trunc('milliseconds', COALESCE(NULLIF($6, '')::timestamptz, 'epoch'::timestamptz)),
                    $5,
                    $9
                )
            )
        )
        SELECT
            split_part(name, '/', $3) AS key,
            name,
            id,
            updated_at,
            created_at,
            last_accessed_at,
            metadata,
            version,
            archived_at,
            is_delete_marker,
            is_versioned
        FROM filtered
        ORDER BY
            COALESCE(date_trunc('milliseconds', %I), 'epoch'::timestamptz) %s,
            name COLLATE "C" %s,
            COALESCE(version, '') %s
        LIMIT $4
    $sql$,
        v_sort_column,
        v_version_tiebreak,
        v_cursor_op,
        v_sort_column,
        v_sort_order,
        v_sort_order,
        v_sort_order
    );

    -- version is the third tiebreak component for two versions of the same
    -- key tying on both timestamp and name (see filtered CTE / ORDER BY above)
    RETURN QUERY EXECUTE v_query
    USING v_prefix, p_bucket_id, p_level, p_limit, p_start_after, p_sort_column_after, noncurrent_versions, delete_markers, coalesce(p_start_after_version, ''), v_prefix_pattern;
END;
$_$;


--
-- Name: search_v2(text, text, integer, integer, text, text, text, text, text, text, timestamp with time zone, text, boolean); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.search_v2(prefix text, bucket_name text, limits integer DEFAULT 100, levels integer DEFAULT 1, start_after text DEFAULT ''::text, sort_order text DEFAULT 'asc'::text, sort_column text DEFAULT 'name'::text, sort_column_after text DEFAULT ''::text, noncurrent_versions text DEFAULT 'exclude'::text, delete_markers text DEFAULT 'exclude'::text, start_after_archived_at timestamp with time zone DEFAULT NULL::timestamp with time zone, start_after_version text DEFAULT ''::text, start_after_is_continuation boolean DEFAULT false) RETURNS TABLE(key text, name text, id uuid, updated_at timestamp with time zone, created_at timestamp with time zone, last_accessed_at timestamp with time zone, metadata jsonb, version text, archived_at timestamp with time zone, is_delete_marker boolean, is_versioned boolean)
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE
    v_sort_col text;
    v_sort_ord text;
    v_limit int;
BEGIN
    -- Cap limit to maximum of 1500 records
    v_limit := LEAST(coalesce(limits, 100), 1500);

    -- Validate and normalize sort_order
    v_sort_ord := lower(coalesce(sort_order, 'asc'));
    IF v_sort_ord NOT IN ('asc', 'desc') THEN
        v_sort_ord := 'asc';
    END IF;

    -- Validate and normalize sort_column
    v_sort_col := lower(coalesce(sort_column, 'name'));
    IF v_sort_col NOT IN ('name', 'updated_at', 'created_at') THEN
        v_sort_col := 'name';
    END IF;

    -- Route to appropriate implementation
    IF v_sort_col = 'name' THEN
        -- Use list_objects_with_delimiter for name sorting (most efficient: O(k * log n))
        RETURN QUERY
        SELECT
            split_part(l.name, '/', levels) AS key,
            l.name AS name,
            l.id,
            l.updated_at,
            l.created_at,
            l.last_accessed_at,
            l.metadata,
            l.version,
            l.archived_at,
            l.is_delete_marker,
            l.is_versioned
        FROM storage.list_objects_with_delimiter(
            bucket_name,
            coalesce(prefix, ''),
            '/',
            v_limit,
            CASE WHEN start_after_is_continuation THEN '' ELSE start_after END,
            CASE WHEN start_after_is_continuation THEN start_after ELSE '' END,
            v_sort_ord,
            noncurrent_versions,
            delete_markers,
            start_after_archived_at,
            start_after_version
        ) l;
    ELSE
        -- Use aggregation approach for timestamp sorting
        -- Not efficient for large datasets but supports correct pagination
        RETURN QUERY SELECT * FROM storage.search_by_timestamp(
            prefix, bucket_name, v_limit, levels, start_after,
            v_sort_ord, v_sort_col, sort_column_after,
            noncurrent_versions, delete_markers, start_after_version
        );
    END IF;
END;
$$;


--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: storage; Owner: -
--

CREATE FUNCTION storage.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW; 
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: audit_log_entries; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.audit_log_entries (
    instance_id uuid,
    id uuid NOT NULL,
    payload json,
    created_at timestamp with time zone,
    ip_address character varying(64) DEFAULT ''::character varying NOT NULL
);


--
-- Name: custom_oauth_providers; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.custom_oauth_providers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_type text NOT NULL,
    identifier text NOT NULL,
    name text NOT NULL,
    client_id text NOT NULL,
    client_secret text NOT NULL,
    acceptable_client_ids text[] DEFAULT '{}'::text[] NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    pkce_enabled boolean DEFAULT true NOT NULL,
    attribute_mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    authorization_params jsonb DEFAULT '{}'::jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    email_optional boolean DEFAULT false NOT NULL,
    issuer text,
    discovery_url text,
    skip_nonce_check boolean DEFAULT false NOT NULL,
    cached_discovery jsonb,
    discovery_cached_at timestamp with time zone,
    authorization_url text,
    token_url text,
    userinfo_url text,
    jwks_uri text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    custom_claims_allowlist text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT custom_oauth_providers_authorization_url_https CHECK (((authorization_url IS NULL) OR (authorization_url ~~ 'https://%'::text))),
    CONSTRAINT custom_oauth_providers_authorization_url_length CHECK (((authorization_url IS NULL) OR (char_length(authorization_url) <= 2048))),
    CONSTRAINT custom_oauth_providers_client_id_length CHECK (((char_length(client_id) >= 1) AND (char_length(client_id) <= 512))),
    CONSTRAINT custom_oauth_providers_discovery_url_length CHECK (((discovery_url IS NULL) OR (char_length(discovery_url) <= 2048))),
    CONSTRAINT custom_oauth_providers_identifier_format CHECK ((identifier ~ '^[a-z0-9][a-z0-9:-]{0,48}[a-z0-9]$'::text)),
    CONSTRAINT custom_oauth_providers_issuer_length CHECK (((issuer IS NULL) OR ((char_length(issuer) >= 1) AND (char_length(issuer) <= 2048)))),
    CONSTRAINT custom_oauth_providers_jwks_uri_https CHECK (((jwks_uri IS NULL) OR (jwks_uri ~~ 'https://%'::text))),
    CONSTRAINT custom_oauth_providers_jwks_uri_length CHECK (((jwks_uri IS NULL) OR (char_length(jwks_uri) <= 2048))),
    CONSTRAINT custom_oauth_providers_name_length CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100))),
    CONSTRAINT custom_oauth_providers_oauth2_requires_endpoints CHECK (((provider_type <> 'oauth2'::text) OR ((authorization_url IS NOT NULL) AND (token_url IS NOT NULL) AND (userinfo_url IS NOT NULL)))),
    CONSTRAINT custom_oauth_providers_oidc_discovery_url_https CHECK (((provider_type <> 'oidc'::text) OR (discovery_url IS NULL) OR (discovery_url ~~ 'https://%'::text))),
    CONSTRAINT custom_oauth_providers_oidc_issuer_https CHECK (((provider_type <> 'oidc'::text) OR (issuer IS NULL) OR (issuer ~~ 'https://%'::text))),
    CONSTRAINT custom_oauth_providers_oidc_requires_issuer CHECK (((provider_type <> 'oidc'::text) OR (issuer IS NOT NULL))),
    CONSTRAINT custom_oauth_providers_provider_type_check CHECK ((provider_type = ANY (ARRAY['oauth2'::text, 'oidc'::text]))),
    CONSTRAINT custom_oauth_providers_token_url_https CHECK (((token_url IS NULL) OR (token_url ~~ 'https://%'::text))),
    CONSTRAINT custom_oauth_providers_token_url_length CHECK (((token_url IS NULL) OR (char_length(token_url) <= 2048))),
    CONSTRAINT custom_oauth_providers_userinfo_url_https CHECK (((userinfo_url IS NULL) OR (userinfo_url ~~ 'https://%'::text))),
    CONSTRAINT custom_oauth_providers_userinfo_url_length CHECK (((userinfo_url IS NULL) OR (char_length(userinfo_url) <= 2048)))
);


--
-- Name: flow_state; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.flow_state (
    id uuid NOT NULL,
    user_id uuid,
    auth_code text,
    code_challenge_method auth.code_challenge_method,
    code_challenge text,
    provider_type text NOT NULL,
    provider_access_token text,
    provider_refresh_token text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    authentication_method text NOT NULL,
    auth_code_issued_at timestamp with time zone,
    invite_token text,
    referrer text,
    oauth_client_state_id uuid,
    linking_target_id uuid,
    email_optional boolean DEFAULT false NOT NULL
);


--
-- Name: identities; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.identities (
    provider_id text NOT NULL,
    user_id uuid NOT NULL,
    identity_data jsonb NOT NULL,
    provider text NOT NULL,
    last_sign_in_at timestamp with time zone,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    email text GENERATED ALWAYS AS (lower((identity_data ->> 'email'::text))) STORED,
    id uuid DEFAULT gen_random_uuid() NOT NULL
);


--
-- Name: instances; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.instances (
    id uuid NOT NULL,
    uuid uuid,
    raw_base_config text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: mfa_amr_claims; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.mfa_amr_claims (
    session_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    authentication_method text NOT NULL,
    id uuid NOT NULL
);


--
-- Name: mfa_challenges; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.mfa_challenges (
    id uuid NOT NULL,
    factor_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone,
    ip_address inet NOT NULL,
    otp_code text,
    web_authn_session_data jsonb
);


--
-- Name: mfa_factors; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.mfa_factors (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    friendly_name text,
    factor_type auth.factor_type NOT NULL,
    status auth.factor_status NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    secret text,
    phone text,
    last_challenged_at timestamp with time zone,
    web_authn_credential jsonb,
    web_authn_aaguid uuid,
    last_webauthn_challenge_data jsonb
);


--
-- Name: mfa_recovery_code_sets; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.mfa_recovery_code_sets (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    mfa_factor_id uuid NOT NULL,
    failed_verification_count integer DEFAULT 0 NOT NULL,
    verification_locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mfa_recovery_code_sets_failed_verification_count_check CHECK ((failed_verification_count >= 0))
);


--
-- Name: mfa_recovery_codes; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.mfa_recovery_codes (
    id uuid NOT NULL,
    mfa_recovery_code_set_id uuid NOT NULL,
    code_hash text NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: oauth_authorizations; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.oauth_authorizations (
    id uuid NOT NULL,
    authorization_id text NOT NULL,
    client_id uuid NOT NULL,
    user_id uuid,
    redirect_uri text NOT NULL,
    scope text NOT NULL,
    state text,
    resource text,
    code_challenge text,
    code_challenge_method auth.code_challenge_method,
    response_type auth.oauth_response_type DEFAULT 'code'::auth.oauth_response_type NOT NULL,
    status auth.oauth_authorization_status DEFAULT 'pending'::auth.oauth_authorization_status NOT NULL,
    authorization_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:03:00'::interval) NOT NULL,
    approved_at timestamp with time zone,
    nonce text,
    CONSTRAINT oauth_authorizations_authorization_code_length CHECK ((char_length(authorization_code) <= 255)),
    CONSTRAINT oauth_authorizations_code_challenge_length CHECK ((char_length(code_challenge) <= 128)),
    CONSTRAINT oauth_authorizations_expires_at_future CHECK ((expires_at > created_at)),
    CONSTRAINT oauth_authorizations_nonce_length CHECK ((char_length(nonce) <= 255)),
    CONSTRAINT oauth_authorizations_redirect_uri_length CHECK ((char_length(redirect_uri) <= 2048)),
    CONSTRAINT oauth_authorizations_resource_length CHECK ((char_length(resource) <= 2048)),
    CONSTRAINT oauth_authorizations_scope_length CHECK ((char_length(scope) <= 4096)),
    CONSTRAINT oauth_authorizations_state_length CHECK ((char_length(state) <= 4096))
);


--
-- Name: oauth_client_states; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.oauth_client_states (
    id uuid NOT NULL,
    provider_type text NOT NULL,
    code_verifier text,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: oauth_clients; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.oauth_clients (
    id uuid NOT NULL,
    client_secret_hash text,
    registration_type auth.oauth_registration_type NOT NULL,
    redirect_uris text NOT NULL,
    grant_types text NOT NULL,
    client_name text,
    client_uri text,
    logo_uri text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    client_type auth.oauth_client_type DEFAULT 'confidential'::auth.oauth_client_type NOT NULL,
    token_endpoint_auth_method text NOT NULL,
    CONSTRAINT oauth_clients_client_name_length CHECK ((char_length(client_name) <= 1024)),
    CONSTRAINT oauth_clients_client_uri_length CHECK ((char_length(client_uri) <= 2048)),
    CONSTRAINT oauth_clients_logo_uri_length CHECK ((char_length(logo_uri) <= 2048)),
    CONSTRAINT oauth_clients_token_endpoint_auth_method_check CHECK ((token_endpoint_auth_method = ANY (ARRAY['client_secret_basic'::text, 'client_secret_post'::text, 'none'::text])))
);


--
-- Name: oauth_consents; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.oauth_consents (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    client_id uuid NOT NULL,
    scopes text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT oauth_consents_revoked_after_granted CHECK (((revoked_at IS NULL) OR (revoked_at >= granted_at))),
    CONSTRAINT oauth_consents_scopes_length CHECK ((char_length(scopes) <= 2048)),
    CONSTRAINT oauth_consents_scopes_not_empty CHECK ((char_length(TRIM(BOTH FROM scopes)) > 0))
);


--
-- Name: one_time_tokens; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.one_time_tokens (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    token_type auth.one_time_token_type NOT NULL,
    token_hash text NOT NULL,
    relates_to text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT one_time_tokens_token_hash_check CHECK ((char_length(token_hash) > 0))
);


--
-- Name: refresh_tokens; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.refresh_tokens (
    instance_id uuid,
    id bigint NOT NULL,
    token character varying(255),
    user_id character varying(255),
    revoked boolean,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    parent character varying(255),
    session_id uuid
);


--
-- Name: refresh_tokens_id_seq; Type: SEQUENCE; Schema: auth; Owner: -
--

CREATE SEQUENCE auth.refresh_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: refresh_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: auth; Owner: -
--

ALTER SEQUENCE auth.refresh_tokens_id_seq OWNED BY auth.refresh_tokens.id;


--
-- Name: saml_providers; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.saml_providers (
    id uuid NOT NULL,
    sso_provider_id uuid NOT NULL,
    entity_id text NOT NULL,
    metadata_xml text NOT NULL,
    metadata_url text,
    attribute_mapping jsonb,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    name_id_format text,
    CONSTRAINT "entity_id not empty" CHECK ((char_length(entity_id) > 0)),
    CONSTRAINT "metadata_url not empty" CHECK (((metadata_url = NULL::text) OR (char_length(metadata_url) > 0))),
    CONSTRAINT "metadata_xml not empty" CHECK ((char_length(metadata_xml) > 0))
);


--
-- Name: saml_relay_states; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.saml_relay_states (
    id uuid NOT NULL,
    sso_provider_id uuid NOT NULL,
    request_id text NOT NULL,
    for_email text,
    redirect_to text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    flow_state_id uuid,
    CONSTRAINT "request_id not empty" CHECK ((char_length(request_id) > 0))
);


--
-- Name: schema_migrations; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.schema_migrations (
    version character varying(255) NOT NULL
);


--
-- Name: scim_tokens; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.scim_tokens (
    id uuid NOT NULL,
    sso_provider_id uuid NOT NULL,
    token_hash text NOT NULL,
    prefix text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    last_used_at timestamp with time zone,
    CONSTRAINT scim_tokens_expires_at_future CHECK (((expires_at IS NULL) OR (expires_at > created_at))),
    CONSTRAINT scim_tokens_revoked_after_created CHECK (((revoked_at IS NULL) OR (revoked_at >= created_at))),
    CONSTRAINT scim_tokens_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: scim_users; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.scim_users (
    id uuid NOT NULL,
    sso_provider_id uuid NOT NULL,
    user_id uuid,
    resource jsonb NOT NULL,
    user_name text GENERATED ALWAYS AS (lower((resource ->> 'userName'::text))) STORED NOT NULL,
    external_id text GENERATED ALWAYS AS ((resource ->> 'externalId'::text)) STORED,
    active boolean GENERATED ALWAYS AS (COALESCE(((resource ->> 'active'::text))::boolean, true)) STORED NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


--
-- Name: sessions; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.sessions (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    factor_id uuid,
    aal auth.aal_level,
    not_after timestamp with time zone,
    refreshed_at timestamp without time zone,
    user_agent text,
    ip inet,
    tag text,
    oauth_client_id uuid,
    refresh_token_hmac_key text,
    refresh_token_counter bigint,
    scopes text,
    CONSTRAINT sessions_scopes_length CHECK ((char_length(scopes) <= 4096))
);


--
-- Name: sso_domains; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.sso_domains (
    id uuid NOT NULL,
    sso_provider_id uuid NOT NULL,
    domain text NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    CONSTRAINT "domain not empty" CHECK ((char_length(domain) > 0))
);


--
-- Name: sso_providers; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.sso_providers (
    id uuid NOT NULL,
    resource_id text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    disabled boolean,
    CONSTRAINT "resource_id not empty" CHECK (((resource_id = NULL::text) OR (char_length(resource_id) > 0)))
);


--
-- Name: users; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.users (
    instance_id uuid,
    id uuid NOT NULL,
    aud character varying(255),
    role character varying(255),
    email character varying(255),
    encrypted_password character varying(255),
    email_confirmed_at timestamp with time zone,
    invited_at timestamp with time zone,
    confirmation_token character varying(255),
    confirmation_sent_at timestamp with time zone,
    recovery_token character varying(255),
    recovery_sent_at timestamp with time zone,
    email_change_token_new character varying(255),
    email_change character varying(255),
    email_change_sent_at timestamp with time zone,
    last_sign_in_at timestamp with time zone,
    raw_app_meta_data jsonb,
    raw_user_meta_data jsonb,
    is_super_admin boolean,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    phone text DEFAULT NULL::character varying,
    phone_confirmed_at timestamp with time zone,
    phone_change text DEFAULT ''::character varying,
    phone_change_token character varying(255) DEFAULT ''::character varying,
    phone_change_sent_at timestamp with time zone,
    confirmed_at timestamp with time zone GENERATED ALWAYS AS (LEAST(email_confirmed_at, phone_confirmed_at)) STORED,
    email_change_token_current character varying(255) DEFAULT ''::character varying,
    email_change_confirm_status smallint DEFAULT 0,
    banned_until timestamp with time zone,
    reauthentication_token character varying(255) DEFAULT ''::character varying,
    reauthentication_sent_at timestamp with time zone,
    is_sso_user boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone,
    is_anonymous boolean DEFAULT false NOT NULL,
    CONSTRAINT users_email_change_confirm_status_check CHECK (((email_change_confirm_status >= 0) AND (email_change_confirm_status <= 2)))
);


--
-- Name: webauthn_challenges; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.webauthn_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    challenge_type text NOT NULL,
    session_data jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT webauthn_challenges_challenge_type_check CHECK ((challenge_type = ANY (ARRAY['signup'::text, 'registration'::text, 'authentication'::text])))
);


--
-- Name: webauthn_credentials; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.webauthn_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    credential_id bytea NOT NULL,
    public_key bytea NOT NULL,
    attestation_type text DEFAULT ''::text NOT NULL,
    aaguid uuid,
    sign_count bigint DEFAULT 0 NOT NULL,
    transports jsonb DEFAULT '[]'::jsonb NOT NULL,
    backup_eligible boolean DEFAULT false NOT NULL,
    backed_up boolean DEFAULT false NOT NULL,
    friendly_name text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone
);


--
-- Name: _prisma_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public._prisma_migrations (
    id character varying(36) NOT NULL,
    checksum character varying(64) NOT NULL,
    finished_at timestamp with time zone,
    migration_name character varying(255) NOT NULL,
    logs text,
    rolled_back_at timestamp with time zone,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_steps_count integer DEFAULT 0 NOT NULL
);


--
-- Name: advisor_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.advisor_profiles (
    id uuid NOT NULL,
    assigned_sub_city_id uuid NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    assignment_status public."AssignmentStatus" DEFAULT 'active'::public."AssignmentStatus" NOT NULL,
    blocked_by_id uuid,
    blocked_at timestamp(6) with time zone,
    block_reason text,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: agreement_code_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreement_code_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    city_id uuid NOT NULL,
    prefix text NOT NULL,
    quantity integer NOT NULL,
    issued_by_id uuid NOT NULL,
    issued_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    note text
);


--
-- Name: agreement_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreement_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    serial_number text NOT NULL,
    status public."AgreementCodeStatus" DEFAULT 'issued'::public."AgreementCodeStatus" NOT NULL,
    allocated_to_id uuid,
    allocated_at timestamp(6) with time zone,
    agreement_id uuid,
    consumed_at timestamp(6) with time zone,
    voided_at timestamp(6) with time zone,
    voided_by_id uuid,
    void_reason text,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: agreement_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreement_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    actor_role public."UserRole" NOT NULL,
    type public."AgreementEventType" NOT NULL,
    occurred_at timestamp(6) with time zone NOT NULL,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    showing_request_id uuid,
    lead_id uuid,
    status public."AgreementStatus" DEFAULT 'draft'::public."AgreementStatus" NOT NULL,
    filled_by_id uuid,
    owner_name text,
    owner_phone text,
    tenant_name text,
    tenant_phone text,
    agreed_amount numeric(15,2),
    lease_period_months integer,
    other_terms text,
    tenant_signed_at timestamp(6) with time zone,
    owner_signed_at timestamp(6) with time zone,
    photo_document_id uuid,
    device_filled_at timestamp(6) with time zone,
    fill_lat numeric(10,7),
    fill_lng numeric(10,7),
    client_draft_id text,
    transaction_id uuid,
    verified_at timestamp(6) with time zone,
    verified_by_id uuid,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action public."AuditAction" NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    actor_id uuid,
    old_value jsonb,
    new_value jsonb,
    ip_address text,
    note text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: boost_bank_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.boost_bank_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bank_name text NOT NULL,
    account_name text NOT NULL,
    account_number text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: boost_packages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.boost_packages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label text NOT NULL,
    duration_days integer NOT NULL,
    price_etb numeric(15,2) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: broker_applications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.broker_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    applicant_id uuid NOT NULL,
    phone text NOT NULL,
    sub_city_id uuid NOT NULL,
    note text,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    property_count integer DEFAULT 0 NOT NULL,
    rejection_reason text,
    reviewed_by_id uuid,
    reviewed_at timestamp with time zone,
    full_name text,
    email text,
    company_name text,
    years_experience text,
    national_id_number text,
    business_license_no text,
    national_id_url text,
    profile_photo_url text,
    business_license_url text,
    additional_docs jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: calendar_slots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    slot_type public."CalendarSlotType" NOT NULL,
    start_at timestamp(6) with time zone NOT NULL,
    end_at timestamp(6) with time zone NOT NULL,
    showing_request_id uuid,
    blocked_by_id uuid,
    note text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: call_center_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.call_center_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    city_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: call_center_on_behalf_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.call_center_on_behalf_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid,
    offer_id uuid,
    listing_id uuid,
    action_type public."CallCenterActionType" NOT NULL,
    on_behalf_of public."CallCenterOnBehalfParty" NOT NULL,
    counter_amount numeric(15,2),
    call_outcome public."CallCenterActionOutcome" NOT NULL,
    verbal_consent_note text NOT NULL,
    call_reference text,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: callbacks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.callbacks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_identity_id uuid NOT NULL,
    lead_id uuid,
    listing_id uuid,
    contact_attempt_id uuid,
    property_request_id uuid,
    reason public."CallbackReason" NOT NULL,
    due_at timestamp(6) with time zone NOT NULL,
    notes text,
    status public."CallbackStatus" DEFAULT 'scheduled'::public."CallbackStatus" NOT NULL,
    completed_at timestamp(6) with time zone,
    assigned_to_id uuid,
    created_by_id uuid,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);


--
-- Name: cities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    anti_leakage_threshold_etb numeric(15,2),
    country text DEFAULT 'Ethiopia'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    timezone text DEFAULT 'Africa/Addis_Ababa'::text NOT NULL
);


--
-- Name: city_admin_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.city_admin_profiles (
    id uuid NOT NULL,
    assigned_city_id uuid NOT NULL,
    bank_account_number text,
    bank_name text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    assignment_status public."AssignmentStatus" DEFAULT 'active'::public."AssignmentStatus" NOT NULL,
    block_reason text,
    blocked_at timestamp(6) with time zone,
    blocked_by_id uuid
);


--
-- Name: city_finance_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.city_finance_profiles (
    id uuid NOT NULL,
    assigned_city_id uuid NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    assignment_status public."AssignmentStatus" DEFAULT 'active'::public."AssignmentStatus" NOT NULL,
    block_reason text,
    blocked_at timestamp(6) with time zone,
    blocked_by_id uuid
);


--
-- Name: commission_rule_proposals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commission_rule_proposals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    city_id uuid NOT NULL,
    contract_type text NOT NULL,
    listing_source text NOT NULL,
    total_commission_pct numeric(5,4) NOT NULL,
    company_pct numeric(5,4) NOT NULL,
    city_pct numeric(5,4) NOT NULL,
    subcity_pct numeric(5,4) NOT NULL,
    broker_pct numeric(5,4) NOT NULL,
    reason text,
    status text DEFAULT 'pending'::text NOT NULL,
    proposed_by_id uuid NOT NULL,
    review_note text,
    reviewed_by_id uuid,
    reviewed_at timestamp with time zone,
    published_rule_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT commission_rule_proposals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: commission_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commission_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    city_id uuid,
    contract_type public."ContractType" NOT NULL,
    listing_source public."ListingSource" NOT NULL,
    total_commission_pct numeric(5,4) NOT NULL,
    company_pct numeric(5,4) NOT NULL,
    city_pct numeric(5,4) NOT NULL,
    subcity_pct numeric(5,4) NOT NULL,
    broker_pct numeric(5,4) NOT NULL,
    effective_from timestamp(6) with time zone NOT NULL,
    effective_to timestamp(6) with time zone,
    created_by_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT commission_rules_effective_order CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
    CONSTRAINT commission_rules_split_sum_1 CHECK (((((company_pct + city_pct) + subcity_pct) + broker_pct) = 1.0000)),
    CONSTRAINT commission_rules_total_pct_bounds CHECK (((total_commission_pct > (0)::numeric) AND (total_commission_pct <= 1.0000)))
);


--
-- Name: company_payment_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_payment_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    city_id uuid NOT NULL,
    kind public."CompanyPaymentAccountKind" NOT NULL,
    provider_name text NOT NULL,
    account_name text NOT NULL,
    account_number text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: contact_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contact_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    prospect_contact text,
    device_id text,
    authenticated_prospect_id uuid,
    status public."ContactAttemptStatus" DEFAULT 'pending'::public."ContactAttemptStatus" NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    converted_lead_id uuid,
    converted_at timestamp(6) with time zone,
    converted_by_id uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    customer_identity_id uuid
);

ALTER TABLE ONLY public.contact_attempts FORCE ROW LEVEL SECURITY;


--
-- Name: customer_contact_points; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_contact_points (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_identity_id uuid NOT NULL,
    channel public."CustomerContactChannel" NOT NULL,
    value text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: customer_identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    preferred_channel public."CustomerContactChannel",
    preferred_language public."PreferredLanguage"
);


--
-- Name: device_push_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_push_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    expo_token text NOT NULL,
    platform text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: disputes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.disputes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    showing_request_id uuid NOT NULL,
    frozen_amount numeric(15,2) NOT NULL,
    reason text NOT NULL,
    status public."DisputeResolution" DEFAULT 'pending'::public."DisputeResolution" NOT NULL,
    resolution_note text,
    resolved_by_id uuid,
    resolved_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: identity_verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.identity_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    status public."VerificationStatus" DEFAULT 'pending'::public."VerificationStatus" NOT NULL,
    document_url text NOT NULL,
    document_hash text,
    reviewed_by_id uuid,
    reviewed_at timestamp(6) with time zone,
    rejection_reason text,
    submitted_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: in_app_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.in_app_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipient_id uuid NOT NULL,
    template_id text NOT NULL,
    payload jsonb NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    deep_link text,
    is_read boolean DEFAULT false NOT NULL,
    read_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_number text NOT NULL,
    transaction_id uuid NOT NULL,
    status public."InvoiceStatus" DEFAULT 'active'::public."InvoiceStatus" NOT NULL,
    issued_by_id uuid,
    issued_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: lead_submission_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lead_submission_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ip text,
    device_id text,
    phone text NOT NULL,
    listing_id uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: leads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    prospect_name text NOT NULL,
    prospect_contact text NOT NULL,
    prospect_email text,
    message text NOT NULL,
    allow_direct_call boolean DEFAULT false NOT NULL,
    authenticated_prospect_id uuid,
    assigned_subcity_admin_id uuid,
    status public."LeadStatus" DEFAULT 'new'::public."LeadStatus" NOT NULL,
    unlocked_at timestamp(6) with time zone,
    sla_due_at timestamp(6) with time zone,
    sla_breached boolean DEFAULT false NOT NULL,
    escalated_at timestamp(6) with time zone,
    tc_accepted_at timestamp(6) with time zone NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    budget_confirmed boolean DEFAULT false NOT NULL,
    desired_move_in_date timestamp(6) with time zone,
    occupant_count integer,
    qualification_notes text,
    qualified_at timestamp(6) with time zone,
    qualified_by_id uuid,
    city_id uuid,
    sub_city_id uuid,
    source public."LeadSource" DEFAULT 'contact'::public."LeadSource" NOT NULL,
    owning_advisor_id uuid,
    customer_identity_id uuid,
    qualification_source_lead_id uuid,
    closure_reason public."LeadClosureReason",
    closure_note text,
    closed_at timestamp(6) with time zone,
    closed_by_id uuid
);


--
-- Name: lease_contracts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lease_contracts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    closing_subcity_admin_id uuid,
    lease_start timestamp(6) with time zone NOT NULL,
    lease_end timestamp(6) with time zone NOT NULL,
    renewal_due_at timestamp(6) with time zone,
    renewal_notified_at timestamp(6) with time zone,
    renewal_status public."RenewalStatus" DEFAULT 'upcoming'::public."RenewalStatus" NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ledger_adjustments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ledger_adjustments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid NOT NULL,
    kind public."AdjustmentKind" NOT NULL,
    amount numeric(15,2),
    recipient_id uuid,
    reason text NOT NULL,
    status public."AdjustmentStatus" DEFAULT 'pending'::public."AdjustmentStatus" NOT NULL,
    requested_by_id uuid NOT NULL,
    approved_by_id uuid,
    resolved_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: legal_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.legal_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    doc_type public."LegalDocumentType" NOT NULL,
    listing_id uuid,
    lease_contract_id uuid,
    storage_url text NOT NULL,
    file_hash text,
    signed_by_id uuid,
    signed_at timestamp(6) with time zone,
    expires_at timestamp(6) with time zone,
    is_active boolean DEFAULT true NOT NULL,
    uploaded_by_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: lister_verification_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lister_verification_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    trigger public."ListerVerificationTrigger" NOT NULL,
    status public."ListerVerificationTaskStatus" DEFAULT 'open'::public."ListerVerificationTaskStatus" NOT NULL,
    offer_id uuid,
    lead_id uuid,
    sla_due_at timestamp(6) with time zone NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    outcome public."ListerVerificationOutcome",
    resolution_note text,
    resolved_by_id uuid,
    resolved_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL
);


--
-- Name: listing_boost_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_boost_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    requested_by_id uuid NOT NULL,
    amount numeric(15,2),
    duration_days integer DEFAULT 7 NOT NULL,
    status public."PaymentStatus" DEFAULT 'pending'::public."PaymentStatus" NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp(6) with time zone,
    package_id uuid,
    bank_account_id uuid,
    bank_name text,
    bank_reference text,
    payment_channel public."PaymentChannel" DEFAULT 'bank_transfer'::public."PaymentChannel",
    approved_by_id uuid,
    approved_at timestamp with time zone
);


--
-- Name: listing_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    storage_url text NOT NULL,
    watermark_status public."WatermarkStatus" DEFAULT 'pending'::public."WatermarkStatus" NOT NULL,
    watermarked_url text,
    upload_source public."MediaUploadSource" NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    uploaded_by_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    media_type public."MediaType" DEFAULT 'image'::public."MediaType" NOT NULL,
    provider public."MediaProvider" DEFAULT 'supabase'::public."MediaProvider" NOT NULL,
    status public."MediaAssetStatus" DEFAULT 'ready'::public."MediaAssetStatus" NOT NULL,
    size_bytes integer
);


--
-- Name: listing_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    reporter_id uuid,
    reasons text[] DEFAULT '{}'::text[] NOT NULL,
    note text,
    status public."ListingReportStatus" DEFAULT 'pending'::public."ListingReportStatus" NOT NULL,
    reviewed_by_id uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: listing_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listing_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    closing_price numeric(15,2) NOT NULL,
    closed_at timestamp(6) with time zone NOT NULL,
    executed_by_id uuid NOT NULL,
    listing_source public."ListingSource" NOT NULL,
    buyer_name text,
    buyer_phone text,
    contract_type public."ContractType",
    payment_channel public."PaymentChannel",
    payment_reference text,
    remarks text,
    total_commission numeric(15,2),
    verification_status public."DealVerificationStatus" DEFAULT 'pending_financial_verification'::public."DealVerificationStatus" NOT NULL,
    verified_at timestamp(6) with time zone,
    verified_by_id uuid,
    commission_rule_id uuid,
    city_id uuid,
    sub_city_id uuid,
    seller_name text,
    seller_phone text,
    lead_id uuid,
    payment_account_id uuid,
    offer_id uuid,
    accepted_offer_amount numeric(15,2),
    verified_via public."VerifiedVia",
    manual_override_reason text,
    tenant_confirmation_status public."TenantConfirmationStatus" DEFAULT 'not_required'::public."TenantConfirmationStatus" NOT NULL,
    tenant_confirmed_at timestamp(6) with time zone,
    variance_approved_by_id uuid,
    variance_approved_at timestamp(6) with time zone,
    variance_approval_reason text
);


--
-- Name: listings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.listings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    description text,
    price numeric(15,2) NOT NULL,
    property_type public."PropertyType" NOT NULL,
    purpose public."ListingPurpose" NOT NULL,
    sub_city_id uuid NOT NULL,
    status public."ListingStatus" DEFAULT 'draft'::public."ListingStatus" NOT NULL,
    listing_tier public."ListingTier" DEFAULT 'tier_1_free'::public."ListingTier" NOT NULL,
    is_public boolean DEFAULT false NOT NULL,
    activated_at timestamp(6) with time zone,
    is_boosted boolean DEFAULT false NOT NULL,
    boosted_at timestamp(6) with time zone,
    listing_source public."ListingSource" NOT NULL,
    ownership_verification_status public."VerificationStatus" DEFAULT 'unverified'::public."VerificationStatus" NOT NULL,
    ownership_verified_at timestamp(6) with time zone,
    expires_at timestamp(6) with time zone,
    last_renewed_at timestamp(6) with time zone,
    is_demoted boolean DEFAULT false NOT NULL,
    last_verified_at timestamp(6) with time zone,
    last_owner_contact_at timestamp(6) with time zone,
    lat numeric(10,7),
    lng numeric(10,7),
    deleted_at timestamp(6) with time zone,
    archived_at timestamp(6) with time zone,
    owner_id uuid NOT NULL,
    sourcing_admin_id uuid,
    local_broker_id uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone NOT NULL,
    fomo_expires_at timestamp(6) with time zone,
    is_negotiable boolean DEFAULT false NOT NULL,
    show_map boolean DEFAULT false NOT NULL,
    rejection_reason text,
    is_high_value boolean DEFAULT false NOT NULL,
    construction_status public."ConstructionStatus" DEFAULT 'ready_to_move'::public."ConstructionStatus" NOT NULL,
    is_single_unit boolean DEFAULT true NOT NULL,
    deal_price numeric,
    deal_expires_at timestamp with time zone,
    deal_started_at timestamp with time zone,
    reserved_at timestamp(6) with time zone,
    reserved_deadline_at timestamp(6) with time zone,
    reservation_extension_used boolean DEFAULT false NOT NULL,
    reverification_flagged_at timestamp(6) with time zone,
    CONSTRAINT listings_deal_price_below_asking CHECK (((deal_price IS NULL) OR (deal_price < price)))
);


--
-- Name: local_broker_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.local_broker_profiles (
    id uuid NOT NULL,
    primary_sub_city_id uuid NOT NULL,
    managed_by_subcity_admin_id uuid NOT NULL,
    tier public."BrokerTier" DEFAULT 'standard'::public."BrokerTier" NOT NULL,
    performance_rating numeric(3,2) DEFAULT 5.00 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    compliance_flag boolean DEFAULT false NOT NULL,
    note text,
    additional_info jsonb DEFAULT '{}'::jsonb,
    assignment_status public."AssignmentStatus" DEFAULT 'active'::public."AssignmentStatus" NOT NULL,
    block_reason text,
    blocked_at timestamp(6) with time zone,
    blocked_by_id uuid
);


--
-- Name: mobile_listing_media; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.mobile_listing_media AS
 SELECT lm.listing_id,
    lm.storage_url,
    lm.is_primary,
    lm.sort_order,
    lm.media_type
   FROM (public.listing_media lm
     JOIN public.listings l ON ((l.id = lm.listing_id)))
  WHERE ((l.is_public = true) AND (l.status = 'active'::public."ListingStatus") AND (l.deleted_at IS NULL) AND (lm.status = 'ready'::public."MediaAssetStatus"));


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    full_name text NOT NULL,
    phone_number text,
    role public."UserRole" DEFAULT 'tenant'::public."UserRole" NOT NULL,
    identity_verification_status public."VerificationStatus" DEFAULT 'unverified'::public."VerificationStatus" NOT NULL,
    identity_verified_at timestamp(6) with time zone,
    deleted_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    assignment_status public."AssignmentStatus" DEFAULT 'active'::public."AssignmentStatus" NOT NULL,
    is_owner boolean DEFAULT false NOT NULL,
    avatar_url text,
    notification_prefs jsonb,
    email text
);


--
-- Name: property_metadata; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.property_metadata (
    id uuid NOT NULL,
    karta_id text,
    woreda text,
    bedrooms integer DEFAULT 0 NOT NULL,
    bathrooms integer DEFAULT 0 NOT NULL,
    area_sqm numeric(10,2),
    floor_count integer DEFAULT 0 NOT NULL,
    is_furnished boolean DEFAULT false NOT NULL,
    has_parking boolean DEFAULT false NOT NULL,
    has_generator boolean DEFAULT false NOT NULL,
    has_water_tank boolean DEFAULT false NOT NULL,
    has_elevator boolean DEFAULT false NOT NULL,
    has_security_guard boolean DEFAULT false NOT NULL,
    has_balcony_terrace boolean DEFAULT false NOT NULL,
    utilities_status jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    kitchens integer,
    nearby_schools text[],
    nearby_hospitals text[],
    nearby_markets text[]
);


--
-- Name: sub_cities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sub_cities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    city_id uuid NOT NULL,
    name text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    polygon jsonb,
    slug text
);


--
-- Name: mobile_listings; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.mobile_listings AS
 SELECT l.id,
    l.title,
    l.description,
    l.price,
    l.property_type,
    l.purpose,
    l.is_boosted,
    l.is_demoted,
    l.listing_tier,
    l.ownership_verification_status,
    l.construction_status,
    l.is_negotiable,
    l.show_map,
        CASE
            WHEN (l.show_map OR (l.lat IS NULL)) THEN (l.lat)::double precision
            ELSE ((l.lat)::double precision + ((j.dist_m * cos(j.angle)) / (111320.0)::double precision))
        END AS lat,
        CASE
            WHEN (l.show_map OR (l.lng IS NULL) OR (l.lat IS NULL)) THEN (l.lng)::double precision
            ELSE ((l.lng)::double precision + ((j.dist_m * sin(j.angle)) / ((111320.0)::double precision * cos(radians((l.lat)::double precision)))))
        END AS lng,
    l.activated_at,
    l.last_renewed_at,
    l.created_at,
    sc.name AS subcity_name,
    c.name AS city_name,
    pm.bedrooms,
    pm.bathrooms,
    pm.kitchens,
    pm.area_sqm,
    pm.floor_count,
    pm.woreda,
    pm.nearby_schools,
    pm.nearby_hospitals,
    pm.nearby_markets,
    pm.has_parking,
    pm.has_generator,
    pm.has_water_tank,
    pm.has_elevator,
    pm.has_security_guard,
    pm.has_balcony_terrace,
    pm.is_furnished,
    o.full_name AS owner_name,
        CASE
            WHEN (l.price < (40000)::numeric) THEN o.phone_number
            ELSE NULL::text
        END AS owner_phone,
    l.deal_price,
    l.deal_expires_at
   FROM (((((public.listings l
     JOIN public.sub_cities sc ON ((sc.id = l.sub_city_id)))
     JOIN public.cities c ON ((c.id = sc.city_id)))
     LEFT JOIN public.property_metadata pm ON ((pm.id = l.id)))
     LEFT JOIN public.profiles o ON ((o.id = l.owner_id)))
     CROSS JOIN LATERAL ( SELECT (((((abs((((('x'::text || substr(md5(((l.id)::text || 'bearing'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (2)::double precision) * pi()) AS angle,
            ((120.0)::double precision + ((((abs((((('x'::text || substr(md5(((l.id)::text || 'dist'::text)), 1, 8)))::bit(32))::integer)::bigint) % (100000)::bigint))::double precision / (100000.0)::double precision) * (130.0)::double precision)) AS dist_m) j)
  WHERE ((l.is_public = true) AND (l.status = 'active'::public."ListingStatus") AND (l.deleted_at IS NULL));


--
-- Name: mobile_sub_cities; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.mobile_sub_cities AS
 SELECT sc.id,
    sc.name AS subcity_name,
    c.name AS city_name,
    sc.city_id
   FROM (public.sub_cities sc
     JOIN public.cities c ON ((c.id = sc.city_id)));


--
-- Name: notification_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel public."NotificationChannel" NOT NULL,
    status public."NotificationStatus" DEFAULT 'queued'::public."NotificationStatus" NOT NULL,
    recipient text NOT NULL,
    template text NOT NULL,
    payload jsonb NOT NULL,
    entity_type text,
    entity_id uuid,
    provider_message_id text,
    sent_at timestamp(6) with time zone,
    delivered_at timestamp(6) with time zone,
    failed_at timestamp(6) with time zone,
    failure_reason text,
    retry_count integer DEFAULT 0 NOT NULL,
    alert_sent boolean DEFAULT false NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: offer_advisor_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.offer_advisor_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offer_id uuid NOT NULL,
    advisor_id uuid,
    type public."OfferAdvisorActionType" NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: offer_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.offer_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offer_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    actor_role public."OfferActorRole" NOT NULL,
    type public."OfferEventType" NOT NULL,
    amount numeric(15,2),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_type public."OfferActorType" DEFAULT 'self'::public."OfferActorType" NOT NULL,
    on_behalf_agent_id uuid,
    call_record_id uuid
);


--
-- Name: offers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    occupant_count integer NOT NULL,
    move_in_date date NOT NULL,
    move_in_end_date date,
    lease_duration_months integer,
    occupant_type public."OccupantType",
    has_pets boolean DEFAULT false NOT NULL,
    initial_amount numeric(15,2) NOT NULL,
    current_amount numeric(15,2) NOT NULL,
    status public."OfferStatus" DEFAULT 'awaiting_owner'::public."OfferStatus" NOT NULL,
    last_actor_role public."OfferActorRole" DEFAULT 'tenant'::public."OfferActorRole" NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_advisor_id uuid,
    is_single_unit boolean DEFAULT true NOT NULL,
    reminder_sent_at timestamp with time zone,
    backup_queued_at timestamp(6) with time zone,
    ghost_at timestamp(6) with time zone,
    lead_id uuid
);


--
-- Name: ownership_verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ownership_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    status public."VerificationStatus" DEFAULT 'pending'::public."VerificationStatus" NOT NULL,
    document_url text NOT NULL,
    document_hash text,
    reviewed_by_id uuid,
    reviewed_at timestamp(6) with time zone,
    rejection_reason text,
    submitted_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid NOT NULL,
    channel public."PaymentChannel" NOT NULL,
    status public."PaymentStatus" DEFAULT 'pending'::public."PaymentStatus" NOT NULL,
    amount numeric(15,2) NOT NULL,
    currency text DEFAULT 'ETB'::text NOT NULL,
    idempotency_key text,
    paid_by_id uuid,
    confirmed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: payout_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payout_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payee_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    amount numeric(15,2) NOT NULL,
    status public."PayoutStatus" DEFAULT 'pending'::public."PayoutStatus" NOT NULL,
    payout_type public."PayoutType" NOT NULL,
    bank_reference_id text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    resolved_at timestamp(6) with time zone,
    resolved_by_id uuid,
    payment_channel public."PaymentChannel",
    payment_date timestamp(6) with time zone,
    payment_reference text,
    remarks text,
    city_id uuid,
    sub_city_id uuid
);


--
-- Name: property_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.property_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    prospect_name text,
    prospect_contact text,
    device_id text,
    authenticated_prospect_id uuid,
    customer_identity_id uuid,
    saved_search_id uuid,
    purpose public."ListingPurpose",
    property_types public."PropertyType"[],
    sub_city_id uuid,
    city_id uuid,
    budget_min numeric(15,2),
    budget_max numeric(15,2),
    bedrooms_min integer,
    bathrooms_min integer,
    area_min integer,
    area_max integer,
    move_in_from date,
    move_in_to date,
    occupant_count integer,
    notes text,
    status public."PropertyRequestStatus" DEFAULT 'pending'::public."PropertyRequestStatus" NOT NULL,
    matched_lead_id uuid,
    matched_at timestamp with time zone,
    matched_by_id uuid,
    closed_reason text,
    closed_at timestamp with time zone,
    closed_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: recently_viewed; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recently_viewed (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    listing_id uuid NOT NULL,
    viewed_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: reservation_conflicts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reservation_conflicts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    winning_agreement_id uuid NOT NULL,
    losing_agreement_id uuid NOT NULL,
    status public."ReservationConflictStatus" DEFAULT 'pending'::public."ReservationConflictStatus" NOT NULL,
    resolution_note text,
    resolved_by_id uuid,
    resolved_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL
);


--
-- Name: saved_searches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saved_searches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    name text NOT NULL,
    filters jsonb NOT NULL,
    last_notified_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: showing_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.showing_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    listing_id uuid NOT NULL,
    client_id uuid NOT NULL,
    assigned_subcity_admin_id uuid,
    status public."ShowingStatus" DEFAULT 'requested'::public."ShowingStatus" NOT NULL,
    owner_confirmed boolean DEFAULT false NOT NULL,
    client_confirmed boolean DEFAULT false NOT NULL,
    is_suspicious_bypass boolean DEFAULT false NOT NULL,
    bypass_note text,
    last_client_interaction_at timestamp(6) with time zone,
    commission_claim_sent_at timestamp(6) with time zone,
    scheduled_at timestamp(6) with time zone,
    tenant_note text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    lead_id uuid,
    listing_transaction_id uuid,
    code_generated_at timestamp(6) with time zone,
    code_verified_at timestamp(6) with time zone,
    verification_code character varying(6),
    assigned_broker_id uuid,
    outcome public."ShowingOutcome",
    start_lat numeric(10,7),
    start_lng numeric(10,7),
    started_at timestamp(6) with time zone,
    city_id uuid,
    sub_city_id uuid,
    assigned_rep_id uuid,
    is_suspicious_location boolean DEFAULT false NOT NULL,
    reminder_sent_at timestamp with time zone
);


--
-- Name: subcity_admin_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subcity_admin_profiles (
    id uuid NOT NULL,
    assigned_sub_city_id uuid NOT NULL,
    subcity_phone_number text,
    bank_account_name text,
    bank_account_number text,
    bank_name text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    blocked_from_showings boolean DEFAULT false NOT NULL,
    assignment_status public."AssignmentStatus" DEFAULT 'active'::public."AssignmentStatus" NOT NULL,
    block_reason text,
    blocked_at timestamp(6) with time zone,
    blocked_by_id uuid
);


--
-- Name: system_configuration; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_configuration (
    id text NOT NULL,
    company_commission_percentage numeric(5,2) DEFAULT 20.0 NOT NULL,
    anti_leakage_threshold_etb numeric(15,2) DEFAULT 30000 NOT NULL,
    boost_cap_per_subcity integer DEFAULT 10 NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    fomo_duration_days integer DEFAULT 5 NOT NULL,
    call_center_phone text,
    contact_attempt_ttl_hours integer DEFAULT 2 NOT NULL,
    company_telegram text,
    company_whatsapp text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_by_id uuid,
    call_center_working_hours jsonb
);


--
-- Name: transaction_ledger_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transaction_ledger_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid,
    recipient_id uuid NOT NULL,
    amount numeric(15,2) NOT NULL,
    entry_type public."LedgerEntryType" NOT NULL,
    note text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: user_favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_favorites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    listing_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: buckets; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.buckets (
    id text NOT NULL,
    name text NOT NULL,
    owner uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    public boolean DEFAULT false,
    avif_autodetection boolean DEFAULT false,
    file_size_limit bigint,
    allowed_mime_types text[],
    owner_id text,
    type storage.buckettype DEFAULT 'STANDARD'::storage.buckettype NOT NULL,
    versioning_status text DEFAULT 'DISABLED'::text NOT NULL,
    lifecycle_configuration jsonb,
    lifecycle_configuration_generation uuid,
    CONSTRAINT buckets_lifecycle_configuration_pair_check CHECK (((lifecycle_configuration IS NULL) = (lifecycle_configuration_generation IS NULL))),
    CONSTRAINT buckets_lifecycle_configuration_shape_check CHECK (((lifecycle_configuration IS NULL) OR ((jsonb_typeof(lifecycle_configuration) = 'object'::text) AND (lifecycle_configuration ? 'rules'::text) AND
CASE
    WHEN (jsonb_typeof((lifecycle_configuration -> 'rules'::text)) = 'array'::text) THEN ((jsonb_array_length((lifecycle_configuration -> 'rules'::text)) >= 1) AND (jsonb_array_length((lifecycle_configuration -> 'rules'::text)) <= 1000))
    ELSE false
END))),
    CONSTRAINT buckets_lifecycle_configuration_standard_only_check CHECK (((type = 'STANDARD'::storage.buckettype) OR ((lifecycle_configuration IS NULL) AND (lifecycle_configuration_generation IS NULL)))),
    CONSTRAINT buckets_versioning_dark_check CHECK ((versioning_status = 'DISABLED'::text)),
    CONSTRAINT buckets_versioning_standard_only_check CHECK (((type = 'STANDARD'::storage.buckettype) OR (versioning_status = 'DISABLED'::text))),
    CONSTRAINT buckets_versioning_status_check CHECK ((versioning_status = ANY (ARRAY['DISABLED'::text, 'ENABLED'::text, 'SUSPENDED'::text])))
);


--
-- Name: buckets_analytics; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.buckets_analytics (
    name text NOT NULL,
    type storage.buckettype DEFAULT 'ANALYTICS'::storage.buckettype NOT NULL,
    format text DEFAULT 'ICEBERG'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    deleted_at timestamp with time zone
);


--
-- Name: buckets_vectors; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.buckets_vectors (
    id text NOT NULL,
    type storage.buckettype DEFAULT 'VECTOR'::storage.buckettype NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: migrations; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.migrations (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    hash character varying(40) NOT NULL,
    executed_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: objects; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.objects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bucket_id text,
    name text,
    owner uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    last_accessed_at timestamp with time zone DEFAULT now(),
    metadata jsonb,
    path_tokens text[] GENERATED ALWAYS AS (string_to_array(name, '/'::text)) STORED,
    version text,
    owner_id text,
    user_metadata jsonb,
    archived_at timestamp with time zone,
    is_delete_marker boolean DEFAULT false NOT NULL,
    is_versioned boolean DEFAULT false NOT NULL
);


--
-- Name: s3_multipart_uploads; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.s3_multipart_uploads (
    id text NOT NULL,
    in_progress_size bigint DEFAULT 0 NOT NULL,
    upload_signature text NOT NULL,
    bucket_id text NOT NULL,
    key text NOT NULL COLLATE pg_catalog."C",
    version text NOT NULL,
    owner_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_metadata jsonb,
    metadata jsonb
);


--
-- Name: s3_multipart_uploads_parts; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.s3_multipart_uploads_parts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    upload_id text NOT NULL,
    size bigint DEFAULT 0 NOT NULL,
    part_number integer NOT NULL,
    bucket_id text NOT NULL,
    key text NOT NULL COLLATE pg_catalog."C",
    etag text NOT NULL,
    owner_id text,
    version text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: vector_indexes; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.vector_indexes (
    id text DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL COLLATE pg_catalog."C",
    bucket_id text NOT NULL,
    data_type text NOT NULL,
    dimension integer NOT NULL,
    distance_metric text NOT NULL,
    metadata_configuration jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: refresh_tokens id; Type: DEFAULT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.refresh_tokens ALTER COLUMN id SET DEFAULT nextval('auth.refresh_tokens_id_seq'::regclass);


--
-- Name: mfa_amr_claims amr_id_pk; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_amr_claims
    ADD CONSTRAINT amr_id_pk PRIMARY KEY (id);


--
-- Name: audit_log_entries audit_log_entries_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.audit_log_entries
    ADD CONSTRAINT audit_log_entries_pkey PRIMARY KEY (id);


--
-- Name: custom_oauth_providers custom_oauth_providers_identifier_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.custom_oauth_providers
    ADD CONSTRAINT custom_oauth_providers_identifier_key UNIQUE (identifier);


--
-- Name: custom_oauth_providers custom_oauth_providers_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.custom_oauth_providers
    ADD CONSTRAINT custom_oauth_providers_pkey PRIMARY KEY (id);


--
-- Name: flow_state flow_state_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.flow_state
    ADD CONSTRAINT flow_state_pkey PRIMARY KEY (id);


--
-- Name: identities identities_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.identities
    ADD CONSTRAINT identities_pkey PRIMARY KEY (id);


--
-- Name: identities identities_provider_id_provider_unique; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.identities
    ADD CONSTRAINT identities_provider_id_provider_unique UNIQUE (provider_id, provider);


--
-- Name: instances instances_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.instances
    ADD CONSTRAINT instances_pkey PRIMARY KEY (id);


--
-- Name: mfa_amr_claims mfa_amr_claims_session_id_authentication_method_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_amr_claims
    ADD CONSTRAINT mfa_amr_claims_session_id_authentication_method_pkey UNIQUE (session_id, authentication_method);


--
-- Name: mfa_challenges mfa_challenges_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_challenges
    ADD CONSTRAINT mfa_challenges_pkey PRIMARY KEY (id);


--
-- Name: mfa_factors mfa_factors_last_challenged_at_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_factors
    ADD CONSTRAINT mfa_factors_last_challenged_at_key UNIQUE (last_challenged_at);


--
-- Name: mfa_factors mfa_factors_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_factors
    ADD CONSTRAINT mfa_factors_pkey PRIMARY KEY (id);


--
-- Name: mfa_recovery_code_sets mfa_recovery_code_sets_mfa_factor_id_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_recovery_code_sets
    ADD CONSTRAINT mfa_recovery_code_sets_mfa_factor_id_key UNIQUE (mfa_factor_id);


--
-- Name: mfa_recovery_code_sets mfa_recovery_code_sets_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_recovery_code_sets
    ADD CONSTRAINT mfa_recovery_code_sets_pkey PRIMARY KEY (id);


--
-- Name: mfa_recovery_code_sets mfa_recovery_code_sets_user_id_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_recovery_code_sets
    ADD CONSTRAINT mfa_recovery_code_sets_user_id_key UNIQUE (user_id);


--
-- Name: mfa_recovery_codes mfa_recovery_codes_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_recovery_codes
    ADD CONSTRAINT mfa_recovery_codes_pkey PRIMARY KEY (id);


--
-- Name: oauth_authorizations oauth_authorizations_authorization_code_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_authorizations
    ADD CONSTRAINT oauth_authorizations_authorization_code_key UNIQUE (authorization_code);


--
-- Name: oauth_authorizations oauth_authorizations_authorization_id_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_authorizations
    ADD CONSTRAINT oauth_authorizations_authorization_id_key UNIQUE (authorization_id);


--
-- Name: oauth_authorizations oauth_authorizations_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_authorizations
    ADD CONSTRAINT oauth_authorizations_pkey PRIMARY KEY (id);


--
-- Name: oauth_client_states oauth_client_states_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_client_states
    ADD CONSTRAINT oauth_client_states_pkey PRIMARY KEY (id);


--
-- Name: oauth_clients oauth_clients_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_clients
    ADD CONSTRAINT oauth_clients_pkey PRIMARY KEY (id);


--
-- Name: oauth_consents oauth_consents_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_consents
    ADD CONSTRAINT oauth_consents_pkey PRIMARY KEY (id);


--
-- Name: oauth_consents oauth_consents_user_client_unique; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_consents
    ADD CONSTRAINT oauth_consents_user_client_unique UNIQUE (user_id, client_id);


--
-- Name: one_time_tokens one_time_tokens_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.one_time_tokens
    ADD CONSTRAINT one_time_tokens_pkey PRIMARY KEY (id);


--
-- Name: refresh_tokens refresh_tokens_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.refresh_tokens
    ADD CONSTRAINT refresh_tokens_pkey PRIMARY KEY (id);


--
-- Name: refresh_tokens refresh_tokens_token_unique; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.refresh_tokens
    ADD CONSTRAINT refresh_tokens_token_unique UNIQUE (token);


--
-- Name: saml_providers saml_providers_entity_id_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.saml_providers
    ADD CONSTRAINT saml_providers_entity_id_key UNIQUE (entity_id);


--
-- Name: saml_providers saml_providers_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.saml_providers
    ADD CONSTRAINT saml_providers_pkey PRIMARY KEY (id);


--
-- Name: saml_relay_states saml_relay_states_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.saml_relay_states
    ADD CONSTRAINT saml_relay_states_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: scim_tokens scim_tokens_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.scim_tokens
    ADD CONSTRAINT scim_tokens_pkey PRIMARY KEY (id);


--
-- Name: scim_users scim_users_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.scim_users
    ADD CONSTRAINT scim_users_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: sso_domains sso_domains_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.sso_domains
    ADD CONSTRAINT sso_domains_pkey PRIMARY KEY (id);


--
-- Name: sso_providers sso_providers_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.sso_providers
    ADD CONSTRAINT sso_providers_pkey PRIMARY KEY (id);


--
-- Name: users users_phone_key; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_phone_key UNIQUE (phone);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: webauthn_challenges webauthn_challenges_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.webauthn_challenges
    ADD CONSTRAINT webauthn_challenges_pkey PRIMARY KEY (id);


--
-- Name: webauthn_credentials webauthn_credentials_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.webauthn_credentials
    ADD CONSTRAINT webauthn_credentials_pkey PRIMARY KEY (id);


--
-- Name: _prisma_migrations _prisma_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public._prisma_migrations
    ADD CONSTRAINT _prisma_migrations_pkey PRIMARY KEY (id);


--
-- Name: advisor_profiles advisor_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advisor_profiles
    ADD CONSTRAINT advisor_profiles_pkey PRIMARY KEY (id);


--
-- Name: agreement_code_batches agreement_code_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_code_batches
    ADD CONSTRAINT agreement_code_batches_pkey PRIMARY KEY (id);


--
-- Name: agreement_codes agreement_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_codes
    ADD CONSTRAINT agreement_codes_pkey PRIMARY KEY (id);


--
-- Name: agreement_events agreement_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_events
    ADD CONSTRAINT agreement_events_pkey PRIMARY KEY (id);


--
-- Name: agreements agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: boost_bank_accounts boost_bank_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boost_bank_accounts
    ADD CONSTRAINT boost_bank_accounts_pkey PRIMARY KEY (id);


--
-- Name: boost_packages boost_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.boost_packages
    ADD CONSTRAINT boost_packages_pkey PRIMARY KEY (id);


--
-- Name: broker_applications broker_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.broker_applications
    ADD CONSTRAINT broker_applications_pkey PRIMARY KEY (id);


--
-- Name: calendar_slots calendar_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_slots
    ADD CONSTRAINT calendar_slots_pkey PRIMARY KEY (id);


--
-- Name: call_center_assignments call_center_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.call_center_assignments
    ADD CONSTRAINT call_center_assignments_pkey PRIMARY KEY (id);


--
-- Name: call_center_on_behalf_actions call_center_on_behalf_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.call_center_on_behalf_actions
    ADD CONSTRAINT call_center_on_behalf_actions_pkey PRIMARY KEY (id);


--
-- Name: callbacks callbacks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT callbacks_pkey PRIMARY KEY (id);


--
-- Name: cities cities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cities
    ADD CONSTRAINT cities_pkey PRIMARY KEY (id);


--
-- Name: city_admin_profiles city_admin_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.city_admin_profiles
    ADD CONSTRAINT city_admin_profiles_pkey PRIMARY KEY (id);


--
-- Name: city_finance_profiles city_finance_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.city_finance_profiles
    ADD CONSTRAINT city_finance_profiles_pkey PRIMARY KEY (id);


--
-- Name: commission_rule_proposals commission_rule_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commission_rule_proposals
    ADD CONSTRAINT commission_rule_proposals_pkey PRIMARY KEY (id);


--
-- Name: commission_rules commission_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commission_rules
    ADD CONSTRAINT commission_rules_pkey PRIMARY KEY (id);


--
-- Name: company_payment_accounts company_payment_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_payment_accounts
    ADD CONSTRAINT company_payment_accounts_pkey PRIMARY KEY (id);


--
-- Name: contact_attempts contact_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_attempts
    ADD CONSTRAINT contact_attempts_pkey PRIMARY KEY (id);


--
-- Name: customer_contact_points customer_contact_points_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_contact_points
    ADD CONSTRAINT customer_contact_points_pkey PRIMARY KEY (id);


--
-- Name: customer_identities customer_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_identities
    ADD CONSTRAINT customer_identities_pkey PRIMARY KEY (id);


--
-- Name: device_push_tokens device_push_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_pkey PRIMARY KEY (id);


--
-- Name: disputes disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_pkey PRIMARY KEY (id);


--
-- Name: identity_verifications identity_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_verifications
    ADD CONSTRAINT identity_verifications_pkey PRIMARY KEY (id);


--
-- Name: in_app_notifications in_app_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.in_app_notifications
    ADD CONSTRAINT in_app_notifications_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: lead_submission_log lead_submission_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lead_submission_log
    ADD CONSTRAINT lead_submission_log_pkey PRIMARY KEY (id);


--
-- Name: leads leads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT leads_pkey PRIMARY KEY (id);


--
-- Name: lease_contracts lease_contracts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lease_contracts
    ADD CONSTRAINT lease_contracts_pkey PRIMARY KEY (id);


--
-- Name: ledger_adjustments ledger_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_adjustments
    ADD CONSTRAINT ledger_adjustments_pkey PRIMARY KEY (id);


--
-- Name: legal_documents legal_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_pkey PRIMARY KEY (id);


--
-- Name: lister_verification_tasks lister_verification_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lister_verification_tasks
    ADD CONSTRAINT lister_verification_tasks_pkey PRIMARY KEY (id);


--
-- Name: listing_boost_records listing_boost_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boost_records
    ADD CONSTRAINT listing_boost_records_pkey PRIMARY KEY (id);


--
-- Name: listing_media listing_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_media
    ADD CONSTRAINT listing_media_pkey PRIMARY KEY (id);


--
-- Name: listing_reports listing_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_pkey PRIMARY KEY (id);


--
-- Name: listing_transactions listing_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT listing_transactions_pkey PRIMARY KEY (id);


--
-- Name: listings listings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT listings_pkey PRIMARY KEY (id);


--
-- Name: local_broker_profiles local_broker_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_broker_profiles
    ADD CONSTRAINT local_broker_profiles_pkey PRIMARY KEY (id);


--
-- Name: notification_logs notification_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_logs
    ADD CONSTRAINT notification_logs_pkey PRIMARY KEY (id);


--
-- Name: offer_advisor_actions offer_advisor_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_advisor_actions
    ADD CONSTRAINT offer_advisor_actions_pkey PRIMARY KEY (id);


--
-- Name: offer_events offer_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_events
    ADD CONSTRAINT offer_events_pkey PRIMARY KEY (id);


--
-- Name: offers offers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_pkey PRIMARY KEY (id);


--
-- Name: ownership_verifications ownership_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ownership_verifications
    ADD CONSTRAINT ownership_verifications_pkey PRIMARY KEY (id);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: payout_requests payout_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payout_requests
    ADD CONSTRAINT payout_requests_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: property_metadata property_metadata_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_metadata
    ADD CONSTRAINT property_metadata_pkey PRIMARY KEY (id);


--
-- Name: property_requests property_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT property_requests_pkey PRIMARY KEY (id);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: recently_viewed recently_viewed_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_viewed
    ADD CONSTRAINT recently_viewed_pkey PRIMARY KEY (id);


--
-- Name: reservation_conflicts reservation_conflicts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reservation_conflicts
    ADD CONSTRAINT reservation_conflicts_pkey PRIMARY KEY (id);


--
-- Name: saved_searches saved_searches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_searches
    ADD CONSTRAINT saved_searches_pkey PRIMARY KEY (id);


--
-- Name: showing_requests showing_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT showing_requests_pkey PRIMARY KEY (id);


--
-- Name: sub_cities sub_cities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sub_cities
    ADD CONSTRAINT sub_cities_pkey PRIMARY KEY (id);


--
-- Name: subcity_admin_profiles subcity_admin_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcity_admin_profiles
    ADD CONSTRAINT subcity_admin_profiles_pkey PRIMARY KEY (id);


--
-- Name: system_configuration system_configuration_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_configuration
    ADD CONSTRAINT system_configuration_pkey PRIMARY KEY (id);


--
-- Name: transaction_ledger_entries transaction_ledger_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_ledger_entries
    ADD CONSTRAINT transaction_ledger_entries_pkey PRIMARY KEY (id);


--
-- Name: user_favorites user_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_pkey PRIMARY KEY (id);


--
-- Name: buckets_analytics buckets_analytics_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.buckets_analytics
    ADD CONSTRAINT buckets_analytics_pkey PRIMARY KEY (id);


--
-- Name: buckets buckets_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.buckets
    ADD CONSTRAINT buckets_pkey PRIMARY KEY (id);


--
-- Name: buckets_vectors buckets_vectors_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.buckets_vectors
    ADD CONSTRAINT buckets_vectors_pkey PRIMARY KEY (id);


--
-- Name: migrations migrations_name_key; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.migrations
    ADD CONSTRAINT migrations_name_key UNIQUE (name);


--
-- Name: migrations migrations_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.migrations
    ADD CONSTRAINT migrations_pkey PRIMARY KEY (id);


--
-- Name: objects objects_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.objects
    ADD CONSTRAINT objects_pkey PRIMARY KEY (id);


--
-- Name: s3_multipart_uploads_parts s3_multipart_uploads_parts_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.s3_multipart_uploads_parts
    ADD CONSTRAINT s3_multipart_uploads_parts_pkey PRIMARY KEY (id);


--
-- Name: s3_multipart_uploads s3_multipart_uploads_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.s3_multipart_uploads
    ADD CONSTRAINT s3_multipart_uploads_pkey PRIMARY KEY (id);


--
-- Name: vector_indexes vector_indexes_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.vector_indexes
    ADD CONSTRAINT vector_indexes_pkey PRIMARY KEY (id);


--
-- Name: audit_logs_instance_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX audit_logs_instance_id_idx ON auth.audit_log_entries USING btree (instance_id);


--
-- Name: confirmation_token_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX confirmation_token_idx ON auth.users USING btree (confirmation_token) WHERE ((confirmation_token)::text !~ '^[0-9 ]*$'::text);


--
-- Name: custom_oauth_providers_created_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX custom_oauth_providers_created_at_idx ON auth.custom_oauth_providers USING btree (created_at);


--
-- Name: custom_oauth_providers_enabled_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX custom_oauth_providers_enabled_idx ON auth.custom_oauth_providers USING btree (enabled);


--
-- Name: custom_oauth_providers_identifier_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX custom_oauth_providers_identifier_idx ON auth.custom_oauth_providers USING btree (identifier);


--
-- Name: custom_oauth_providers_provider_type_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX custom_oauth_providers_provider_type_idx ON auth.custom_oauth_providers USING btree (provider_type);


--
-- Name: email_change_token_current_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX email_change_token_current_idx ON auth.users USING btree (email_change_token_current) WHERE ((email_change_token_current)::text !~ '^[0-9 ]*$'::text);


--
-- Name: email_change_token_new_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX email_change_token_new_idx ON auth.users USING btree (email_change_token_new) WHERE ((email_change_token_new)::text !~ '^[0-9 ]*$'::text);


--
-- Name: factor_id_created_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX factor_id_created_at_idx ON auth.mfa_factors USING btree (user_id, created_at);


--
-- Name: flow_state_created_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX flow_state_created_at_idx ON auth.flow_state USING btree (created_at DESC);


--
-- Name: identities_email_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX identities_email_idx ON auth.identities USING btree (email text_pattern_ops);


--
-- Name: identities_user_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX identities_user_id_idx ON auth.identities USING btree (user_id);


--
-- Name: idx_auth_code; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_auth_code ON auth.flow_state USING btree (auth_code);


--
-- Name: idx_oauth_client_states_created_at; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_oauth_client_states_created_at ON auth.oauth_client_states USING btree (created_at);


--
-- Name: idx_user_id_auth_method; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_user_id_auth_method ON auth.flow_state USING btree (user_id, authentication_method);


--
-- Name: idx_users_created_at_desc; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_users_created_at_desc ON auth.users USING btree (created_at DESC);


--
-- Name: idx_users_email; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_users_email ON auth.users USING btree (email);


--
-- Name: idx_users_last_sign_in_at_desc; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_users_last_sign_in_at_desc ON auth.users USING btree (last_sign_in_at DESC);


--
-- Name: idx_users_name; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX idx_users_name ON auth.users USING btree (((raw_user_meta_data ->> 'name'::text))) WHERE ((raw_user_meta_data ->> 'name'::text) IS NOT NULL);


--
-- Name: mfa_challenge_created_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX mfa_challenge_created_at_idx ON auth.mfa_challenges USING btree (created_at DESC);


--
-- Name: mfa_factors_user_friendly_name_unique; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX mfa_factors_user_friendly_name_unique ON auth.mfa_factors USING btree (friendly_name, user_id) WHERE (TRIM(BOTH FROM friendly_name) <> ''::text);


--
-- Name: mfa_factors_user_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX mfa_factors_user_id_idx ON auth.mfa_factors USING btree (user_id);


--
-- Name: mfa_recovery_codes_set_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX mfa_recovery_codes_set_id_idx ON auth.mfa_recovery_codes USING btree (mfa_recovery_code_set_id);


--
-- Name: oauth_auth_pending_exp_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX oauth_auth_pending_exp_idx ON auth.oauth_authorizations USING btree (expires_at) WHERE (status = 'pending'::auth.oauth_authorization_status);


--
-- Name: oauth_clients_deleted_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX oauth_clients_deleted_at_idx ON auth.oauth_clients USING btree (deleted_at);


--
-- Name: oauth_consents_active_client_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX oauth_consents_active_client_idx ON auth.oauth_consents USING btree (client_id) WHERE (revoked_at IS NULL);


--
-- Name: oauth_consents_active_user_client_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX oauth_consents_active_user_client_idx ON auth.oauth_consents USING btree (user_id, client_id) WHERE (revoked_at IS NULL);


--
-- Name: oauth_consents_user_order_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX oauth_consents_user_order_idx ON auth.oauth_consents USING btree (user_id, granted_at DESC);


--
-- Name: one_time_tokens_relates_to_hash_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX one_time_tokens_relates_to_hash_idx ON auth.one_time_tokens USING hash (relates_to);


--
-- Name: one_time_tokens_token_hash_hash_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX one_time_tokens_token_hash_hash_idx ON auth.one_time_tokens USING hash (token_hash);


--
-- Name: one_time_tokens_user_id_token_type_key; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX one_time_tokens_user_id_token_type_key ON auth.one_time_tokens USING btree (user_id, token_type);


--
-- Name: reauthentication_token_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX reauthentication_token_idx ON auth.users USING btree (reauthentication_token) WHERE ((reauthentication_token)::text !~ '^[0-9 ]*$'::text);


--
-- Name: recovery_token_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX recovery_token_idx ON auth.users USING btree (recovery_token) WHERE ((recovery_token)::text !~ '^[0-9 ]*$'::text);


--
-- Name: refresh_tokens_instance_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX refresh_tokens_instance_id_idx ON auth.refresh_tokens USING btree (instance_id);


--
-- Name: refresh_tokens_instance_id_user_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX refresh_tokens_instance_id_user_id_idx ON auth.refresh_tokens USING btree (instance_id, user_id);


--
-- Name: refresh_tokens_parent_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX refresh_tokens_parent_idx ON auth.refresh_tokens USING btree (parent);


--
-- Name: refresh_tokens_session_id_revoked_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX refresh_tokens_session_id_revoked_idx ON auth.refresh_tokens USING btree (session_id, revoked);


--
-- Name: refresh_tokens_updated_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX refresh_tokens_updated_at_idx ON auth.refresh_tokens USING btree (updated_at DESC);


--
-- Name: saml_providers_sso_provider_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX saml_providers_sso_provider_id_idx ON auth.saml_providers USING btree (sso_provider_id);


--
-- Name: saml_relay_states_created_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX saml_relay_states_created_at_idx ON auth.saml_relay_states USING btree (created_at DESC);


--
-- Name: saml_relay_states_for_email_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX saml_relay_states_for_email_idx ON auth.saml_relay_states USING btree (for_email);


--
-- Name: saml_relay_states_sso_provider_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX saml_relay_states_sso_provider_id_idx ON auth.saml_relay_states USING btree (sso_provider_id);


--
-- Name: scim_tokens_expires_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_tokens_expires_at_idx ON auth.scim_tokens USING btree (expires_at);


--
-- Name: scim_tokens_revoked_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_tokens_revoked_at_idx ON auth.scim_tokens USING btree (revoked_at);


--
-- Name: scim_tokens_sso_provider_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_tokens_sso_provider_id_idx ON auth.scim_tokens USING btree (sso_provider_id);


--
-- Name: scim_tokens_token_hash_key; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX scim_tokens_token_hash_key ON auth.scim_tokens USING btree (token_hash);


--
-- Name: scim_users_created_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_users_created_at_idx ON auth.scim_users USING btree (sso_provider_id, created_at, id) WHERE (deleted_at IS NULL);


--
-- Name: scim_users_deleted_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_users_deleted_at_idx ON auth.scim_users USING btree (deleted_at);


--
-- Name: scim_users_external_id_key; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX scim_users_external_id_key ON auth.scim_users USING btree (sso_provider_id, external_id) WHERE ((external_id IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: scim_users_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_users_id_idx ON auth.scim_users USING btree (sso_provider_id, id) WHERE (deleted_at IS NULL);


--
-- Name: scim_users_sso_provider_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_users_sso_provider_id_idx ON auth.scim_users USING btree (sso_provider_id);


--
-- Name: scim_users_updated_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_users_updated_at_idx ON auth.scim_users USING btree (sso_provider_id, updated_at, id) WHERE (deleted_at IS NULL);


--
-- Name: scim_users_user_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_users_user_id_idx ON auth.scim_users USING btree (user_id);


--
-- Name: scim_users_user_name_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX scim_users_user_name_idx ON auth.scim_users USING btree (sso_provider_id, user_name COLLATE "C", id) WHERE (deleted_at IS NULL);


--
-- Name: scim_users_user_name_key; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX scim_users_user_name_key ON auth.scim_users USING btree (sso_provider_id, user_name) WHERE (deleted_at IS NULL);


--
-- Name: sessions_not_after_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX sessions_not_after_idx ON auth.sessions USING btree (not_after DESC);


--
-- Name: sessions_oauth_client_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX sessions_oauth_client_id_idx ON auth.sessions USING btree (oauth_client_id);


--
-- Name: sessions_user_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX sessions_user_id_idx ON auth.sessions USING btree (user_id);


--
-- Name: sso_domains_domain_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX sso_domains_domain_idx ON auth.sso_domains USING btree (lower(domain));


--
-- Name: sso_domains_sso_provider_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX sso_domains_sso_provider_id_idx ON auth.sso_domains USING btree (sso_provider_id);


--
-- Name: sso_providers_resource_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX sso_providers_resource_id_idx ON auth.sso_providers USING btree (lower(resource_id));


--
-- Name: sso_providers_resource_id_pattern_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX sso_providers_resource_id_pattern_idx ON auth.sso_providers USING btree (resource_id text_pattern_ops);


--
-- Name: unique_phone_factor_per_user; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX unique_phone_factor_per_user ON auth.mfa_factors USING btree (user_id, phone);


--
-- Name: user_id_created_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX user_id_created_at_idx ON auth.sessions USING btree (user_id, created_at);


--
-- Name: users_email_partial_key; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX users_email_partial_key ON auth.users USING btree (email) WHERE (is_sso_user = false);


--
-- Name: users_instance_id_email_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX users_instance_id_email_idx ON auth.users USING btree (instance_id, lower((email)::text));


--
-- Name: users_instance_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX users_instance_id_idx ON auth.users USING btree (instance_id);


--
-- Name: users_is_anonymous_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX users_is_anonymous_idx ON auth.users USING btree (is_anonymous);


--
-- Name: webauthn_challenges_expires_at_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX webauthn_challenges_expires_at_idx ON auth.webauthn_challenges USING btree (expires_at);


--
-- Name: webauthn_challenges_user_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX webauthn_challenges_user_id_idx ON auth.webauthn_challenges USING btree (user_id);


--
-- Name: webauthn_credentials_credential_id_key; Type: INDEX; Schema: auth; Owner: -
--

CREATE UNIQUE INDEX webauthn_credentials_credential_id_key ON auth.webauthn_credentials USING btree (credential_id);


--
-- Name: webauthn_credentials_user_id_idx; Type: INDEX; Schema: auth; Owner: -
--

CREATE INDEX webauthn_credentials_user_id_idx ON auth.webauthn_credentials USING btree (user_id);


--
-- Name: advisor_profiles_assigned_sub_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX advisor_profiles_assigned_sub_city_id_idx ON public.advisor_profiles USING btree (assigned_sub_city_id);


--
-- Name: agreement_code_batches_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreement_code_batches_city_id_idx ON public.agreement_code_batches USING btree (city_id);


--
-- Name: agreement_codes_agreement_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agreement_codes_agreement_id_key ON public.agreement_codes USING btree (agreement_id);


--
-- Name: agreement_codes_allocated_to_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreement_codes_allocated_to_id_status_idx ON public.agreement_codes USING btree (allocated_to_id, status);


--
-- Name: agreement_codes_batch_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreement_codes_batch_id_idx ON public.agreement_codes USING btree (batch_id);


--
-- Name: agreement_codes_serial_number_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agreement_codes_serial_number_key ON public.agreement_codes USING btree (serial_number);


--
-- Name: agreement_codes_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreement_codes_status_idx ON public.agreement_codes USING btree (status);


--
-- Name: agreement_events_agreement_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreement_events_agreement_id_idx ON public.agreement_events USING btree (agreement_id);


--
-- Name: agreements_client_draft_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agreements_client_draft_id_key ON public.agreements USING btree (client_draft_id);


--
-- Name: agreements_listing_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreements_listing_id_status_idx ON public.agreements USING btree (listing_id, status);


--
-- Name: agreements_photo_document_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agreements_photo_document_id_key ON public.agreements USING btree (photo_document_id);


--
-- Name: agreements_showing_request_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreements_showing_request_id_idx ON public.agreements USING btree (showing_request_id);


--
-- Name: agreements_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreements_status_idx ON public.agreements USING btree (status);


--
-- Name: agreements_transaction_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agreements_transaction_id_key ON public.agreements USING btree (transaction_id);


--
-- Name: audit_logs_actor_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_actor_id_idx ON public.audit_logs USING btree (actor_id);


--
-- Name: audit_logs_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_created_at_idx ON public.audit_logs USING btree (created_at);


--
-- Name: audit_logs_entity_type_entity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_entity_type_entity_id_idx ON public.audit_logs USING btree (entity_type, entity_id);


--
-- Name: broker_applications_applicant_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX broker_applications_applicant_id_idx ON public.broker_applications USING btree (applicant_id);


--
-- Name: broker_applications_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX broker_applications_status_created_at_idx ON public.broker_applications USING btree (status, created_at);


--
-- Name: calendar_slots_owner_id_start_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX calendar_slots_owner_id_start_at_idx ON public.calendar_slots USING btree (owner_id, start_at);


--
-- Name: calendar_slots_showing_request_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX calendar_slots_showing_request_id_key ON public.calendar_slots USING btree (showing_request_id);


--
-- Name: calendar_slots_slot_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX calendar_slots_slot_type_idx ON public.calendar_slots USING btree (slot_type);


--
-- Name: call_center_assignments_profile_id_city_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX call_center_assignments_profile_id_city_id_key ON public.call_center_assignments USING btree (profile_id, city_id);


--
-- Name: call_center_assignments_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX call_center_assignments_profile_id_idx ON public.call_center_assignments USING btree (profile_id);


--
-- Name: call_center_on_behalf_actions_agent_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX call_center_on_behalf_actions_agent_id_created_at_idx ON public.call_center_on_behalf_actions USING btree (agent_id, created_at);


--
-- Name: call_center_on_behalf_actions_listing_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX call_center_on_behalf_actions_listing_id_created_at_idx ON public.call_center_on_behalf_actions USING btree (listing_id, created_at);


--
-- Name: call_center_on_behalf_actions_offer_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX call_center_on_behalf_actions_offer_id_created_at_idx ON public.call_center_on_behalf_actions USING btree (offer_id, created_at);


--
-- Name: callbacks_assigned_to_id_status_due_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX callbacks_assigned_to_id_status_due_at_idx ON public.callbacks USING btree (assigned_to_id, status, due_at);


--
-- Name: callbacks_customer_identity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX callbacks_customer_identity_id_idx ON public.callbacks USING btree (customer_identity_id);


--
-- Name: callbacks_status_due_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX callbacks_status_due_at_idx ON public.callbacks USING btree (status, due_at);


--
-- Name: cities_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cities_name_key ON public.cities USING btree (name);


--
-- Name: city_finance_profiles_assigned_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX city_finance_profiles_assigned_city_id_idx ON public.city_finance_profiles USING btree (assigned_city_id);


--
-- Name: commission_rule_proposals_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commission_rule_proposals_city_id_idx ON public.commission_rule_proposals USING btree (city_id);


--
-- Name: commission_rule_proposals_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commission_rule_proposals_status_created_at_idx ON public.commission_rule_proposals USING btree (status, created_at);


--
-- Name: commission_rules_city_id_contract_type_listing_source_effec_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commission_rules_city_id_contract_type_listing_source_effec_idx ON public.commission_rules USING btree (city_id, contract_type, listing_source, effective_from);


--
-- Name: commission_rules_one_open; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX commission_rules_one_open ON public.commission_rules USING btree (COALESCE(city_id, '00000000-0000-0000-0000-000000000000'::uuid), contract_type, listing_source) WHERE (effective_to IS NULL);


--
-- Name: company_payment_accounts_city_id_kind_is_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX company_payment_accounts_city_id_kind_is_active_idx ON public.company_payment_accounts USING btree (city_id, kind, is_active);


--
-- Name: contact_attempts_authenticated_prospect_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_attempts_authenticated_prospect_id_idx ON public.contact_attempts USING btree (authenticated_prospect_id);


--
-- Name: contact_attempts_customer_identity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_attempts_customer_identity_id_idx ON public.contact_attempts USING btree (customer_identity_id);


--
-- Name: contact_attempts_listing_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_attempts_listing_created_idx ON public.contact_attempts USING btree (listing_id, created_at);


--
-- Name: contact_attempts_listing_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_attempts_listing_id_created_at_idx ON public.contact_attempts USING btree (listing_id, created_at);


--
-- Name: contact_attempts_prospect_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_attempts_prospect_idx ON public.contact_attempts USING btree (authenticated_prospect_id);


--
-- Name: contact_attempts_status_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_attempts_status_expires_at_idx ON public.contact_attempts USING btree (status, expires_at);


--
-- Name: contact_attempts_status_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contact_attempts_status_expires_idx ON public.contact_attempts USING btree (status, expires_at);


--
-- Name: customer_contact_points_customer_identity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_contact_points_customer_identity_id_idx ON public.customer_contact_points USING btree (customer_identity_id);


--
-- Name: customer_contact_points_value_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX customer_contact_points_value_idx ON public.customer_contact_points USING btree (value);


--
-- Name: device_push_tokens_expo_token_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX device_push_tokens_expo_token_key ON public.device_push_tokens USING btree (expo_token);


--
-- Name: device_push_tokens_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_push_tokens_profile_id_idx ON public.device_push_tokens USING btree (profile_id);


--
-- Name: device_push_tokens_profile_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_push_tokens_profile_idx ON public.device_push_tokens USING btree (profile_id);


--
-- Name: disputes_showing_request_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX disputes_showing_request_id_key ON public.disputes USING btree (showing_request_id);


--
-- Name: identity_verifications_profile_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX identity_verifications_profile_id_status_idx ON public.identity_verifications USING btree (profile_id, status);


--
-- Name: identity_verifications_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX identity_verifications_status_idx ON public.identity_verifications USING btree (status);


--
-- Name: in_app_notifications_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX in_app_notifications_created_at_idx ON public.in_app_notifications USING btree (created_at);


--
-- Name: in_app_notifications_recipient_id_is_read_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX in_app_notifications_recipient_id_is_read_idx ON public.in_app_notifications USING btree (recipient_id, is_read);


--
-- Name: invoices_invoice_number_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX invoices_invoice_number_key ON public.invoices USING btree (invoice_number);


--
-- Name: invoices_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoices_status_idx ON public.invoices USING btree (status);


--
-- Name: invoices_transaction_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX invoices_transaction_id_key ON public.invoices USING btree (transaction_id);


--
-- Name: lead_log_device_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lead_log_device_time ON public.lead_submission_log USING btree (device_id, created_at);


--
-- Name: lead_log_ip_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lead_log_ip_time ON public.lead_submission_log USING btree (ip, created_at);


--
-- Name: lead_log_phone_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lead_log_phone_time ON public.lead_submission_log USING btree (phone, created_at);


--
-- Name: lead_submission_log_device_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lead_submission_log_device_id_created_at_idx ON public.lead_submission_log USING btree (device_id, created_at);


--
-- Name: lead_submission_log_ip_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lead_submission_log_ip_created_at_idx ON public.lead_submission_log USING btree (ip, created_at);


--
-- Name: lead_submission_log_phone_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lead_submission_log_phone_created_at_idx ON public.lead_submission_log USING btree (phone, created_at);


--
-- Name: leads_assigned_subcity_admin_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_assigned_subcity_admin_id_idx ON public.leads USING btree (assigned_subcity_admin_id);


--
-- Name: leads_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_city_id_idx ON public.leads USING btree (city_id);


--
-- Name: leads_closure_reason_closed_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_closure_reason_closed_at_idx ON public.leads USING btree (closure_reason, closed_at);


--
-- Name: leads_customer_identity_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_customer_identity_id_status_idx ON public.leads USING btree (customer_identity_id, status);


--
-- Name: leads_listing_id_authenticated_prospect_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_listing_id_authenticated_prospect_id_idx ON public.leads USING btree (listing_id, authenticated_prospect_id);


--
-- Name: leads_listing_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_listing_id_created_at_idx ON public.leads USING btree (listing_id, created_at);


--
-- Name: leads_owning_advisor_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_owning_advisor_id_status_idx ON public.leads USING btree (owning_advisor_id, status);


--
-- Name: leads_prospect_contact_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_prospect_contact_idx ON public.leads USING btree (prospect_contact);


--
-- Name: leads_sub_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leads_sub_city_id_idx ON public.leads USING btree (sub_city_id);


--
-- Name: lease_contracts_listing_id_is_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lease_contracts_listing_id_is_active_idx ON public.lease_contracts USING btree (listing_id, is_active);


--
-- Name: lease_contracts_renewal_due_at_renewal_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lease_contracts_renewal_due_at_renewal_status_idx ON public.lease_contracts USING btree (renewal_due_at, renewal_status);


--
-- Name: ledger_adjustments_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ledger_adjustments_status_idx ON public.ledger_adjustments USING btree (status);


--
-- Name: ledger_adjustments_transaction_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ledger_adjustments_transaction_id_idx ON public.ledger_adjustments USING btree (transaction_id);


--
-- Name: legal_documents_doc_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX legal_documents_doc_type_idx ON public.legal_documents USING btree (doc_type);


--
-- Name: legal_documents_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX legal_documents_expires_at_idx ON public.legal_documents USING btree (expires_at);


--
-- Name: legal_documents_lease_contract_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX legal_documents_lease_contract_id_idx ON public.legal_documents USING btree (lease_contract_id);


--
-- Name: legal_documents_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX legal_documents_listing_id_idx ON public.legal_documents USING btree (listing_id);


--
-- Name: lister_verification_tasks_listing_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lister_verification_tasks_listing_id_status_idx ON public.lister_verification_tasks USING btree (listing_id, status);


--
-- Name: lister_verification_tasks_status_sla_due_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lister_verification_tasks_status_sla_due_at_idx ON public.lister_verification_tasks USING btree (status, sla_due_at);


--
-- Name: listing_boost_records_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_boost_records_expires_at_idx ON public.listing_boost_records USING btree (expires_at);


--
-- Name: listing_boost_records_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_boost_records_listing_id_idx ON public.listing_boost_records USING btree (listing_id);


--
-- Name: listing_boost_records_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_boost_records_status_idx ON public.listing_boost_records USING btree (status);


--
-- Name: listing_media_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_media_listing_id_idx ON public.listing_media USING btree (listing_id);


--
-- Name: listing_media_listing_id_sort_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_media_listing_id_sort_order_idx ON public.listing_media USING btree (listing_id, sort_order);


--
-- Name: listing_media_one_video_per_listing; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_media_one_video_per_listing ON public.listing_media USING btree (listing_id) WHERE ((media_type = 'video'::public."MediaType") AND (status <> 'failed'::public."MediaAssetStatus"));


--
-- Name: listing_reports_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_reports_created_at_idx ON public.listing_reports USING btree (created_at DESC);


--
-- Name: listing_reports_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_reports_listing_id_idx ON public.listing_reports USING btree (listing_id);


--
-- Name: listing_reports_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_reports_status_idx ON public.listing_reports USING btree (status);


--
-- Name: listing_transactions_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_transactions_city_id_idx ON public.listing_transactions USING btree (city_id);


--
-- Name: listing_transactions_lead_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_transactions_lead_id_idx ON public.listing_transactions USING btree (lead_id);


--
-- Name: listing_transactions_listing_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_transactions_listing_id_key ON public.listing_transactions USING btree (listing_id);


--
-- Name: listing_transactions_offer_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX listing_transactions_offer_id_key ON public.listing_transactions USING btree (offer_id);


--
-- Name: listing_transactions_sub_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_transactions_sub_city_id_idx ON public.listing_transactions USING btree (sub_city_id);


--
-- Name: listing_transactions_verification_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listing_transactions_verification_status_idx ON public.listing_transactions USING btree (verification_status);


--
-- Name: listings_activated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_activated_at_idx ON public.listings USING btree (activated_at);


--
-- Name: listings_archived_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_archived_at_idx ON public.listings USING btree (archived_at);


--
-- Name: listings_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_deleted_at_idx ON public.listings USING btree (deleted_at);


--
-- Name: listings_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_expires_at_idx ON public.listings USING btree (expires_at);


--
-- Name: listings_is_boosted_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_is_boosted_status_idx ON public.listings USING btree (is_boosted, status);


--
-- Name: listings_is_demoted_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_is_demoted_idx ON public.listings USING btree (is_demoted);


--
-- Name: listings_is_public_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_is_public_status_idx ON public.listings USING btree (is_public, status);


--
-- Name: listings_last_owner_contact_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_last_owner_contact_at_idx ON public.listings USING btree (last_owner_contact_at);


--
-- Name: listings_last_renewed_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_last_renewed_at_idx ON public.listings USING btree (last_renewed_at);


--
-- Name: listings_lat_lng_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_lat_lng_idx ON public.listings USING btree (lat, lng);


--
-- Name: listings_listing_source_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_listing_source_idx ON public.listings USING btree (listing_source);


--
-- Name: listings_ownership_verification_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_ownership_verification_status_idx ON public.listings USING btree (ownership_verification_status);


--
-- Name: listings_property_type_purpose_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_property_type_purpose_idx ON public.listings USING btree (property_type, purpose);


--
-- Name: listings_status_listing_tier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_status_listing_tier_idx ON public.listings USING btree (status, listing_tier);


--
-- Name: listings_sub_city_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX listings_sub_city_id_status_idx ON public.listings USING btree (sub_city_id, status);


--
-- Name: notification_logs_entity_type_entity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_entity_type_entity_id_idx ON public.notification_logs USING btree (entity_type, entity_id);


--
-- Name: notification_logs_recipient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_recipient_idx ON public.notification_logs USING btree (recipient);


--
-- Name: notification_logs_status_channel_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_status_channel_idx ON public.notification_logs USING btree (status, channel);


--
-- Name: notification_logs_status_retry_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_logs_status_retry_count_idx ON public.notification_logs USING btree (status, retry_count);


--
-- Name: offer_advisor_actions_advisor_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offer_advisor_actions_advisor_id_created_at_idx ON public.offer_advisor_actions USING btree (advisor_id, created_at);


--
-- Name: offer_advisor_actions_offer_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offer_advisor_actions_offer_id_created_at_idx ON public.offer_advisor_actions USING btree (offer_id, created_at);


--
-- Name: offer_events_offer_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offer_events_offer_id_created_at_idx ON public.offer_events USING btree (offer_id, created_at);


--
-- Name: offers_assigned_advisor_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_assigned_advisor_id_status_idx ON public.offers USING btree (assigned_advisor_id, status);


--
-- Name: offers_lead_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_lead_id_status_idx ON public.offers USING btree (lead_id, status);


--
-- Name: offers_listing_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_listing_id_status_idx ON public.offers USING btree (listing_id, status);


--
-- Name: offers_one_active_per_tenant_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX offers_one_active_per_tenant_listing_idx ON public.offers USING btree (listing_id, tenant_id) WHERE (status = ANY (ARRAY['awaiting_owner'::public."OfferStatus", 'awaiting_tenant'::public."OfferStatus"]));


--
-- Name: offers_tenant_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX offers_tenant_id_status_idx ON public.offers USING btree (tenant_id, status);


--
-- Name: ownership_verifications_listing_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ownership_verifications_listing_id_status_idx ON public.ownership_verifications USING btree (listing_id, status);


--
-- Name: ownership_verifications_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ownership_verifications_status_idx ON public.ownership_verifications USING btree (status);


--
-- Name: payments_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_status_idx ON public.payments USING btree (status);


--
-- Name: payments_transaction_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_transaction_id_idx ON public.payments USING btree (transaction_id);


--
-- Name: payout_requests_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payout_requests_city_id_idx ON public.payout_requests USING btree (city_id);


--
-- Name: payout_requests_payee_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payout_requests_payee_id_idx ON public.payout_requests USING btree (payee_id);


--
-- Name: payout_requests_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payout_requests_status_idx ON public.payout_requests USING btree (status);


--
-- Name: payout_requests_sub_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payout_requests_sub_city_id_idx ON public.payout_requests USING btree (sub_city_id);


--
-- Name: payout_requests_transaction_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payout_requests_transaction_id_idx ON public.payout_requests USING btree (transaction_id);


--
-- Name: profiles_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_deleted_at_idx ON public.profiles USING btree (deleted_at);


--
-- Name: property_metadata_area_sqm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_metadata_area_sqm_idx ON public.property_metadata USING btree (area_sqm);


--
-- Name: property_metadata_bedrooms_bathrooms_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_metadata_bedrooms_bathrooms_idx ON public.property_metadata USING btree (bedrooms, bathrooms);


--
-- Name: property_requests_authenticated_prospect_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_requests_authenticated_prospect_id_idx ON public.property_requests USING btree (authenticated_prospect_id);


--
-- Name: property_requests_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_requests_city_id_idx ON public.property_requests USING btree (city_id);


--
-- Name: property_requests_customer_identity_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_requests_customer_identity_id_idx ON public.property_requests USING btree (customer_identity_id);


--
-- Name: property_requests_status_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_requests_status_created_at_idx ON public.property_requests USING btree (status, created_at);


--
-- Name: property_requests_sub_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX property_requests_sub_city_id_idx ON public.property_requests USING btree (sub_city_id);


--
-- Name: push_subscriptions_endpoint_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX push_subscriptions_endpoint_key ON public.push_subscriptions USING btree (endpoint);


--
-- Name: push_subscriptions_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_subscriptions_profile_id_idx ON public.push_subscriptions USING btree (profile_id);


--
-- Name: recently_viewed_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recently_viewed_listing_id_idx ON public.recently_viewed USING btree (listing_id);


--
-- Name: recently_viewed_profile_id_listing_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recently_viewed_profile_id_listing_id_key ON public.recently_viewed USING btree (profile_id, listing_id);


--
-- Name: recently_viewed_profile_id_viewed_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recently_viewed_profile_id_viewed_at_idx ON public.recently_viewed USING btree (profile_id, viewed_at);


--
-- Name: reservation_conflicts_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reservation_conflicts_listing_id_idx ON public.reservation_conflicts USING btree (listing_id);


--
-- Name: reservation_conflicts_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reservation_conflicts_status_idx ON public.reservation_conflicts USING btree (status);


--
-- Name: saved_searches_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX saved_searches_profile_id_idx ON public.saved_searches USING btree (profile_id);


--
-- Name: showing_requests_assigned_broker_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showing_requests_assigned_broker_id_status_idx ON public.showing_requests USING btree (assigned_broker_id, status);


--
-- Name: showing_requests_assigned_rep_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showing_requests_assigned_rep_id_status_idx ON public.showing_requests USING btree (assigned_rep_id, status);


--
-- Name: showing_requests_assigned_subcity_admin_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showing_requests_assigned_subcity_admin_id_status_idx ON public.showing_requests USING btree (assigned_subcity_admin_id, status);


--
-- Name: showing_requests_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showing_requests_city_id_idx ON public.showing_requests USING btree (city_id);


--
-- Name: showing_requests_last_client_interaction_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showing_requests_last_client_interaction_at_idx ON public.showing_requests USING btree (last_client_interaction_at);


--
-- Name: showing_requests_listing_id_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showing_requests_listing_id_status_idx ON public.showing_requests USING btree (listing_id, status);


--
-- Name: showing_requests_sub_city_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showing_requests_sub_city_id_idx ON public.showing_requests USING btree (sub_city_id);


--
-- Name: sub_cities_city_id_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sub_cities_city_id_name_key ON public.sub_cities USING btree (city_id, name);


--
-- Name: sub_cities_city_id_slug_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sub_cities_city_id_slug_key ON public.sub_cities USING btree (city_id, slug);


--
-- Name: system_configuration_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX system_configuration_created_at_idx ON public.system_configuration USING btree (created_at);


--
-- Name: transaction_ledger_entries_recipient_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX transaction_ledger_entries_recipient_id_idx ON public.transaction_ledger_entries USING btree (recipient_id);


--
-- Name: transaction_ledger_entries_transaction_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX transaction_ledger_entries_transaction_id_idx ON public.transaction_ledger_entries USING btree (transaction_id);


--
-- Name: uq_broker_app_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_broker_app_pending ON public.broker_applications USING btree (applicant_id) WHERE (status = 'pending'::text);


--
-- Name: uq_calendar_slot_owner_start; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_calendar_slot_owner_start ON public.calendar_slots USING btree (owner_id, start_at);


--
-- Name: uq_contact_point_channel_value; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_contact_point_channel_value ON public.customer_contact_points USING btree (channel, value);


--
-- Name: uq_customer_identity_profile; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_customer_identity_profile ON public.customer_identities USING btree (profile_id);


--
-- Name: uq_payments_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_payments_idempotency_key ON public.payments USING btree (idempotency_key);


--
-- Name: uq_profiles_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_profiles_email ON public.profiles USING btree (email);


--
-- Name: uq_profiles_phone_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_profiles_phone_number ON public.profiles USING btree (phone_number);


--
-- Name: user_favorites_listing_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_favorites_listing_id_idx ON public.user_favorites USING btree (listing_id);


--
-- Name: user_favorites_profile_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_favorites_profile_id_idx ON public.user_favorites USING btree (profile_id);


--
-- Name: user_favorites_profile_id_listing_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_favorites_profile_id_listing_id_key ON public.user_favorites USING btree (profile_id, listing_id);


--
-- Name: bname; Type: INDEX; Schema: storage; Owner: -
--

CREATE UNIQUE INDEX bname ON storage.buckets USING btree (name);


--
-- Name: buckets_analytics_unique_name_idx; Type: INDEX; Schema: storage; Owner: -
--

CREATE UNIQUE INDEX buckets_analytics_unique_name_idx ON storage.buckets_analytics USING btree (name) WHERE (deleted_at IS NULL);


--
-- Name: idx_multipart_uploads_list; Type: INDEX; Schema: storage; Owner: -
--

CREATE INDEX idx_multipart_uploads_list ON storage.s3_multipart_uploads USING btree (bucket_id, key, created_at);


--
-- Name: idx_objects_bucket_id_name; Type: INDEX; Schema: storage; Owner: -
--

CREATE INDEX idx_objects_bucket_id_name ON storage.objects USING btree (bucket_id, name COLLATE "C");


--
-- Name: idx_objects_bucket_id_name_lower; Type: INDEX; Schema: storage; Owner: -
--

CREATE INDEX idx_objects_bucket_id_name_lower ON storage.objects USING btree (bucket_id, lower(name) COLLATE "C");


--
-- Name: idx_objects_current_version; Type: INDEX; Schema: storage; Owner: -
--

CREATE UNIQUE INDEX idx_objects_current_version ON storage.objects USING btree (bucket_id, name COLLATE "C") WHERE (archived_at IS NULL);


--
-- Name: idx_objects_delete_markers; Type: INDEX; Schema: storage; Owner: -
--

CREATE INDEX idx_objects_delete_markers ON storage.objects USING btree (bucket_id, name COLLATE "C") WHERE is_delete_marker;


--
-- Name: idx_objects_null_version; Type: INDEX; Schema: storage; Owner: -
--

CREATE UNIQUE INDEX idx_objects_null_version ON storage.objects USING btree (bucket_id, name COLLATE "C") WHERE (NOT is_versioned);


--
-- Name: name_prefix_search; Type: INDEX; Schema: storage; Owner: -
--

CREATE INDEX name_prefix_search ON storage.objects USING btree (name text_pattern_ops);


--
-- Name: objects_bucket_id_name_version_key; Type: INDEX; Schema: storage; Owner: -
--

CREATE UNIQUE INDEX objects_bucket_id_name_version_key ON storage.objects USING btree (bucket_id, name COLLATE "C", version) NULLS NOT DISTINCT;


--
-- Name: vector_indexes_name_bucket_id_idx; Type: INDEX; Schema: storage; Owner: -
--

CREATE UNIQUE INDEX vector_indexes_name_bucket_id_idx ON storage.vector_indexes USING btree (name, bucket_id);


--
-- Name: users on_auth_user_created; Type: TRIGGER; Schema: auth; Owner: -
--

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


--
-- Name: leads trg_leads_geo; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_leads_geo BEFORE INSERT OR UPDATE OF listing_id ON public.leads FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_listing();


--
-- Name: invoices trg_lock_invoice_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_lock_invoice_identity BEFORE UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.fn_lock_invoice_identity();


--
-- Name: listing_transactions trg_lock_txn_financials; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_lock_txn_financials BEFORE UPDATE ON public.listing_transactions FOR EACH ROW EXECUTE FUNCTION public.fn_lock_transaction_financials();


--
-- Name: payout_requests trg_payout_geo; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_payout_geo BEFORE INSERT OR UPDATE OF transaction_id ON public.payout_requests FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_transaction();


--
-- Name: listings trg_set_listing_high_value; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_set_listing_high_value BEFORE INSERT OR UPDATE ON public.listings FOR EACH ROW EXECUTE FUNCTION public.set_listing_high_value();


--
-- Name: showing_requests trg_showings_geo; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_showings_geo BEFORE INSERT OR UPDATE OF listing_id ON public.showing_requests FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_listing();


--
-- Name: listing_transactions trg_txn_geo; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_txn_geo BEFORE INSERT OR UPDATE OF listing_id ON public.listing_transactions FOR EACH ROW EXECUTE FUNCTION public.fn_set_geo_from_listing();


--
-- Name: buckets enforce_bucket_name_length_trigger; Type: TRIGGER; Schema: storage; Owner: -
--

CREATE TRIGGER enforce_bucket_name_length_trigger BEFORE INSERT OR UPDATE OF name ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.enforce_bucket_name_length();


--
-- Name: buckets protect_bucket_control_insert; Type: TRIGGER; Schema: storage; Owner: -
--

CREATE TRIGGER protect_bucket_control_insert BEFORE INSERT ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.protect_bucket_control_columns('service_role');


--
-- Name: buckets protect_bucket_control_update; Type: TRIGGER; Schema: storage; Owner: -
--

CREATE TRIGGER protect_bucket_control_update BEFORE UPDATE OF lifecycle_configuration, lifecycle_configuration_generation ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.protect_bucket_control_columns();


--
-- Name: buckets protect_bucket_control_update_role; Type: TRIGGER; Schema: storage; Owner: -
--

CREATE TRIGGER protect_bucket_control_update_role AFTER UPDATE OF lifecycle_configuration, lifecycle_configuration_generation ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.enforce_bucket_lifecycle_service_role('service_role');


--
-- Name: buckets protect_buckets_delete; Type: TRIGGER; Schema: storage; Owner: -
--

CREATE TRIGGER protect_buckets_delete BEFORE DELETE ON storage.buckets FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete();


--
-- Name: objects protect_objects_delete; Type: TRIGGER; Schema: storage; Owner: -
--

CREATE TRIGGER protect_objects_delete BEFORE DELETE ON storage.objects FOR EACH STATEMENT EXECUTE FUNCTION storage.protect_delete();


--
-- Name: objects update_objects_updated_at; Type: TRIGGER; Schema: storage; Owner: -
--

CREATE TRIGGER update_objects_updated_at BEFORE UPDATE ON storage.objects FOR EACH ROW EXECUTE FUNCTION storage.update_updated_at_column();


--
-- Name: identities identities_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.identities
    ADD CONSTRAINT identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: mfa_amr_claims mfa_amr_claims_session_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_amr_claims
    ADD CONSTRAINT mfa_amr_claims_session_id_fkey FOREIGN KEY (session_id) REFERENCES auth.sessions(id) ON DELETE CASCADE;


--
-- Name: mfa_challenges mfa_challenges_auth_factor_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_challenges
    ADD CONSTRAINT mfa_challenges_auth_factor_id_fkey FOREIGN KEY (factor_id) REFERENCES auth.mfa_factors(id) ON DELETE CASCADE;


--
-- Name: mfa_factors mfa_factors_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_factors
    ADD CONSTRAINT mfa_factors_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: mfa_recovery_code_sets mfa_recovery_code_sets_mfa_factor_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_recovery_code_sets
    ADD CONSTRAINT mfa_recovery_code_sets_mfa_factor_id_fkey FOREIGN KEY (mfa_factor_id) REFERENCES auth.mfa_factors(id) ON DELETE CASCADE;


--
-- Name: mfa_recovery_code_sets mfa_recovery_code_sets_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_recovery_code_sets
    ADD CONSTRAINT mfa_recovery_code_sets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: mfa_recovery_codes mfa_recovery_codes_mfa_recovery_code_set_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.mfa_recovery_codes
    ADD CONSTRAINT mfa_recovery_codes_mfa_recovery_code_set_id_fkey FOREIGN KEY (mfa_recovery_code_set_id) REFERENCES auth.mfa_recovery_code_sets(id) ON DELETE CASCADE;


--
-- Name: oauth_authorizations oauth_authorizations_client_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_authorizations
    ADD CONSTRAINT oauth_authorizations_client_id_fkey FOREIGN KEY (client_id) REFERENCES auth.oauth_clients(id) ON DELETE CASCADE;


--
-- Name: oauth_authorizations oauth_authorizations_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_authorizations
    ADD CONSTRAINT oauth_authorizations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: oauth_consents oauth_consents_client_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_consents
    ADD CONSTRAINT oauth_consents_client_id_fkey FOREIGN KEY (client_id) REFERENCES auth.oauth_clients(id) ON DELETE CASCADE;


--
-- Name: oauth_consents oauth_consents_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.oauth_consents
    ADD CONSTRAINT oauth_consents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: one_time_tokens one_time_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.one_time_tokens
    ADD CONSTRAINT one_time_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: refresh_tokens refresh_tokens_session_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.refresh_tokens
    ADD CONSTRAINT refresh_tokens_session_id_fkey FOREIGN KEY (session_id) REFERENCES auth.sessions(id) ON DELETE CASCADE;


--
-- Name: saml_providers saml_providers_sso_provider_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.saml_providers
    ADD CONSTRAINT saml_providers_sso_provider_id_fkey FOREIGN KEY (sso_provider_id) REFERENCES auth.sso_providers(id) ON DELETE CASCADE;


--
-- Name: saml_relay_states saml_relay_states_flow_state_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.saml_relay_states
    ADD CONSTRAINT saml_relay_states_flow_state_id_fkey FOREIGN KEY (flow_state_id) REFERENCES auth.flow_state(id) ON DELETE CASCADE;


--
-- Name: saml_relay_states saml_relay_states_sso_provider_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.saml_relay_states
    ADD CONSTRAINT saml_relay_states_sso_provider_id_fkey FOREIGN KEY (sso_provider_id) REFERENCES auth.sso_providers(id) ON DELETE CASCADE;


--
-- Name: scim_tokens scim_tokens_sso_provider_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.scim_tokens
    ADD CONSTRAINT scim_tokens_sso_provider_id_fkey FOREIGN KEY (sso_provider_id) REFERENCES auth.sso_providers(id) ON DELETE CASCADE;


--
-- Name: scim_users scim_users_sso_provider_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.scim_users
    ADD CONSTRAINT scim_users_sso_provider_id_fkey FOREIGN KEY (sso_provider_id) REFERENCES auth.sso_providers(id) ON DELETE CASCADE;


--
-- Name: scim_users scim_users_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.scim_users
    ADD CONSTRAINT scim_users_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: sessions sessions_oauth_client_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.sessions
    ADD CONSTRAINT sessions_oauth_client_id_fkey FOREIGN KEY (oauth_client_id) REFERENCES auth.oauth_clients(id) ON DELETE CASCADE;


--
-- Name: sessions sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: sso_domains sso_domains_sso_provider_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.sso_domains
    ADD CONSTRAINT sso_domains_sso_provider_id_fkey FOREIGN KEY (sso_provider_id) REFERENCES auth.sso_providers(id) ON DELETE CASCADE;


--
-- Name: webauthn_challenges webauthn_challenges_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.webauthn_challenges
    ADD CONSTRAINT webauthn_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: webauthn_credentials webauthn_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.webauthn_credentials
    ADD CONSTRAINT webauthn_credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: advisor_profiles advisor_profiles_assigned_sub_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advisor_profiles
    ADD CONSTRAINT advisor_profiles_assigned_sub_city_id_fkey FOREIGN KEY (assigned_sub_city_id) REFERENCES public.sub_cities(id) ON DELETE RESTRICT;


--
-- Name: broker_applications broker_applications_sub_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.broker_applications
    ADD CONSTRAINT broker_applications_sub_city_id_fkey FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: city_admin_profiles city_admin_profiles_assigned_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.city_admin_profiles
    ADD CONSTRAINT city_admin_profiles_assigned_city_id_fkey FOREIGN KEY (assigned_city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: city_finance_profiles city_finance_profiles_assigned_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.city_finance_profiles
    ADD CONSTRAINT city_finance_profiles_assigned_city_id_fkey FOREIGN KEY (assigned_city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: disputes disputes_showing_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_showing_request_id_fkey FOREIGN KEY (showing_request_id) REFERENCES public.showing_requests(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: advisor_profiles fk_advisor_profile_blocked_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advisor_profiles
    ADD CONSTRAINT fk_advisor_profile_blocked_by FOREIGN KEY (blocked_by_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: advisor_profiles fk_advisor_profile_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advisor_profiles
    ADD CONSTRAINT fk_advisor_profile_id FOREIGN KEY (id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: agreement_codes fk_agreement_code_agreement; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_codes
    ADD CONSTRAINT fk_agreement_code_agreement FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: agreement_codes fk_agreement_code_allocatee; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_codes
    ADD CONSTRAINT fk_agreement_code_allocatee FOREIGN KEY (allocated_to_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: agreement_codes fk_agreement_code_batch; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_codes
    ADD CONSTRAINT fk_agreement_code_batch FOREIGN KEY (batch_id) REFERENCES public.agreement_code_batches(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: agreement_code_batches fk_agreement_code_batch_city; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_code_batches
    ADD CONSTRAINT fk_agreement_code_batch_city FOREIGN KEY (city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: agreement_code_batches fk_agreement_code_batch_issuer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_code_batches
    ADD CONSTRAINT fk_agreement_code_batch_issuer FOREIGN KEY (issued_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: agreement_codes fk_agreement_code_voider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_codes
    ADD CONSTRAINT fk_agreement_code_voider FOREIGN KEY (voided_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: agreement_events fk_agreement_event_actor; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_events
    ADD CONSTRAINT fk_agreement_event_actor FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: agreement_events fk_agreement_event_agreement; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_events
    ADD CONSTRAINT fk_agreement_event_agreement FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: agreements fk_agreement_filled_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT fk_agreement_filled_by FOREIGN KEY (filled_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: agreements fk_agreement_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT fk_agreement_lead FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: agreements fk_agreement_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT fk_agreement_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: agreements fk_agreement_photo_document; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT fk_agreement_photo_document FOREIGN KEY (photo_document_id) REFERENCES public.legal_documents(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: agreements fk_agreement_showing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT fk_agreement_showing FOREIGN KEY (showing_request_id) REFERENCES public.showing_requests(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: agreements fk_agreement_transaction; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT fk_agreement_transaction FOREIGN KEY (transaction_id) REFERENCES public.listing_transactions(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: agreements fk_agreement_verified_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT fk_agreement_verified_by FOREIGN KEY (verified_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: calendar_slots fk_calendar_slot_blocked_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_slots
    ADD CONSTRAINT fk_calendar_slot_blocked_by FOREIGN KEY (blocked_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: calendar_slots fk_calendar_slot_owner; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_slots
    ADD CONSTRAINT fk_calendar_slot_owner FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: calendar_slots fk_calendar_slot_showing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_slots
    ADD CONSTRAINT fk_calendar_slot_showing FOREIGN KEY (showing_request_id) REFERENCES public.showing_requests(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: call_center_assignments fk_call_center_assignment_city; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.call_center_assignments
    ADD CONSTRAINT fk_call_center_assignment_city FOREIGN KEY (city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: callbacks fk_callback_assigned_to; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT fk_callback_assigned_to FOREIGN KEY (assigned_to_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: callbacks fk_callback_contact_attempt; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT fk_callback_contact_attempt FOREIGN KEY (contact_attempt_id) REFERENCES public.contact_attempts(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: callbacks fk_callback_created_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT fk_callback_created_by FOREIGN KEY (created_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: callbacks fk_callback_customer_identity; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT fk_callback_customer_identity FOREIGN KEY (customer_identity_id) REFERENCES public.customer_identities(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: callbacks fk_callback_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT fk_callback_lead FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: callbacks fk_callback_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT fk_callback_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: callbacks fk_callback_property_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.callbacks
    ADD CONSTRAINT fk_callback_property_request FOREIGN KEY (property_request_id) REFERENCES public.property_requests(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: city_admin_profiles fk_city_admin_profile_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.city_admin_profiles
    ADD CONSTRAINT fk_city_admin_profile_id FOREIGN KEY (id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: city_finance_profiles fk_city_finance_profile_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.city_finance_profiles
    ADD CONSTRAINT fk_city_finance_profile_id FOREIGN KEY (id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: commission_rules fk_commission_rule_city; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commission_rules
    ADD CONSTRAINT fk_commission_rule_city FOREIGN KEY (city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: company_payment_accounts fk_company_payment_account_city; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_payment_accounts
    ADD CONSTRAINT fk_company_payment_account_city FOREIGN KEY (city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: contact_attempts fk_contact_attempt_customer_identity; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_attempts
    ADD CONSTRAINT fk_contact_attempt_customer_identity FOREIGN KEY (customer_identity_id) REFERENCES public.customer_identities(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: contact_attempts fk_contact_attempt_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_attempts
    ADD CONSTRAINT fk_contact_attempt_lead FOREIGN KEY (converted_lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: contact_attempts fk_contact_attempt_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_attempts
    ADD CONSTRAINT fk_contact_attempt_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: contact_attempts fk_contact_attempt_prospect; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contact_attempts
    ADD CONSTRAINT fk_contact_attempt_prospect FOREIGN KEY (authenticated_prospect_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: customer_contact_points fk_contact_point_identity; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_contact_points
    ADD CONSTRAINT fk_contact_point_identity FOREIGN KEY (customer_identity_id) REFERENCES public.customer_identities(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: customer_identities fk_customer_identity_profile; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_identities
    ADD CONSTRAINT fk_customer_identity_profile FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: invoices fk_invoice_issued_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT fk_invoice_issued_by FOREIGN KEY (issued_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: invoices fk_invoice_transaction; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT fk_invoice_transaction FOREIGN KEY (transaction_id) REFERENCES public.listing_transactions(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: leads fk_lead_assigned_subcity_admin; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT fk_lead_assigned_subcity_admin FOREIGN KEY (assigned_subcity_admin_id) REFERENCES public.subcity_admin_profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: leads fk_lead_closed_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT fk_lead_closed_by FOREIGN KEY (closed_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: leads fk_lead_customer_identity; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT fk_lead_customer_identity FOREIGN KEY (customer_identity_id) REFERENCES public.customer_identities(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: leads fk_lead_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT fk_lead_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: leads fk_lead_owning_advisor; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT fk_lead_owning_advisor FOREIGN KEY (owning_advisor_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: leads fk_lead_qualification_source; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leads
    ADD CONSTRAINT fk_lead_qualification_source FOREIGN KEY (qualification_source_lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: lease_contracts fk_lease_closing_subcity_admin; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lease_contracts
    ADD CONSTRAINT fk_lease_closing_subcity_admin FOREIGN KEY (closing_subcity_admin_id) REFERENCES public.subcity_admin_profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: lease_contracts fk_lease_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lease_contracts
    ADD CONSTRAINT fk_lease_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ledger_adjustments fk_ledger_adjustment_transaction; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_adjustments
    ADD CONSTRAINT fk_ledger_adjustment_transaction FOREIGN KEY (transaction_id) REFERENCES public.listing_transactions(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: transaction_ledger_entries fk_ledger_recipient; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_ledger_entries
    ADD CONSTRAINT fk_ledger_recipient FOREIGN KEY (recipient_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: transaction_ledger_entries fk_ledger_transaction; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_ledger_entries
    ADD CONSTRAINT fk_ledger_transaction FOREIGN KEY (transaction_id) REFERENCES public.listing_transactions(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: lister_verification_tasks fk_lister_verification_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lister_verification_tasks
    ADD CONSTRAINT fk_lister_verification_lead FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: lister_verification_tasks fk_lister_verification_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lister_verification_tasks
    ADD CONSTRAINT fk_lister_verification_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: lister_verification_tasks fk_lister_verification_offer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lister_verification_tasks
    ADD CONSTRAINT fk_lister_verification_offer FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: lister_verification_tasks fk_lister_verification_resolved_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lister_verification_tasks
    ADD CONSTRAINT fk_lister_verification_resolved_by FOREIGN KEY (resolved_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_media fk_listing_media_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_media
    ADD CONSTRAINT fk_listing_media_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_transactions fk_listing_transaction_commission_rule; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT fk_listing_transaction_commission_rule FOREIGN KEY (commission_rule_id) REFERENCES public.commission_rules(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_transactions fk_listing_transaction_executor; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT fk_listing_transaction_executor FOREIGN KEY (executed_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_transactions fk_listing_transaction_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT fk_listing_transaction_lead FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_transactions fk_listing_transaction_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT fk_listing_transaction_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_transactions fk_listing_transaction_offer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT fk_listing_transaction_offer FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_transactions fk_listing_transaction_payment_account; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT fk_listing_transaction_payment_account FOREIGN KEY (payment_account_id) REFERENCES public.company_payment_accounts(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_transactions fk_listing_transaction_variance_approver; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_transactions
    ADD CONSTRAINT fk_listing_transaction_variance_approver FOREIGN KEY (variance_approved_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listings fk_listings_local_broker; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT fk_listings_local_broker FOREIGN KEY (local_broker_id) REFERENCES public.local_broker_profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listings fk_listings_owner; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT fk_listings_owner FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listings fk_listings_sourcing_admin; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT fk_listings_sourcing_admin FOREIGN KEY (sourcing_admin_id) REFERENCES public.subcity_admin_profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: local_broker_profiles fk_local_broker_profile_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_broker_profiles
    ADD CONSTRAINT fk_local_broker_profile_id FOREIGN KEY (id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: local_broker_profiles fk_local_broker_subcity_admin_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_broker_profiles
    ADD CONSTRAINT fk_local_broker_subcity_admin_id FOREIGN KEY (managed_by_subcity_admin_id) REFERENCES public.subcity_admin_profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: offers fk_offer_advisor; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT fk_offer_advisor FOREIGN KEY (assigned_advisor_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: offer_events fk_offer_event_call_record; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_events
    ADD CONSTRAINT fk_offer_event_call_record FOREIGN KEY (call_record_id) REFERENCES public.call_center_on_behalf_actions(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: offer_events fk_offer_event_on_behalf_agent; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_events
    ADD CONSTRAINT fk_offer_event_on_behalf_agent FOREIGN KEY (on_behalf_agent_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: offers fk_offer_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT fk_offer_lead FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: call_center_on_behalf_actions fk_on_behalf_action_agent; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.call_center_on_behalf_actions
    ADD CONSTRAINT fk_on_behalf_action_agent FOREIGN KEY (agent_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: call_center_on_behalf_actions fk_on_behalf_action_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.call_center_on_behalf_actions
    ADD CONSTRAINT fk_on_behalf_action_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: call_center_on_behalf_actions fk_on_behalf_action_offer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.call_center_on_behalf_actions
    ADD CONSTRAINT fk_on_behalf_action_offer FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ownership_verifications fk_ownership_verification_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ownership_verifications
    ADD CONSTRAINT fk_ownership_verification_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payments fk_payment_transaction; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT fk_payment_transaction FOREIGN KEY (transaction_id) REFERENCES public.listing_transactions(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payout_requests fk_payout_payee; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payout_requests
    ADD CONSTRAINT fk_payout_payee FOREIGN KEY (payee_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payout_requests fk_payout_resolver; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payout_requests
    ADD CONSTRAINT fk_payout_resolver FOREIGN KEY (resolved_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payout_requests fk_payout_transaction; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payout_requests
    ADD CONSTRAINT fk_payout_transaction FOREIGN KEY (transaction_id) REFERENCES public.listing_transactions(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: property_metadata fk_property_metadata_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_metadata
    ADD CONSTRAINT fk_property_metadata_listing FOREIGN KEY (id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: property_requests fk_property_request_closed_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT fk_property_request_closed_by FOREIGN KEY (closed_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: property_requests fk_property_request_customer_identity; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT fk_property_request_customer_identity FOREIGN KEY (customer_identity_id) REFERENCES public.customer_identities(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: property_requests fk_property_request_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT fk_property_request_lead FOREIGN KEY (matched_lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: property_requests fk_property_request_matched_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT fk_property_request_matched_by FOREIGN KEY (matched_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: property_requests fk_property_request_prospect; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT fk_property_request_prospect FOREIGN KEY (authenticated_prospect_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: property_requests fk_property_request_saved_search; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT fk_property_request_saved_search FOREIGN KEY (saved_search_id) REFERENCES public.saved_searches(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: property_requests fk_property_request_sub_city; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.property_requests
    ADD CONSTRAINT fk_property_request_sub_city FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: reservation_conflicts fk_reservation_conflict_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reservation_conflicts
    ADD CONSTRAINT fk_reservation_conflict_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: reservation_conflicts fk_reservation_conflict_loser; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reservation_conflicts
    ADD CONSTRAINT fk_reservation_conflict_loser FOREIGN KEY (losing_agreement_id) REFERENCES public.agreements(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: reservation_conflicts fk_reservation_conflict_resolver; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reservation_conflicts
    ADD CONSTRAINT fk_reservation_conflict_resolver FOREIGN KEY (resolved_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: reservation_conflicts fk_reservation_conflict_winner; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reservation_conflicts
    ADD CONSTRAINT fk_reservation_conflict_winner FOREIGN KEY (winning_agreement_id) REFERENCES public.agreements(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: showing_requests fk_showing_broker; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT fk_showing_broker FOREIGN KEY (assigned_broker_id) REFERENCES public.local_broker_profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: showing_requests fk_showing_client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT fk_showing_client FOREIGN KEY (client_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: showing_requests fk_showing_lead; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT fk_showing_lead FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: showing_requests fk_showing_listing; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT fk_showing_listing FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: showing_requests fk_showing_rep; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT fk_showing_rep FOREIGN KEY (assigned_rep_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: showing_requests fk_showing_subcity_admin; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT fk_showing_subcity_admin FOREIGN KEY (assigned_subcity_admin_id) REFERENCES public.subcity_admin_profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: subcity_admin_profiles fk_subcity_admin_profile_id; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcity_admin_profiles
    ADD CONSTRAINT fk_subcity_admin_profile_id FOREIGN KEY (id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: identity_verifications identity_verifications_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.identity_verifications
    ADD CONSTRAINT identity_verifications_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: legal_documents legal_documents_lease_contract_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_lease_contract_id_fkey FOREIGN KEY (lease_contract_id) REFERENCES public.lease_contracts(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: legal_documents legal_documents_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_boost_records listing_boost_records_approved_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boost_records
    ADD CONSTRAINT listing_boost_records_approved_by_id_fkey FOREIGN KEY (approved_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_boost_records listing_boost_records_bank_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boost_records
    ADD CONSTRAINT listing_boost_records_bank_account_id_fkey FOREIGN KEY (bank_account_id) REFERENCES public.boost_bank_accounts(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_boost_records listing_boost_records_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boost_records
    ADD CONSTRAINT listing_boost_records_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: listing_boost_records listing_boost_records_package_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boost_records
    ADD CONSTRAINT listing_boost_records_package_id_fkey FOREIGN KEY (package_id) REFERENCES public.boost_packages(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: listing_boost_records listing_boost_records_requested_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_boost_records
    ADD CONSTRAINT listing_boost_records_requested_by_id_fkey FOREIGN KEY (requested_by_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: listing_reports listing_reports_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON DELETE CASCADE;


--
-- Name: listing_reports listing_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: listing_reports listing_reports_reviewed_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listing_reports
    ADD CONSTRAINT listing_reports_reviewed_by_id_fkey FOREIGN KEY (reviewed_by_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: listings listings_sub_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.listings
    ADD CONSTRAINT listings_sub_city_id_fkey FOREIGN KEY (sub_city_id) REFERENCES public.sub_cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: local_broker_profiles local_broker_profiles_primary_sub_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.local_broker_profiles
    ADD CONSTRAINT local_broker_profiles_primary_sub_city_id_fkey FOREIGN KEY (primary_sub_city_id) REFERENCES public.sub_cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: offer_advisor_actions offer_advisor_actions_advisor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_advisor_actions
    ADD CONSTRAINT offer_advisor_actions_advisor_id_fkey FOREIGN KEY (advisor_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: offer_advisor_actions offer_advisor_actions_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_advisor_actions
    ADD CONSTRAINT offer_advisor_actions_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON DELETE CASCADE;


--
-- Name: offer_events offer_events_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offer_events
    ADD CONSTRAINT offer_events_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON DELETE CASCADE;


--
-- Name: offers offers_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON DELETE CASCADE;


--
-- Name: offers offers_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: recently_viewed recently_viewed_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_viewed
    ADD CONSTRAINT recently_viewed_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: recently_viewed recently_viewed_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recently_viewed
    ADD CONSTRAINT recently_viewed_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: showing_requests showing_requests_listing_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showing_requests
    ADD CONSTRAINT showing_requests_listing_transaction_id_fkey FOREIGN KEY (listing_transaction_id) REFERENCES public.listing_transactions(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: sub_cities sub_cities_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sub_cities
    ADD CONSTRAINT sub_cities_city_id_fkey FOREIGN KEY (city_id) REFERENCES public.cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: subcity_admin_profiles subcity_admin_profiles_assigned_sub_city_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcity_admin_profiles
    ADD CONSTRAINT subcity_admin_profiles_assigned_sub_city_id_fkey FOREIGN KEY (assigned_sub_city_id) REFERENCES public.sub_cities(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: user_favorites user_favorites_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.listings(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: user_favorites user_favorites_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: objects objects_bucketId_fkey; Type: FK CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.objects
    ADD CONSTRAINT "objects_bucketId_fkey" FOREIGN KEY (bucket_id) REFERENCES storage.buckets(id);


--
-- Name: s3_multipart_uploads s3_multipart_uploads_bucket_id_fkey; Type: FK CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.s3_multipart_uploads
    ADD CONSTRAINT s3_multipart_uploads_bucket_id_fkey FOREIGN KEY (bucket_id) REFERENCES storage.buckets(id);


--
-- Name: s3_multipart_uploads_parts s3_multipart_uploads_parts_bucket_id_fkey; Type: FK CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.s3_multipart_uploads_parts
    ADD CONSTRAINT s3_multipart_uploads_parts_bucket_id_fkey FOREIGN KEY (bucket_id) REFERENCES storage.buckets(id);


--
-- Name: s3_multipart_uploads_parts s3_multipart_uploads_parts_upload_id_fkey; Type: FK CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.s3_multipart_uploads_parts
    ADD CONSTRAINT s3_multipart_uploads_parts_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES storage.s3_multipart_uploads(id) ON DELETE CASCADE;


--
-- Name: vector_indexes vector_indexes_bucket_id_fkey; Type: FK CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.vector_indexes
    ADD CONSTRAINT vector_indexes_bucket_id_fkey FOREIGN KEY (bucket_id) REFERENCES storage.buckets_vectors(id);


--
-- Name: audit_log_entries; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.audit_log_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: flow_state; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.flow_state ENABLE ROW LEVEL SECURITY;

--
-- Name: identities; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;

--
-- Name: instances; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.instances ENABLE ROW LEVEL SECURITY;

--
-- Name: mfa_amr_claims; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.mfa_amr_claims ENABLE ROW LEVEL SECURITY;

--
-- Name: mfa_challenges; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.mfa_challenges ENABLE ROW LEVEL SECURITY;

--
-- Name: mfa_factors; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.mfa_factors ENABLE ROW LEVEL SECURITY;

--
-- Name: one_time_tokens; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.one_time_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: refresh_tokens; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.refresh_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: saml_providers; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.saml_providers ENABLE ROW LEVEL SECURITY;

--
-- Name: saml_relay_states; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.saml_relay_states ENABLE ROW LEVEL SECURITY;

--
-- Name: schema_migrations; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.schema_migrations ENABLE ROW LEVEL SECURITY;

--
-- Name: sessions; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: sso_domains; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.sso_domains ENABLE ROW LEVEL SECURITY;

--
-- Name: sso_providers; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.sso_providers ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: auth; Owner: -
--

ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;

--
-- Name: advisor_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.advisor_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: agreement_code_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agreement_code_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: agreement_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agreement_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: agreement_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agreement_events ENABLE ROW LEVEL SECURITY;

--
-- Name: agreements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agreements ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: boost_bank_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.boost_bank_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: boost_packages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.boost_packages ENABLE ROW LEVEL SECURITY;

--
-- Name: broker_applications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.broker_applications ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_slots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_slots ENABLE ROW LEVEL SECURITY;

--
-- Name: call_center_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.call_center_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: call_center_on_behalf_actions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.call_center_on_behalf_actions ENABLE ROW LEVEL SECURITY;

--
-- Name: cities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cities ENABLE ROW LEVEL SECURITY;

--
-- Name: city_admin_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.city_admin_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: city_finance_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.city_finance_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: commission_rule_proposals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commission_rule_proposals ENABLE ROW LEVEL SECURITY;

--
-- Name: commission_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commission_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: contact_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contact_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_contact_points; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_contact_points ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_identities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.customer_identities ENABLE ROW LEVEL SECURITY;

--
-- Name: device_push_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.device_push_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: disputes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;

--
-- Name: identity_verifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.identity_verifications ENABLE ROW LEVEL SECURITY;

--
-- Name: in_app_notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.in_app_notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: in_app_notifications in_app_notifications_recipient_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY in_app_notifications_recipient_select ON public.in_app_notifications FOR SELECT TO authenticated USING ((recipient_id = auth.uid()));


--
-- Name: invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: lead_submission_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lead_submission_log ENABLE ROW LEVEL SECURITY;

--
-- Name: leads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

--
-- Name: lease_contracts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lease_contracts ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_adjustments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ledger_adjustments ENABLE ROW LEVEL SECURITY;

--
-- Name: legal_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.legal_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_boost_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_boost_records ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_media; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_media ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: listing_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listing_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: listings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;

--
-- Name: local_broker_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.local_broker_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: offer_advisor_actions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.offer_advisor_actions ENABLE ROW LEVEL SECURITY;

--
-- Name: offer_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.offer_events ENABLE ROW LEVEL SECURITY;

--
-- Name: offer_events offer_events_participant_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY offer_events_participant_select ON public.offer_events FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.offers o
     JOIN public.listings l ON ((l.id = o.listing_id)))
  WHERE ((o.id = offer_events.offer_id) AND ((o.tenant_id = auth.uid()) OR (auth.uid() = COALESCE(l.local_broker_id, l.owner_id)))))));


--
-- Name: offers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;

--
-- Name: offers offers_participant_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY offers_participant_select ON public.offers FOR SELECT TO authenticated USING (((tenant_id = auth.uid()) OR (auth.uid() = ( SELECT COALESCE(l.local_broker_id, l.owner_id) AS "coalesce"
   FROM public.listings l
  WHERE (l.id = offers.listing_id)))));


--
-- Name: user_favorites own favorites; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "own favorites" ON public.user_favorites TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));


--
-- Name: recently_viewed own recently viewed; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "own recently viewed" ON public.recently_viewed TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));


--
-- Name: saved_searches own saved searches; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "own saved searches" ON public.saved_searches TO authenticated USING ((profile_id = auth.uid())) WITH CHECK ((profile_id = auth.uid()));


--
-- Name: ownership_verifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ownership_verifications ENABLE ROW LEVEL SECURITY;

--
-- Name: payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

--
-- Name: payout_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: property_metadata; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.property_metadata ENABLE ROW LEVEL SECURITY;

--
-- Name: property_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.property_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: recently_viewed; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recently_viewed ENABLE ROW LEVEL SECURITY;

--
-- Name: reservation_conflicts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reservation_conflicts ENABLE ROW LEVEL SECURITY;

--
-- Name: saved_searches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.saved_searches ENABLE ROW LEVEL SECURITY;

--
-- Name: showing_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.showing_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: sub_cities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sub_cities ENABLE ROW LEVEL SECURITY;

--
-- Name: subcity_admin_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subcity_admin_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: system_configuration; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_configuration ENABLE ROW LEVEL SECURITY;

--
-- Name: transaction_ledger_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.transaction_ledger_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: user_favorites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_favorites ENABLE ROW LEVEL SECURITY;

--
-- Name: buckets; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;

--
-- Name: buckets_analytics; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.buckets_analytics ENABLE ROW LEVEL SECURITY;

--
-- Name: buckets_vectors; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.buckets_vectors ENABLE ROW LEVEL SECURITY;

--
-- Name: objects media_public_read; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY media_public_read ON storage.objects FOR SELECT USING ((bucket_id = 'media'::text));


--
-- Name: migrations; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.migrations ENABLE ROW LEVEL SECURITY;

--
-- Name: objects mobile_agreement_photo_upload; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY mobile_agreement_photo_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'media'::text) AND ((storage.foldername(name))[1] = 'agreements'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));


--
-- Name: objects mobile_owner_upload_listing_media; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY mobile_owner_upload_listing_media ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'media'::text) AND ((storage.foldername(name))[1] = 'listings'::text)));


--
-- Name: objects mobile_user_delete_avatar; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY mobile_user_delete_avatar ON storage.objects FOR DELETE TO authenticated USING (((bucket_id = 'media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));


--
-- Name: objects mobile_user_update_avatar; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY mobile_user_update_avatar ON storage.objects FOR UPDATE TO authenticated USING (((bucket_id = 'media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text))) WITH CHECK (((bucket_id = 'media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));


--
-- Name: objects mobile_user_upload_avatar; Type: POLICY; Schema: storage; Owner: -
--

CREATE POLICY mobile_user_upload_avatar ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'media'::text) AND ((storage.foldername(name))[1] = 'avatars'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));


--
-- Name: objects; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

--
-- Name: s3_multipart_uploads; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.s3_multipart_uploads ENABLE ROW LEVEL SECURITY;

--
-- Name: s3_multipart_uploads_parts; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.s3_multipart_uploads_parts ENABLE ROW LEVEL SECURITY;

--
-- Name: vector_indexes; Type: ROW SECURITY; Schema: storage; Owner: -
--

ALTER TABLE storage.vector_indexes ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict gIuqwYIySgyNAbLBjs40l9FxPVW7ckW6UXlgRbyIJQgY2RDaEaCEK7cHds7jpVg

