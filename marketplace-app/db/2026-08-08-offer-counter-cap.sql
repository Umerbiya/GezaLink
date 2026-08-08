-- Gezalink mobile: cap counter rounds per negotiation (P2 — abuse guard).
--
-- The offer state machine allowed UNLIMITED counters (awaiting_owner ⇄
-- awaiting_tenant forever). Because each counter flips whose turn it is, no single
-- party can rapid-fire — but two parties (or a bad-faith one who keeps the thread
-- barely alive) can string a negotiation out indefinitely, endlessly pinging the
-- counterparty with `offer_counter` notifications. That is the harassment / spam
-- vector called out in the offers audit.
--
-- Fix: hard-cap the number of `counter` rounds per thread. Accept / decline /
-- withdraw stay available at ALL times — only *countering* is bounded, so a stalled
-- negotiation is forced to resolve (or be walked away from) instead of dragging on.
-- The append-only offer_events log is the source of truth for the round count.
--
-- Function body only — no schema/enum/index change — so there is no matching Prisma
-- migration (Prisma mirrors schema-level bits; these SECURITY DEFINER RPCs live here).
-- Supersedes respond_offer from 2026-08-08-offer-broker-responder.sql (P0-A locks +
-- accept guard + single-unit reserve flow and P0-B broker-responder resolution are
-- retained verbatim; only the counter branch gains the round cap).
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- respond_offer — accept / decline / counter. Counter path now round-capped.
-- (P0-A row locks + accept guard + single-unit reserve, P0-B broker responder
--  resolution: all unchanged.)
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
  v_uid            uuid := auth.uid();
  v_listing_id     uuid;
  v_tenant_id      uuid;
  v_status         public."OfferStatus";
  v_owner          uuid;
  v_broker         uuid;
  v_responder      uuid;
  v_price          numeric;
  v_single         boolean;
  v_role           public."OfferActorRole";
  v_recipient      uuid;
  v_new_status     public."OfferStatus";
  v_actor_name     text;
  v_counter_rounds int;
  -- Anti-harassment ceiling on counters per thread. Turn-based alternation means
  -- this is roughly v_max_counter_rounds/2 moves per side — ample for a genuine
  -- haggle, while bounding an endless back-and-forth.
  v_max_counter_rounds constant int := 10;
  r                record;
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

    -- Round cap: block further counters once the thread has exchanged the maximum.
    -- Accept / decline / withdraw remain open, so the thread can still terminate.
    select count(*) into v_counter_rounds
      from public.offer_events where offer_id = p_offer_id and type = 'counter';
    if v_counter_rounds >= v_max_counter_rounds then
      raise exception 'counter_limit_reached';
    end if;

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

grant execute on function public.respond_offer(uuid, text, numeric) to authenticated;

commit;
