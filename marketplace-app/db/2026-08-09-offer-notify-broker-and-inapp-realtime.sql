-- Gezalink mobile: broker-aware new-offer notification + realtime in-app notifications.
--
-- Two notification fixes so the recipient actually gets alerted on an offer/counter:
--
-- 1. submit_offer wrote the "new offer" in_app_notification to listings.owner_id
--    ONLY. On a broker-MANAGED listing (local_broker_id set, owner_id a different
--    party who does not transact) the managing broker — the actual counterparty —
--    never got the notification. Resolve the recipient the same way every other
--    offer RPC does: coalesce(local_broker_id, owner_id). (respond_offer already
--    does this since 2026-08-08-offer-broker-responder.sql; submit_offer was missed,
--    same class of bug as 2026-08-09-offer-thread-contact-broker.sql.)
--
-- 2. in_app_notifications had RLS enabled with NO policies and was not in the
--    realtime publication, so the notification center only updated on focus/reconnect
--    (and, on real builds, push arrival). With no push in Expo Go, a recipient never
--    saw a new notification live. Add a recipient-scoped SELECT policy (+ grant) —
--    exposing only the caller's own notifications, exactly what get_my_notifications /
--    get_broker_notifications already return — and add the table to supabase_realtime
--    so the clients can subscribe and update the badge/list live.
--
-- Function body + policy/grant + publication only — no schema change, no Prisma
-- migration. Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- 1. submit_offer — notify the managing broker (else owner) of a new offer.
create or replace function public.submit_offer(
  p_listing_id           uuid,
  p_amount               numeric,
  p_occupant_count       int,
  p_move_in_date         date,
  p_lease_duration_months int     default null,
  p_occupant_type        text     default null,
  p_has_pets             boolean  default false,
  p_move_in_end          date     default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_price       numeric;
  v_owner       uuid;
  v_broker      uuid;
  v_recipient   uuid;
  v_single      boolean;
  v_offer_id    uuid;
  v_tenant_name text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select price, owner_id, local_broker_id, is_single_unit
    into v_price, v_owner, v_broker, v_single
    from public.listings
   where id = p_listing_id and is_public = true and status = 'active' and deleted_at is null;
  if v_price is null then raise exception 'listing_not_found'; end if;

  -- The non-tenant party is the managing broker if broker-managed, else the owner.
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

  begin
    insert into public.offers (
      listing_id, tenant_id, occupant_count, move_in_date, move_in_end_date, lease_duration_months,
      occupant_type, has_pets, initial_amount, current_amount, status, last_actor_role,
      is_single_unit, updated_at
    ) values (
      p_listing_id, v_uid, p_occupant_count, p_move_in_date, p_move_in_end, p_lease_duration_months,
      nullif(p_occupant_type, '')::public."OccupantType", coalesce(p_has_pets, false),
      p_amount, p_amount, 'awaiting_owner', 'tenant',
      coalesce(v_single, true), now()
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

  return v_offer_id;
end;
$$;

-- 2. Realtime read access for the notification center (recipient's own rows only).
grant select on public.in_app_notifications to authenticated;

drop policy if exists in_app_notifications_recipient_select on public.in_app_notifications;
create policy in_app_notifications_recipient_select on public.in_app_notifications
  for select to authenticated
  using (recipient_id = auth.uid());

commit;

-- Add the table to the realtime publication (idempotent).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'in_app_notifications'
  ) then
    alter publication supabase_realtime add table public.in_app_notifications;
  end if;
end $$;
