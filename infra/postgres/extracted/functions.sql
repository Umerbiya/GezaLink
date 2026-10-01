CREATE OR REPLACE FUNCTION public._attach_or_create_offer_lead(p_offer_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public._broker_tier(p_broker uuid)
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select tier::text from public.local_broker_profiles where id = p_broker;
$function$
;

CREATE OR REPLACE FUNCTION public._can_reschedule(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    exists (select 1 from public.subcity_admin_profiles sa where sa.id = p_id)
    or coalesce((select lb.tier::text from public.local_broker_profiles lb where lb.id = p_id), '') = 'premium';
$function$
;

CREATE OR REPLACE FUNCTION public._mark_agreement_signed(p_agreement_id uuid, p_which text, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public._require_broker()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
    join public.local_broker_profiles lb on lb.id = p.id
   where p.id = auth.uid() and p.role = 'local_broker';
  if v is null then raise exception 'not_broker' using errcode = 'P0001'; end if;
  return v;
end $function$
;

CREATE OR REPLACE FUNCTION public._require_call_center_agent()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
   where p.id = auth.uid()
     and p.role in ('call_center_agent', 'super_admin')
     and p.assignment_status::text <> 'revoked';
  if v is null then raise exception 'not_call_center' using errcode = 'P0001'; end if;
  return v;
end $function$
;

CREATE OR REPLACE FUNCTION public._require_scheduler()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public._slot_bounds(p_date date, p_idx integer, OUT start_at timestamp with time zone, OUT end_at timestamp with time zone)
 RETURNS record
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
begin
  case p_idx
    when 1 then start_at := (p_date || ' 06:00')::timestamptz; end_at := (p_date || ' 09:00')::timestamptz;
    when 2 then start_at := (p_date || ' 09:00')::timestamptz; end_at := (p_date || ' 12:00')::timestamptz;
    when 3 then start_at := (p_date || ' 14:00')::timestamptz; end_at := (p_date || ' 17:00')::timestamptz;
    when 4 then start_at := (p_date || ' 17:00')::timestamptz; end_at := (p_date || ' 20:00')::timestamptz;
    else raise exception 'invalid_input' using errcode = 'P0001';
  end case;
end $function$
;

CREATE OR REPLACE FUNCTION public._slot_index(p_ts timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case extract(hour from p_ts)::int
           when 6 then 1 when 9 then 2 when 14 then 3 when 17 then 4 else 0 end;
$function$
;

CREATE OR REPLACE FUNCTION public.adopt_guest_activity()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.apply_for_broker(p_phone text, p_sub_city_id uuid, p_note text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.approve_boost(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.become_owner()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.block_broker_slot(p_date date, p_slot_index integer, p_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.broker_delete_listing_video(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  delete from public.listing_media
  where id = p_media_id and media_type = 'video' and listing_id in (
    select id from public.listings where local_broker_id = b
  );
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.broker_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.cancel_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.clear_broker_deal(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  update public.listings
    set deal_price = null, deal_expires_at = null, deal_started_at = null, updated_at = now()
    where id = p_id and local_broker_id = b and deleted_at is null;
  if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.close_broker_deal(p_lead_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.confirm_closing_amount(p_transaction_id uuid, p_agrees boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.confirm_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.create_contact_attempt(p_listing_id uuid, p_contact text DEFAULT NULL::text, p_device_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.create_find_me_request(p_contact text, p_name text DEFAULT NULL::text, p_purpose text DEFAULT NULL::text, p_property_types text[] DEFAULT NULL::text[], p_sub_city_id uuid DEFAULT NULL::uuid, p_budget_min numeric DEFAULT NULL::numeric, p_budget_max numeric DEFAULT NULL::numeric, p_bedrooms_min integer DEFAULT NULL::integer, p_bathrooms_min integer DEFAULT NULL::integer, p_area_min integer DEFAULT NULL::integer, p_area_max integer DEFAULT NULL::integer, p_move_in_from date DEFAULT NULL::date, p_move_in_to date DEFAULT NULL::date, p_occupant_count integer DEFAULT NULL::integer, p_notes text DEFAULT NULL::text, p_saved_search_id uuid DEFAULT NULL::uuid, p_device_id text DEFAULT NULL::text, p_sub_city_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.delete_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.delete_notification(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  delete from public.in_app_notifications where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.expire_contact_attempts()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with upd as (
    update public.contact_attempts
       set status = 'expired'
     where status = 'pending'
       and expires_at < now()
    returning 1
  )
  select count(*)::int from upd;
$function$
;

CREATE OR REPLACE FUNCTION public.fn_lock_invoice_identity()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.invoice_number IS DISTINCT FROM NEW.invoice_number THEN
    RAISE EXCEPTION 'invoice_number is immutable';
  END IF;
  IF OLD.transaction_id IS DISTINCT FROM NEW.transaction_id THEN
    RAISE EXCEPTION 'invoice transaction_id is immutable';
  END IF;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.fn_lock_transaction_financials()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.closing_price IS DISTINCT FROM NEW.closing_price THEN
    RAISE EXCEPTION 'closing_price is immutable once a deal is closed';
  END IF;
  IF OLD.commission_rule_id IS NOT NULL AND OLD.commission_rule_id IS DISTINCT FROM NEW.commission_rule_id THEN
    RAISE EXCEPTION 'commission_rule_id is frozen once set';
  END IF;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.fn_set_geo_from_listing()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  SELECT l.sub_city_id, sc.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listings l JOIN public.sub_cities sc ON sc.id = l.sub_city_id
  WHERE l.id = NEW.listing_id;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.fn_set_geo_from_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  SELECT t.sub_city_id, t.city_id INTO NEW.sub_city_id, NEW.city_id
  FROM public.listing_transactions t WHERE t.id = NEW.transaction_id;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.get_boost_options()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_broker_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_deal(p_payout_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_notifications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'title', n.title, 'body', n.body, 'deep_link', n.deep_link,
      'is_read', n.is_read, 'created_at', n.created_at
    ) order by n.created_at desc), '[]'::jsonb)
    from (select * from public.in_app_notifications where recipient_id = b order by created_at desc limit 100) n
  );
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_showing(p_showing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_broker_status()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object(
    'role', (select role::text from public.profiles where id = auth.uid()),
    'application_status', (
      select status from public.broker_applications
      where applicant_id = auth.uid()
      order by created_at desc limit 1
    )
  );
$function$
;

CREATE OR REPLACE FUNCTION public.get_deal_commission_preview(p_lead_id uuid, p_closing_price numeric, p_contract_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_my_applications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_appointments()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_avatar_url()
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select avatar_url from public.profiles where id = auth.uid();
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_boost_requests()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_last_broker_application()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_my_listings()
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_notifications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'title', title, 'body', body, 'deep_link', deep_link,
           'is_read', is_read, 'created_at', created_at) order by created_at desc), '[]'::jsonb)
    into v from public.in_app_notifications where recipient_id = v_uid;
  return v;
end; $function$
;

CREATE OR REPLACE FUNCTION public.get_my_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_notification_prefs()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.get_offer_contact(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_offer_thread(p_offer_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.get_public_offer_counts(p_listing_ids uuid[])
 RETURNS TABLE(listing_id uuid, offer_count integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.listing_id, count(*)::int as offer_count
  from public.offers o
  where o.listing_id = any(p_listing_ids)
    and o.status in ('awaiting_owner', 'awaiting_tenant')
  group by o.listing_id;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.list_broker_deals(p_bucket text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.list_broker_listings(p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.list_broker_slots(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.list_cities()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name
  ) order by c.name), '[]'::jsonb)
  from public.cities c
  where c.is_active = true;
$function$
;

CREATE OR REPLACE FUNCTION public.list_deal_payment_accounts(p_lead_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.list_sub_cities()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sc.id, 'name', sc.name, 'city_id', sc.city_id, 'city_name', c.name
  ) order by c.name, sc.name), '[]'::jsonb)
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id
  where sc.is_active = true;
$function$
;

CREATE OR REPLACE FUNCTION public.mark_agreement_owner_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public._mark_agreement_signed(p_agreement_id, 'owner', p_occurred_at);
$function$
;

CREATE OR REPLACE FUNCTION public.mark_agreement_tenant_signed(p_agreement_id uuid, p_occurred_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public._mark_agreement_signed(p_agreement_id, 'tenant', p_occurred_at);
$function$
;

CREATE OR REPLACE FUNCTION public.mark_all_broker_notifications_read()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = b and is_read = false;
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.mark_all_notifications_read()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = v_uid and is_read = false;
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.mark_broker_notification_read(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = b;
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.mark_notification_read(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = v_uid;
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.notify_overdue_showings()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.notify_saved_search_matches()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end; $function$
;

CREATE OR REPLACE FUNCTION public.owner_add_listing_media(p_listing_id uuid, p_storage_url text, p_is_primary boolean DEFAULT false, p_sort_order integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_clear_deal(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_create_listing(p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_delete_listing(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_delete_listing_media(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_delete_listing_video(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_get_listing(p_id uuid)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_get_listing_video(p_listing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_get_single_unit(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_owner uuid; v_val boolean;
begin
  select owner_id, is_single_unit into v_owner, v_val from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  return v_val;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_list_listing_media(p_listing_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_list_offers(p_limit integer DEFAULT 20, p_cursor_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_id uuid DEFAULT NULL::uuid, p_bucket text DEFAULT 'all'::text)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_notify_self(p_template text, p_title text, p_body text, p_deep_link text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_renew_listing(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_request_video_upload(p_listing_id uuid, p_content_type text, p_size_bytes integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_set_media_order(p_listing_id uuid, p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_set_primary_media(p_media_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_set_single_unit(p_id uuid, p_value boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.listings where id = p_id;
  if v_owner is null then raise exception 'not_found'; end if;
  if v_owner <> auth.uid() then raise exception 'forbidden'; end if;
  update public.listings set is_single_unit = coalesce(p_value, true), updated_at = now() where id = p_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.owner_submit_listing(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.owner_update_listing(p_id uuid, p_title text, p_description text, p_price numeric, p_property_type text, p_purpose text, p_sub_city_id uuid, p_bedrooms integer DEFAULT 0, p_bathrooms integer DEFAULT 0, p_area_sqm numeric DEFAULT NULL::numeric, p_is_furnished boolean DEFAULT false, p_has_parking boolean DEFAULT false, p_has_generator boolean DEFAULT false, p_has_water_tank boolean DEFAULT false, p_has_elevator boolean DEFAULT false, p_has_security_guard boolean DEFAULT false, p_has_balcony_terrace boolean DEFAULT false, p_lat numeric DEFAULT NULL::numeric, p_lng numeric DEFAULT NULL::numeric, p_floor_count integer DEFAULT 0, p_woreda text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT false, p_construction_status text DEFAULT 'ready_to_move'::text, p_kitchens integer DEFAULT NULL::integer, p_nearby_schools text[] DEFAULT NULL::text[], p_nearby_hospitals text[] DEFAULT NULL::text[], p_nearby_markets text[] DEFAULT NULL::text[], p_deal_price numeric DEFAULT NULL::numeric, p_deal_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.register_agreement_photo(p_agreement_id uuid, p_storage_path text, p_file_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_platform text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  if coalesce(p_token, '') = '' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  insert into public.device_push_tokens (profile_id, expo_token, platform, updated_at)
  values (v_uid, p_token, p_platform, now())
  on conflict (expo_token) do update
    set profile_id = excluded.profile_id, platform = excluded.platform, updated_at = now();
  return jsonb_build_object('ok', true);
end; $function$
;

CREATE OR REPLACE FUNCTION public.reject_boost(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.renew_broker_listing(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.report_fall_through(p_offer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.report_listing(p_listing_id uuid, p_reasons text[], p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.request_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.request_broker_boost(p_listing_id uuid, p_package_id uuid, p_bank_account_id uuid, p_bank_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.request_showing(p_listing_id uuid, p_preferred_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.resolve_offer_advisor(p_listing_id uuid, p_tenant_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.respond_offer(p_offer_id uuid, p_action text, p_counter_amount numeric DEFAULT NULL::numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.respond_offer_on_behalf(p_offer_id uuid, p_on_behalf_of text, p_action text, p_counter_amount numeric DEFAULT NULL::numeric, p_call_outcome text DEFAULT NULL::text, p_verbal_consent text DEFAULT NULL::text, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.save_agreement_draft(p_client_draft_id text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.set_broker_listing_status(p_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.set_listing_high_value()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.submit_broker_application(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.submit_lead(p_listing_id uuid, p_name text, p_contact text, p_email text DEFAULT NULL::text, p_message text DEFAULT NULL::text, p_allow_direct_call boolean DEFAULT false, p_tc_accepted boolean DEFAULT false, p_device_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.submit_offer(p_listing_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.submit_offer_on_behalf(p_lead_id uuid, p_amount numeric, p_occupant_count integer, p_move_in_date date, p_verbal_consent text, p_lease_duration_months integer DEFAULT NULL::integer, p_occupant_type text DEFAULT NULL::text, p_has_pets boolean DEFAULT false, p_move_in_end date DEFAULT NULL::date, p_call_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.unblock_broker_slot(p_slot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b uuid := public._require_scheduler();
begin
  delete from public.calendar_slots
   where id = p_slot_id and owner_id = b and slot_type in ('personal_time','company_activity');
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.update_my_avatar(p_avatar_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  update public.profiles set avatar_url = p_avatar_url, updated_at = now() where id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.update_notification_prefs(p_prefs jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.update_partner_profile(p_full_name text DEFAULT NULL::text, p_avatar_url text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update public.profiles set
    full_name = coalesce(nullif(trim(coalesce(p_full_name, '')), ''), full_name),
    avatar_url = coalesce(p_avatar_url, avatar_url),
    updated_at = now()
  where id = auth.uid();
  return jsonb_build_object('ok', true);
end $function$
;

CREATE OR REPLACE FUNCTION public.upsert_broker_listing(p_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.verify_broker_showing_code(p_showing_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.withdraw_offer(p_offer_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

