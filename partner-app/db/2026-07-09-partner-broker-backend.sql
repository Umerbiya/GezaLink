-- ============================================================================
-- GezaLink Partner (broker app) backend — RPC surface.
-- All functions are SECURITY DEFINER, gated to the calling broker via auth.uid().
-- Idempotent: safe to re-run. Reuses the existing Prisma-owned tables.
-- ============================================================================

begin;

-- Drop prior versions first — CREATE OR REPLACE cannot change a function's return
-- type, so a re-run (or a pre-existing same-named function) would otherwise error.
drop function if exists public._require_broker();
drop function if exists public._broker_tier(uuid);
drop function if exists public._slot_bounds(date, int);
drop function if exists public._slot_index(timestamptz);
drop function if exists public.list_sub_cities();
drop function if exists public.list_cities();
drop function if exists public.get_broker_context();
drop function if exists public.submit_broker_application(jsonb);
drop function if exists public.get_broker_dashboard();
drop function if exists public.list_broker_listings(text);
drop function if exists public.get_broker_listing(uuid);
drop function if exists public.upsert_broker_listing(uuid, jsonb);
drop function if exists public.set_broker_listing_status(uuid, text);
drop function if exists public.list_broker_deals(text);
drop function if exists public.get_broker_deal(uuid);
drop function if exists public.close_broker_deal(uuid, jsonb);
drop function if exists public.list_broker_slots(date, date);
drop function if exists public.block_broker_slot(date, int, text);
drop function if exists public.unblock_broker_slot(uuid);
drop function if exists public.reschedule_broker_showing(uuid, date, int);
drop function if exists public.get_broker_showing(uuid);
drop function if exists public.start_broker_showing(uuid, numeric, numeric);
drop function if exists public.verify_broker_showing_code(uuid, text);
drop function if exists public.complete_broker_showing(uuid, text, text);
drop function if exists public.get_broker_notifications();
drop function if exists public.mark_broker_notification_read(uuid);
drop function if exists public.mark_all_broker_notifications_read();

-- ---------------------------------------------------------------------------
-- broker_applications: richer application fields (pr-broker Part 3). Prisma-owned;
-- added here idempotently so a later db push is a no-op.
-- ---------------------------------------------------------------------------
alter table public.broker_applications add column if not exists full_name text;
alter table public.broker_applications add column if not exists email text;
alter table public.broker_applications add column if not exists company_name text;
alter table public.broker_applications add column if not exists years_experience text;
alter table public.broker_applications add column if not exists national_id_number text;
alter table public.broker_applications add column if not exists business_license_no text;
alter table public.broker_applications add column if not exists national_id_url text;
alter table public.broker_applications add column if not exists profile_photo_url text;
alter table public.broker_applications add column if not exists business_license_url text;
alter table public.broker_applications add column if not exists additional_docs jsonb not null default '[]'::jsonb;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public._require_broker()
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  select p.id into v
    from public.profiles p
    join public.local_broker_profiles lb on lb.id = p.id
   where p.id = auth.uid() and p.role = 'local_broker';
  if v is null then raise exception 'not_broker' using errcode = 'P0001'; end if;
  return v;
end $$;

create or replace function public._broker_tier(p_broker uuid)
returns text language sql security definer set search_path = public as $$
  select tier::text from public.local_broker_profiles where id = p_broker;
$$;

-- Fixed daily slot boundaries (pr-broker §9.1).
create or replace function public._slot_bounds(p_date date, p_idx int, out start_at timestamptz, out end_at timestamptz)
language plpgsql immutable as $$
begin
  case p_idx
    when 1 then start_at := (p_date || ' 06:00')::timestamptz; end_at := (p_date || ' 09:00')::timestamptz;
    when 2 then start_at := (p_date || ' 09:00')::timestamptz; end_at := (p_date || ' 12:00')::timestamptz;
    when 3 then start_at := (p_date || ' 14:00')::timestamptz; end_at := (p_date || ' 17:00')::timestamptz;
    when 4 then start_at := (p_date || ' 17:00')::timestamptz; end_at := (p_date || ' 20:00')::timestamptz;
    else raise exception 'invalid_input' using errcode = 'P0001';
  end case;
