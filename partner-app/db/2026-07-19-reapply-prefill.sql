-- ---------------------------------------------------------------------------
-- Reapply pre-fill (pr-broker Part 4): "Tapping Reapply re-opens the 3-step
-- application form with previously entered data pre-filled."
--
-- Returns the current user's most recent broker application (all fields) so the
-- apply flow can restore Steps 1-3 for a rejected broker instead of making them
-- re-enter professional info and re-upload documents.
-- ---------------------------------------------------------------------------
create or replace function public.get_my_last_broker_application()
returns jsonb language plpgsql security definer set search_path = public as $$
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
grant execute on function public.get_my_last_broker_application() to authenticated;
