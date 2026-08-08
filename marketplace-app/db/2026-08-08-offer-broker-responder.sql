-- Gezalink mobile: offer responder resolution — broker-managed listings (P0-B).
--
-- Bug: the offer RPCs keyed the non-tenant party on listings.owner_id ONLY, so a
-- broker-managed listing (listings.local_broker_id set) locked the managing broker
-- out of every offer on it — they could neither respond nor even see the offers, and
-- the owner (who does not transact on managed listings) was the only authorized party.
--
-- Fix: resolve the active non-tenant party as
--     coalesce(listings.local_broker_id, listings.owner_id)
-- in both respond_offer (turn/authorization check + notification recipient) and
-- owner_list_offers (the visibility filter). This is a plain resolution correction —
-- no dual-responder, no precedence/lockout logic, no owner-visibility feature. The
-- resolved party continues to act under the existing 'owner' OfferActorRole (the enum
-- is unchanged). local_broker_id references LocalBrokerProfile.id, which shares its PK
-- with Profile.id, so it compares directly against auth.uid().
--
-- Function bodies only — no schema/enum/index change — so there is no matching Prisma
-- migration (Prisma mirrors schema-level bits; these SECURITY DEFINER RPCs live here).
-- Supersedes respond_offer from 2026-08-08-offer-accept-locking.sql (P0-A locks/guards
-- preserved verbatim) and owner_list_offers from 2026-08-01-offers.sql.
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- respond_offer — accept / decline / counter. Responder = broker if managed, else owner.
-- (P0-A row locks + accept guard + single-unit reserve flow retained unchanged.)
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.respond_offer(
  p_offer_id       uuid,
  p_action         text,
  p_counter_amount numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_listing_id uuid;
  v_tenant_id  uuid;
  v_status     public."OfferStatus";
  v_owner      uuid;
  v_broker     uuid;
  v_responder  uuid;
  v_price      numeric;
  v_single     boolean;
  v_role       public."OfferActorRole";
  v_recipient  uuid;
  v_new_status public."OfferStatus";
  v_actor_name text;
  r            record;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  -- Lock the offer AND its listing for the duration of the transaction so that
  -- concurrent accepts of different offers on the same single-unit listing
  -- serialize on the listing row instead of both committing under READ COMMITTED.
  select ofr.listing_id, ofr.tenant_id, ofr.status,
         l.owner_id, l.local_broker_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status,
         v_owner, v_broker, v_price, v_single
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  -- The active non-tenant party is the managing broker if the listing is broker-managed,
  -- otherwise the owner. Both are authorized to respond and receive notifications; they
  -- act under the same 'owner' OfferActorRole.
  v_responder := coalesce(v_broker, v_owner);

  if v_uid = v_tenant_id then v_role := 'tenant';
  elsif v_uid = v_responder then v_role := 'owner';
  else raise exception 'forbidden';
  end if;

  if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'; end if;
  if v_status = 'awaiting_owner' and v_role <> 'owner' then raise exception 'not_your_turn'; end if;
  if v_status = 'awaiting_tenant' and v_role <> 'tenant' then raise exception 'not_your_turn'; end if;

  v_recipient := case when v_role = 'tenant' then v_responder else v_tenant_id end;

  if p_action = 'counter' then
    if p_counter_amount is null or p_counter_amount <= 0 then raise exception 'invalid_amount'; end if;
    if p_counter_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
    if p_counter_amount > v_price * 5 then raise exception 'invalid_amount'; end if;
    v_new_status := case when v_role = 'tenant' then 'awaiting_owner' else 'awaiting_tenant' end;
    update public.offers
       set current_amount = p_counter_amount, status = v_new_status, last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
      values (p_offer_id, v_uid, v_role, 'counter', p_counter_amount);

  elsif p_action = 'accept' then
    -- Under the offer+listing lock: a single-unit listing may hold only one
    -- accepted offer. Refuse a second explicitly (the partial unique index is the
    -- ultimate backstop; this yields a clean error, not a constraint violation).
    if v_single and exists (
      select 1 from public.offers
       where listing_id = v_listing_id and status = 'accepted' and id <> p_offer_id
    ) then
      raise exception 'offer_closed';
    end if;

    v_new_status := 'accepted';
    update public.offers
       set status = 'accepted', last_actor_role = v_role, is_single_unit = v_single, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant');
    if not found then raise exception 'offer_closed'; end if;
    insert into public.offer_events (offer_id, actor_id, actor_role, type)
      values (p_offer_id, v_uid, v_role, 'accept');

    -- Single-unit listing: lock it from new offers and close out every other
    -- pending offer. Multi-unit listings stay open with their other offers intact.
    if v_single then
      update public.listings
         set status = 'reserved', updated_at = now()
       where id = v_listing_id and status = 'active';

      for r in
        select id, tenant_id from public.offers
         where listing_id = v_listing_id and id <> p_offer_id
           and status in ('awaiting_owner', 'awaiting_tenant')
      loop
        update public.offers set status = 'auto_declined', updated_at = now() where id = r.id;
        insert into public.offer_events (offer_id, actor_id, actor_role, type)
          values (r.id, v_uid, v_role, 'auto_decline');
        insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
          values (
            r.tenant_id, 'offer_auto_declined',
            jsonb_build_object('offer_id', r.id, 'listing_id', v_listing_id),
            'Offer closed',
            'This listing is no longer available — another offer was accepted.',
            '/offers/' || r.id
          );
      end loop;
    end if;

  elsif p_action = 'decline' then
    v_new_status := 'declined';
    update public.offers
       set status = 'declined', last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type)
      values (p_offer_id, v_uid, v_role, 'decline');

  else
    raise exception 'invalid_action';
  end if;

  -- Notify the counterparty of this action (push is sent separately by the client).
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

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_list_offers — every offer on the caller's listings (as owner OR managing
-- broker), with tenant name. Same resolution as respond_offer, in the filter.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_list_offers()
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.updated_at desc), '[]'::json)
  from (
    select
      ofr.id, ofr.listing_id,
      ofr.current_amount::text as current_amount,
      ofr.status::text as status, ofr.last_actor_role::text as last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      p.full_name as tenant_name,
      l.title as listing_title, l.price::text as listing_price
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    join public.profiles p on p.id = ofr.tenant_id
    where coalesce(l.local_broker_id, l.owner_id) = auth.uid()
  ) t;
$$;

grant execute on function public.respond_offer(uuid, text, numeric) to authenticated;
grant execute on function public.owner_list_offers() to authenticated;

commit;
