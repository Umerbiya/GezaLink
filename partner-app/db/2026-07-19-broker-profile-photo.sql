-- ---------------------------------------------------------------------------
-- Broker profile photo (pr-broker Part 11): the Profile screen shows a photo,
-- required at application time but previously dropped after approval. Persist it
-- on the profile, expose it via get_broker_context (falling back to the latest
-- application photo so existing brokers need no backfill), and let brokers
-- replace it through update_partner_profile.
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists avatar_url text;

-- get_broker_context — now returns avatar_url (profile → else latest application).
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
grant execute on function public.get_broker_context() to authenticated;

-- update_partner_profile — now also accepts an optional avatar object key.
-- Drop the single-arg version first so PostgREST resolves the new signature.
drop function if exists public.update_partner_profile(text);
create or replace function public.update_partner_profile(
  p_full_name text default null,
  p_avatar_url text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update public.profiles set
    full_name = coalesce(nullif(trim(coalesce(p_full_name, '')), ''), full_name),
    avatar_url = coalesce(p_avatar_url, avatar_url),
    updated_at = now()
  where id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.update_partner_profile(text, text) to authenticated;
