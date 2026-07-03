-- B3: historical adoption sync (project.md §2.6.5). On sign-in, link prior guest
-- leads (matched by phone last-9-digits or email) to the authenticated profile.
-- SECURITY DEFINER; authenticated-only (needs auth.uid()). Applied 2026-07-02.
--
-- ShowingRequest linkage will be added here when showings move server-side (C2);
-- guest showings don't yet exist server-side.

create or replace function public.adopt_guest_activity()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

grant execute on function public.adopt_guest_activity() to authenticated;
