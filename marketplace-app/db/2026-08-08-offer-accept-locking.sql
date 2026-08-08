-- Gezalink mobile: offer accept concurrency hardening (P0-A).
--
-- Fixes the double-accept / duplicate-offer races in the offer RPCs from
-- 2026-08-01-offers.sql. Four changes, all in submit_offer / respond_offer:
--   1. respond_offer takes a FOR UPDATE lock on the offer + its listing, so
--      concurrent responses on the same listing serialize instead of racing.
--   2. The accept UPDATE is guarded (status IN awaiting_*) and refuses a second
--      accept on an already-accepted single-unit listing.
--   3. Accepting an offer on a single-unit listing flips the listing to `reserved`,
--      locking it from new offers (submit_offer already rejects non-active listings).
--      The fall-through flow (P1) is the only path back to `active` — until P1 ships
--      there is no automated reopen; a fallen-through reserved listing needs manual
--      intervention.
--   4. Two partial unique indexes make the "1 accepted per single-unit listing" and
--      "1 active negotiation per tenant x listing" rules DB-enforced invariants
--      rather than racy IF EXISTS checks.
--
-- Mirrored (schema half) in packages/database/prisma migrations
-- 20260808120000_listing_reserved_status + 20260808120100_offers_accept_locking.
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

-- `reserved` must be committed before respond_offer can flip a listing to it:
-- Postgres forbids using a newly added enum value in the transaction that adds it.
-- Run outside the main transaction below (autocommit).
alter type public."ListingStatus" add value if not exists 'reserved';

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Denormalized is_single_unit on offers (backs the accepted-offer index; a
--    filtered index on offers cannot reach through to the listings table).
--    Snapshotted at submit, refreshed on accept.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.offers add column if not exists is_single_unit boolean not null default true;
update public.offers o
   set is_single_unit = l.is_single_unit
  from public.listings l
 where l.id = o.listing_id and o.is_single_unit is distinct from l.is_single_unit;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Partial unique indexes — the real race guarantees.
-- ─────────────────────────────────────────────────────────────────────────────
-- At most one accepted offer per single-unit listing. Multi-unit listings are
-- excluded so they may hold several accepted offers.
create unique index if not exists offers_one_accepted_per_single_unit_idx
  on public.offers (listing_id) where status = 'accepted' and is_single_unit;
-- One active negotiation per tenant x listing (replaces the racy IF EXISTS check).
create unique index if not exists offers_one_active_per_tenant_listing_idx
  on public.offers (listing_id, tenant_id) where status in ('awaiting_owner', 'awaiting_tenant');

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. submit_offer — snapshot is_single_unit; the unique index (not the IF EXISTS
--    check alone) is now the guarantee against a duplicate active negotiation.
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
  v_single      boolean;
  v_offer_id    uuid;
  v_tenant_name text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  select price, owner_id, is_single_unit into v_price, v_owner, v_single
    from public.listings
   where id = p_listing_id and is_public = true and status = 'active' and deleted_at is null;
  if v_price is null then raise exception 'listing_not_found'; end if;
  if v_owner = v_uid then raise exception 'own_listing'; end if;

  if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
  if p_amount < v_price * 0.5 then raise exception 'offer_too_low'; end if;
  if p_amount > v_price * 5 then raise exception 'invalid_amount'; end if; -- typo / fat-finger guard
  if p_occupant_count is null or p_occupant_count < 1 or p_occupant_count > 50 then
    raise exception 'invalid_occupants';
  end if;
  if p_move_in_date is null or p_move_in_date < current_date then
    raise exception 'invalid_move_in_date';
  end if;
  if p_move_in_end is not null and p_move_in_end < p_move_in_date then
    raise exception 'invalid_move_in_date';
  end if;

  -- One active negotiation per tenant × listing. The IF EXISTS gives a friendly
  -- error on the common path; the partial unique index closes the concurrent race.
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
    -- Lost the race against a concurrent submit for the same tenant × listing.
    raise exception 'offer_exists';
  end;

  insert into public.offer_events (offer_id, actor_id, actor_role, type, amount)
    values (v_offer_id, v_uid, 'tenant', 'offer', p_amount);

  select full_name into v_tenant_name from public.profiles where id = v_uid;
  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_owner, 'offer_received',
      jsonb_build_object('offer_id', v_offer_id, 'listing_id', p_listing_id, 'amount', p_amount),
      'New offer received',
      coalesce(v_tenant_name, 'A tenant') || ' offered ' || to_char(p_amount, 'FM999,999,999') || ' ETB',
      '/offers/' || v_offer_id
    );

  return v_offer_id;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. respond_offer — accept / decline / counter with row locks + accept guard.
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
  select ofr.listing_id, ofr.tenant_id, ofr.status, l.owner_id, l.price, l.is_single_unit
    into v_listing_id, v_tenant_id, v_status, v_owner, v_price, v_single
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  if v_uid = v_tenant_id then v_role := 'tenant';
  elsif v_uid = v_owner then v_role := 'owner';
  else raise exception 'forbidden';
  end if;

  if v_status not in ('awaiting_owner', 'awaiting_tenant') then raise exception 'offer_closed'; end if;
  if v_status = 'awaiting_owner' and v_role <> 'owner' then raise exception 'not_your_turn'; end if;
  if v_status = 'awaiting_tenant' and v_role <> 'tenant' then raise exception 'not_your_turn'; end if;

  v_recipient := case when v_role = 'tenant' then v_owner else v_tenant_id end;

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

commit;