end $$;

create or replace function public._slot_index(p_ts timestamptz)
returns int language sql immutable as $$
  select case extract(hour from p_ts)::int
           when 6 then 1 when 9 then 2 when 14 then 3 when 17 then 4 else 0 end;
$$;

-- ---------------------------------------------------------------------------
-- list_cities — for city select in listing/application forms (public).
-- ---------------------------------------------------------------------------
create or replace function public.list_cities()
returns jsonb language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name
  ) order by c.name), '[]'::jsonb)
  from public.cities c
  where c.is_active = true;
$$;
grant execute on function public.list_cities() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- list_sub_cities — for application + listing forms (public).
-- ---------------------------------------------------------------------------
create or replace function public.list_sub_cities()
returns jsonb language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', sc.id, 'name', sc.name, 'city_id', sc.city_id, 'city_name', c.name
  ) order by c.name, sc.name), '[]'::jsonb)
  from public.sub_cities sc
  join public.cities c on c.id = sc.city_id
  where sc.is_active = true;
$$;
grant execute on function public.list_sub_cities() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- get_broker_context — central identity/gating object. Callable by any auth user.
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_context()
returns jsonb language plpgsql security definer set search_path = public as $$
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
grant execute on function public.get_broker_context() to authenticated;

-- ---------------------------------------------------------------------------
-- submit_broker_application (pr-broker Part 3).
-- ---------------------------------------------------------------------------
create or replace function public.submit_broker_application(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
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
grant execute on function public.submit_broker_application(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- get_broker_dashboard (pr-broker Part 6).
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_dashboard()
returns jsonb language plpgsql security definer set search_path = public as $$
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
      select count(*) from public.payout_requests pr
        join public.listing_transactions t on t.id = pr.transaction_id
       where pr.payee_id = b and pr.payout_type='broker' and t.verification_status='pending_financial_verification'),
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
grant execute on function public.get_broker_dashboard() to authenticated;

-- ---------------------------------------------------------------------------
-- Listings (pr-broker Part 7). Rejected listings are modelled as status=draft
-- with a rejection_reason (kept off the marketplace).
-- ---------------------------------------------------------------------------
create or replace function public.list_broker_listings(p_status text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'created_at' desc), '[]'::jsonb) from (
      select jsonb_build_object(
        'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
        'purpose', l.purpose, 'property_type', l.property_type,
        'status', case when l.status = 'draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
        'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
        'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'area_sqm', pm.area_sqm,
        'floor_count', pm.floor_count,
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
        'cover_url', (select storage_url from public.listing_media m where m.listing_id = l.id order by is_primary desc, sort_order asc limit 1),
        'images', '[]'::jsonb,
        'active_leads', (select count(*) from public.leads ld where ld.listing_id = l.id and ld.status not in ('archived','converted')),
        'rejection_reason', l.rejection_reason,
        'suspended', (l.status = 'closed'),
        'is_negotiable', l.is_negotiable,
        'is_high_value', l.is_high_value,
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
grant execute on function public.list_broker_listings(text) to authenticated;

create or replace function public.get_broker_listing(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'id', l.id, 'title', l.title, 'description', l.description, 'price', l.price,
    'purpose', l.purpose, 'property_type', l.property_type,
    'status', case when l.status='draft' and l.rejection_reason is not null then 'rejected' else l.status::text end,
    'subcity_id', l.sub_city_id, 'subcity_name', sc.name, 'woreda', pm.woreda,
    'bedrooms', pm.bedrooms, 'bathrooms', pm.bathrooms, 'area_sqm', pm.area_sqm,
    'floor_count', pm.floor_count,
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
    'cover_url', (select storage_url from public.listing_media m where m.listing_id=l.id order by is_primary desc, sort_order asc limit 1),
    'images', coalesce((select jsonb_agg(storage_url order by sort_order) from public.listing_media m where m.listing_id=l.id), '[]'::jsonb),
    'active_leads', (select count(*) from public.leads ld where ld.listing_id=l.id and ld.status not in ('archived','converted')),
    'rejection_reason', l.rejection_reason, 'suspended', (l.status='closed'),
    'is_negotiable', l.is_negotiable, 'is_high_value', l.is_high_value
  ) into v
  from public.listings l
  left join public.sub_cities sc on sc.id = l.sub_city_id
  left join public.property_metadata pm on pm.id = l.id
  where l.id = p_id and l.local_broker_id = b and l.deleted_at is null;
  if v is null then raise exception 'listing_not_found' using errcode='P0002'; end if;
  return v;
end $$;
grant execute on function public.get_broker_listing(uuid) to authenticated;

create or replace function public.upsert_broker_listing(p_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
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
begin
  -- Standard → Pending Approval; Verified/Premium → Active immediately (pr-broker §7.2).
  v_status := case when v_tier = 'standard' then 'pending_verification' else 'active' end;
  v_public := (v_status = 'active');

  if v_id is null then
    insert into public.listings (
      title, description, price, is_negotiable, property_type, purpose, sub_city_id, listing_source,
      owner_id, local_broker_id, status, is_public, activated_at, updated_at, rejection_reason,
      lat, lng
    ) values (
      p_payload->>'title', nullif(p_payload->>'description', ''),
      (p_payload->>'price')::numeric, coalesce((p_payload->>'is_negotiable')::boolean, false), (p_payload->>'property_type')::public."PropertyType",
      (p_payload->>'purpose')::public."ListingPurpose", (p_payload->>'subcity_id')::uuid, v_source::public."ListingSource",
      b, b, v_status::public."ListingStatus", v_public,
      case when v_public then now() else null end, now(), null,
      nullif(p_payload->>'lat', '')::numeric, nullif(p_payload->>'lng', '')::numeric
    ) returning id into v_id;
  else
    update public.listings set
      title = p_payload->>'title',
      description = nullif(p_payload->>'description', ''),
      price = (p_payload->>'price')::numeric,
      is_negotiable = coalesce((p_payload->>'is_negotiable')::boolean, false),
      property_type = (p_payload->>'property_type')::public."PropertyType",
      purpose = (p_payload->>'purpose')::public."ListingPurpose",
      sub_city_id = (p_payload->>'subcity_id')::uuid,
      status = v_status::public."ListingStatus",
      is_public = v_public,
      lat = nullif(p_payload->>'lat', '')::numeric,
      lng = nullif(p_payload->>'lng', '')::numeric,
      -- Keep prior rejection_reason so the SubCity review screen can show a
      -- "Resubmission" badge with context; it is cleared on approval.
      activated_at = case when v_public and activated_at is null then now() else activated_at end,
      updated_at = now()
    where id = v_id and local_broker_id = b and deleted_at is null;
    if not found then raise exception 'listing_not_found' using errcode='P0002'; end if;
  end if;

  -- property_metadata (1:1 with listing id)
  insert into public.property_metadata (
    id, woreda, bedrooms, bathrooms, area_sqm, floor_count,
    is_furnished, has_parking, has_generator, has_water_tank, has_elevator, has_security_guard, has_balcony_terrace,
    updated_at
  )
  values (
    v_id, p_payload->>'woreda',
    coalesce((p_payload->>'bedrooms')::int, 0), coalesce((p_payload->>'bathrooms')::int, 0),
    nullif(p_payload->>'area_sqm','')::numeric, coalesce((p_payload->>'floor')::int, 0),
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
    area_sqm = excluded.area_sqm, floor_count = excluded.floor_count,
    is_furnished = excluded.is_furnished, has_parking = excluded.has_parking,
    has_generator = excluded.has_generator, has_water_tank = excluded.has_water_tank,
    has_elevator = excluded.has_elevator, has_security_guard = excluded.has_security_guard,
    has_balcony_terrace = excluded.has_balcony_terrace,
    updated_at = now();

  -- Replace media with the submitted ordered set.
  delete from public.listing_media where listing_id = v_id;
  for v_key in select jsonb_array_elements_text(v_imgs) loop
    insert into public.listing_media (listing_id, storage_url, upload_source, is_primary, sort_order, uploaded_by_id)
    values (v_id, v_key, 'owner_upload', v_i = 0, v_i, b);
    v_i := v_i + 1;
  end loop;

  return jsonb_build_object('id', v_id, 'status', v_status);
end $$;
grant execute on function public.upsert_broker_listing(uuid, jsonb) to authenticated;

create or replace function public.set_broker_listing_status(p_id uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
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
grant execute on function public.set_broker_listing_status(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Deals (pr-broker Part 8).
-- ---------------------------------------------------------------------------
create or replace function public.list_broker_deals(p_bucket text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
begin
  return (
    select coalesce(jsonb_agg(row order by row->>'closed_at' desc nulls last), '[]'::jsonb) from (
      select jsonb_build_object(
        'payout_id', pr.id, 'transaction_id', t.id, 'listing_id', l.id, 'listing_title', l.title,
        'closing_price', t.closing_price, 'commission_amount', pr.amount,
        'contract_type', t.contract_type, 'payment_channel', pr.payment_channel,
        'payment_reference', pr.payment_reference, 'payment_date', pr.payment_date,
        'invoice_number', inv.invoice_number, 'invoice_status', inv.status,
        'verification_status', t.verification_status, 'commission_status', pr.status,
        'buyer_name', t.buyer_name, 'buyer_phone', t.buyer_phone, 'closed_at', t.closed_at,
        'bucket', case
          when t.verification_status = 'pending_financial_verification' then 'pending'
          when pr.status = 'settled' then 'paid' else 'active' end
      ) as row
      from public.payout_requests pr
      join public.listing_transactions t on t.id = pr.transaction_id
      join public.listings l on l.id = t.listing_id
      left join public.invoices inv on inv.transaction_id = t.id
      where pr.payee_id = b and pr.payout_type = 'broker'
        and case p_bucket
              when 'pending' then t.verification_status = 'pending_financial_verification'
              when 'paid' then pr.status = 'settled'
              else t.verification_status = 'verified' and pr.status in ('pending','approved','payment_submitted')
            end
    ) q
  );
end $$;
grant execute on function public.list_broker_deals(text) to authenticated;

create or replace function public.get_broker_deal(p_payout_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker(); v jsonb;
begin
  select jsonb_build_object(
    'payout_id', pr.id, 'transaction_id', t.id, 'listing_id', l.id, 'listing_title', l.title,
    'closing_price', t.closing_price, 'commission_amount', pr.amount,
    'contract_type', t.contract_type, 'payment_channel', pr.payment_channel,
    'payment_reference', pr.payment_reference, 'payment_date', pr.payment_date,
    'invoice_number', inv.invoice_number, 'invoice_status', inv.status,
    'verification_status', t.verification_status, 'commission_status', pr.status,
    'buyer_name', t.buyer_name, 'buyer_phone', t.buyer_phone, 'closed_at', t.closed_at,
    'bucket', case
      when t.verification_status='pending_financial_verification' then 'pending'
      when pr.status='settled' then 'paid' else 'active' end
  ) into v
  from public.payout_requests pr
  join public.listing_transactions t on t.id = pr.transaction_id
  join public.listings l on l.id = t.listing_id
  left join public.invoices inv on inv.transaction_id = t.id
  where pr.id = p_payout_id and pr.payee_id = b and pr.payout_type = 'broker';
  if v is null then raise exception 'not_found' using errcode='P0002'; end if;
  return v;
end $$;
grant execute on function public.get_broker_deal(uuid) to authenticated;

create or replace function public.close_broker_deal(p_lead_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_tier text := public._broker_tier(b);
  v_lead record;
  v_listing record;
  v_price numeric := (p_payload->>'closing_price')::numeric;
  v_company_pct numeric;
  v_total numeric;
  v_broker_pct numeric;
  v_broker_amt numeric;
  v_txn uuid;
begin
  if v_tier <> 'premium' then raise exception 'not_premium' using errcode='P0001'; end if;
  if v_price is null or v_price <= 0 then raise exception 'invalid_input' using errcode='P0001'; end if;

  select * into v_lead from public.leads where id = p_lead_id;
  if v_lead is null then raise exception 'not_found' using errcode='P0002'; end if;
  select * into v_listing from public.listings where id = v_lead.listing_id and local_broker_id = b;
  if v_listing is null then raise exception 'forbidden' using errcode='P0003'; end if;
  if exists (select 1 from public.listing_transactions where listing_id = v_listing.id) then
    raise exception 'duplicate_application' using errcode='P0004';
  end if;

  select coalesce(company_commission_percentage, 20) into v_company_pct
    from public.system_configuration where id = 'GLOBAL_SETTINGS';
  v_company_pct := coalesce(v_company_pct, 20);
  v_total := round(v_price * v_company_pct / 100.0, 2);

  select broker_share_percentage into v_broker_pct
    from public.commission_settings where listing_source = v_listing.listing_source;
  v_broker_pct := coalesce(v_broker_pct, 30);  -- conservative default when unconfigured
  v_broker_amt := round(v_total * v_broker_pct / 100.0, 2);

  insert into public.listing_transactions (
    listing_id, closing_price, closed_at, executed_by_id, listing_source,
    contract_type, buyer_name, buyer_phone, payment_channel, payment_reference,
    remarks, total_commission, verification_status
  ) values (
    v_listing.id, v_price, now(), b, v_listing.listing_source,
    (p_payload->>'contract_type')::public."ContractType", p_payload->>'buyer_name', p_payload->>'buyer_phone',
    (p_payload->>'payment_channel')::public."PaymentChannel", p_payload->>'payment_reference',
    p_payload->>'remarks', v_total, 'pending_financial_verification'
  ) returning id into v_txn;

  insert into public.payout_requests (payee_id, transaction_id, amount, status, payout_type)
  values (b, v_txn, v_broker_amt, 'pending', 'broker');

  update public.leads set status = 'converted' where id = p_lead_id;

  return jsonb_build_object('transaction_id', v_txn);
end $$;
grant execute on function public.close_broker_deal(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Schedule (pr-broker Part 9). Available slots are synthesized client-side —
-- only blocks and showings have rows.
-- ---------------------------------------------------------------------------
create or replace function public.list_broker_slots(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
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
grant execute on function public.list_broker_slots(date, date) to authenticated;

create or replace function public.block_broker_slot(p_date date, p_slot_index int, p_type text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  s timestamptz; e timestamptz; v_id uuid;
begin
  if p_type not in ('personal_time','company_activity') then raise exception 'invalid_input' using errcode='P0001'; end if;
  select start_at, end_at into s, e from public._slot_bounds(p_date, p_slot_index);

  if exists (
    select 1 from public.calendar_slots
     where owner_id = b and start_at = s and slot_type = 'showing_scheduled'
  ) then raise exception 'slot_taken' using errcode='P0002'; end if;

  -- Replace any existing personal/company block on the same slot.
  delete from public.calendar_slots
   where owner_id = b and start_at = s and slot_type in ('personal_time','company_activity');

  insert into public.calendar_slots (owner_id, slot_type, start_at, end_at, updated_at)
  values (b, p_type::public."CalendarSlotType", s, e, now())
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;
grant execute on function public.block_broker_slot(date, int, text) to authenticated;

create or replace function public.unblock_broker_slot(p_slot_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
begin
  delete from public.calendar_slots
   where id = p_slot_id and owner_id = b and slot_type in ('personal_time','company_activity');
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.unblock_broker_slot(uuid) to authenticated;

create or replace function public.reschedule_broker_showing(p_showing_id uuid, p_date date, p_slot_index int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  s timestamptz; e timestamptz; v_slot uuid; v_client uuid; v_title text;
begin
  if coalesce(public._broker_tier(b),'') <> 'premium' then raise exception 'not_premium' using errcode='P0001'; end if;
  select start_at, end_at into s, e from public._slot_bounds(p_date, p_slot_index);

  -- Ownership: the showing must sit on this broker's calendar.
  select cs.id into v_slot from public.calendar_slots cs
   where cs.showing_request_id = p_showing_id and cs.owner_id = b;
  if v_slot is null then raise exception 'showing_not_found' using errcode='P0002'; end if;

  -- Target slot must be free (no block, no other showing).
  if exists (select 1 from public.calendar_slots where owner_id=b and start_at=s and id <> v_slot) then
    raise exception 'slot_taken' using errcode='P0003';
  end if;

  update public.calendar_slots set start_at = s, end_at = e, updated_at = now() where id = v_slot;
  update public.showing_requests
     set scheduled_at = s, updated_at = now(),
         bypass_note = coalesce(bypass_note,'') -- no-op guard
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
grant execute on function public.reschedule_broker_showing(uuid, date, int) to authenticated;

-- ---------------------------------------------------------------------------
-- Showing execution (pr-broker Part 10).
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_showing(p_showing_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker(); v jsonb;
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
  where sr.id = p_showing_id and sr.assigned_broker_id = b;
  if v is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  return v;
end $$;
grant execute on function public.get_broker_showing(uuid) to authenticated;

create or replace function public.start_broker_showing(p_showing_id uuid, p_lat numeric, p_lng numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker(); v_started timestamptz := now();
begin
  update public.showing_requests
     set status = 'in_progress', started_at = v_started, start_lat = p_lat, start_lng = p_lng, updated_at = now()
   where id = p_showing_id and assigned_broker_id = b;
  if not found then raise exception 'showing_not_found' using errcode='P0002'; end if;
  return jsonb_build_object('started_at', v_started, 'located', (p_lat is not null));
end $$;
grant execute on function public.start_broker_showing(uuid, numeric, numeric) to authenticated;

create or replace function public.verify_broker_showing_code(p_showing_id uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker(); v_code text;
begin
  select verification_code into v_code from public.showing_requests
   where id = p_showing_id and assigned_broker_id = b;
  if v_code is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  if v_code <> regexp_replace(coalesce(p_code,''), '\s', '', 'g') then
    raise exception 'code_mismatch' using errcode='P0003';
  end if;
  update public.showing_requests
     set client_confirmed = true, code_verified_at = now(),
         last_client_interaction_at = now(), updated_at = now()
   where id = p_showing_id;
  return jsonb_build_object('verified', true);
end $$;
grant execute on function public.verify_broker_showing_code(uuid, text) to authenticated;

create or replace function public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_broker();
  v_sr record;
begin
  if p_outcome not in ('interested','not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend') then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  select * into v_sr from public.showing_requests where id = p_showing_id and assigned_broker_id = b;
  if v_sr is null then raise exception 'showing_not_found' using errcode='P0002'; end if;

  -- Attendance rule: a no-show is only valid when the code was never verified,
  -- and any other outcome requires a verified code (pr-broker §10.2–10.3).
  if p_outcome = 'tenant_did_not_attend' and v_sr.code_verified_at is not null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_outcome <> 'tenant_did_not_attend' and v_sr.code_verified_at is null then
    raise exception 'code_required' using errcode='P0003';
  end if;

  update public.showing_requests
     set status = case when p_outcome = 'owner_cancelled' then 'cancelled' else 'completed' end,
         outcome = p_outcome::public."ShowingOutcome",
         bypass_note = coalesce(p_note, bypass_note),
         updated_at = now()
   where id = p_showing_id;

  -- Lead transitions.
  if v_sr.lead_id is not null then
    update public.leads set status = case p_outcome
        when 'interested' then 'negotiating'
        when 'not_interested' then 'archived'
        else status end
      where id = v_sr.lead_id;
  end if;

  -- Owner cancellation flags the listing for an availability re-check.
  if p_outcome = 'owner_cancelled' then
    update public.listings set last_verified_at = null where id = v_sr.listing_id;
  end if;

  return jsonb_build_object('ok', true, 'outcome', p_outcome);
end $$;
grant execute on function public.complete_broker_showing(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Notifications (reuse in_app_notifications).
-- ---------------------------------------------------------------------------
create or replace function public.get_broker_notifications()
returns jsonb language plpgsql security definer set search_path = public as $$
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
grant execute on function public.get_broker_notifications() to authenticated;

create or replace function public.mark_broker_notification_read(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where id = p_id and recipient_id = b;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.mark_broker_notification_read(uuid) to authenticated;

create or replace function public.mark_all_broker_notifications_read()
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid := public._require_broker();
begin
  update public.in_app_notifications set is_read = true, read_at = now()
   where recipient_id = b and is_read = false;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.mark_all_broker_notifications_read() to authenticated;

commit;
