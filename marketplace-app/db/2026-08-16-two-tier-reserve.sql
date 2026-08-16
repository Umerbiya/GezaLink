-- Gezalink mobile: two-tier reserve (§6, Phase 3) — offer side.
--
-- Replaces the deprecated single-tier hard-lock. Previously, accepting an offer
-- on a single-unit listing flipped it straight to `reserved` and auto-declined
-- every other pending offer. Now:
--
--   • accept (single-unit) flips the listing to `under_offer` (Tier 1, soft) and
--     leaves rival offers UNTOUCHED — they keep negotiating in parallel
--     ("Showings in progress"). Multiple offers may be `accepted` at once.
--   • submit_offer accepts listings in `active` OR `under_offer` (new offers are
--     still welcome during Tier 1).
--
-- The hard `reserved` lock (Tier 2) is taken LATER, when the first tenant signs
-- their Agreement — see partner-app/db/2026-08-16-two-tier-reserve-agreement.sql
-- (mark_agreement_tenant_signed). report_fall_through is updated in that same
-- file to reopen from either tier and re-notify the backup queue.
--
-- Supersedes submit_offer from 2026-08-09-offer-notify-broker-and-inapp-realtime
-- and respond_offer from 2026-08-08-offer-counter-cap (both reproduced verbatim
-- except the Tier-1 changes). Mirrors Prisma migration 20260815150000_two_tier_reserve.
-- Idempotent. APPLY to the shared Supabase project.

-- `under_offer` must be committed before the RPCs below can flip a listing to it.
alter type public."ListingStatus" add value if not exists 'under_offer';

begin;

-- Tier 1 allows MULTIPLE accepted offers to coexist on a single-unit listing, so
-- the old "at most one accepted per single-unit" partial unique index is dropped
-- (mirrors the Prisma migration). Exactly-one-winner is enforced at Tier 2 (the
-- listing-row lock in mark_agreement_tenant_signed), not here.
drop index if exists public.offers_one_accepted_per_single_unit_idx;

-- ─────────────────────────────────────────────────────────────────────────────
-- submit_offer — now accepts listings in `active` OR `under_offer`.
-- ─────────────────────────────────────────────────────────────────────────────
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

  -- Tier 1: a listing under offer still takes new offers (rivals negotiate in
  -- parallel until one tenant signs). Only the hard `reserved` lock blocks new offers.
  select price, owner_id, local_broker_id, is_single_unit
    into v_price, v_owner, v_broker, v_single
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

-- ─────────────────────────────────────────────────────────────────────────────
-- respond_offer — accept now flips to `under_offer` (Tier 1) and leaves rivals live.
-- (Counter round-cap + row locks + broker-responder resolution: unchanged.)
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
  v_max_counter_rounds constant int := 10;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select ofr.listing_id, ofr.tenant_id, ofr.status,
         l.owner_id, l.local_broker_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status,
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

  if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'; end if;
  if v_status = 'awaiting_owner' and v_role <> 'owner' then raise exception 'not_your_turn'; end if;
  if v_status = 'awaiting_tenant' and v_role <> 'tenant' then raise exception 'not_your_turn'; end if;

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
       set current_amount = p_counter_amount, status = v_new_status, last_actor_role = v_role, updated_at = now()
     where id = p_offer_id;
    insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
      values (p_offer_id, v_uid, v_role, 'counter', p_counter_amount);

  elsif p_action = 'accept' then
    -- Tier 1 (§6): accepting does NOT auto-decline rivals and does NOT hard-lock.
    -- Multiple offers may be accepted in parallel on a single-unit listing; the
    -- hard `reserved` lock is taken later, at the first tenant's signature. There
    -- is no longer a "one accepted per single-unit" guard here (index dropped).
    v_new_status := 'accepted';
    update public.offers
       set status = 'accepted', last_actor_role = v_role, is_single_unit = v_single, updated_at = now()
     where id = p_offer_id and status in ('awaiting_owner', 'awaiting_tenant');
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

-- ─────────────────────────────────────────────────────────────────────────────
-- report_fall_through — tier-aware reopen + backup-queue revival.
--
-- Supersedes 2026-08-08-offer-fall-through.sql. Two changes for §6 two-tier reserve:
--   • Reopen is now tier-aware: a `reserved` (Tier 2) listing reopens to `active`
--     and its 72h-reserve fields are cleared; an `under_offer` (Tier 1) listing
--     reopens only if this was its LAST accepted offer, otherwise it stays under
--     offer (other accepted offers still in play).
--   • When a Tier-2 reserve breaks, the suspended backup-offer queue is revived:
--     backup_queued_at is cleared and ONE consolidated notification is sent per
--     backup tenant (not one per offer round). Below the enum note: backups only
--     ever exist post-Tier-2, so the under_offer branch has none to revive.
-- Everything else (fell_through transition, "not a terms rejection" copy, advisor
-- routing for high-value) is retained verbatim from the P1 version.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.report_fall_through(p_offer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid           uuid := auth.uid();
  v_listing_id    uuid;
  v_tenant_id     uuid;
  v_status        public."OfferStatus";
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

  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.assigned_advisor_id,
         l.owner_id, l.local_broker_id, l.is_single_unit, l.is_high_value, l.title, l.status
    into v_listing_id, v_tenant_id, v_status, v_advisor_id,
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

  update public.offers
     set status = 'fell_through', last_actor_role = v_role, updated_at = now()
   where id = p_offer_id and status = 'accepted';
  if not found then raise exception 'offer_closed'; end if;

  insert into public.offer_events (offer_id, actor_id, actor_role, type)
    values (p_offer_id, v_uid, v_role, 'fell_through');

  -- Tier-aware reopen.
  if v_single then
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
  v_recipient := case when v_role = 'tenant' then v_responder else v_tenant_id end;
  select full_name into v_actor_name from public.profiles where id = v_uid;

  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_fell_through',
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing_id),
      'Arrangement fell through',
      coalesce(v_actor_name, 'The other party')
        || ' reported the accepted offer fell through — this is not a rejection of your terms. '
        || case when v_high_value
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
        'An accepted offer on "' || coalesce(v_listing_title, 'a listing')
          || '" fell through — re-coordinate with the parties and re-market the listing.',
        '/offers/' || p_offer_id
      );
  end if;

  return jsonb_build_object('status', 'fell_through', 'recipient_id', v_recipient);
end;
$$;

grant execute on function public.report_fall_through(uuid) to authenticated;

commit;
