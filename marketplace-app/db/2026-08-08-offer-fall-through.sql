-- Gezalink mobile: post-acceptance fall-through (P1).
--
-- An accepted offer can still collapse before the lease is signed: the tenant
-- withdraws after the showing, the owner reneges, or someone no-shows. These are
-- ONE lumped outcome — a `fell_through` terminal state distinct from `declined`
-- (no terms were rejected; an accepted arrangement fell apart). Reporting it:
--   1. flips the offer accepted -> fell_through (append-only: the accepted row is
--      not otherwise mutated, and a distinct fell_through event is logged),
--   2. reopens a single-unit listing that was flipped to `reserved` on accept
--      (2026-08-08-offer-accept-locking.sql) back to `active` so it takes new
--      offers — WITHOUT reviving or notifying previously auto_declined tenants,
--   3. notifies with "not a terms rejection" context. High-value (managed)
--      listings route the follow-up through the call center (the assigned advisor)
--      rather than opening a direct owner<->tenant channel, consistent with the
--      anti-leakage protocol; below-threshold listings notify the counterparty.
--
-- No commission is touched: commission fires at close_broker_deal (lease signing),
-- never on offer accept, so a fall-through BEFORE lease needs no reversal.
--
-- Either party may report — the tenant, or the active non-tenant party resolved as
-- coalesce(listings.local_broker_id, listings.owner_id) (same resolution as
-- respond_offer after P0-B, so managing brokers are not locked out).
--
-- Mirrored (enum half) in packages/database/prisma migration
-- 20260808130000_offer_fell_through. Idempotent — safe to re-run.
-- APPLY to the shared Supabase project.

-- The new enum values must be committed before the RPC that uses them runs:
-- Postgres forbids USING a value in the same transaction that adds it. The
-- function bodies below only reference the values at call time (runtime), so
-- CREATE-ing them in the transaction is fine; adding the values must precede it.
alter type public."OfferStatus"    add value if not exists 'fell_through';
alter type public."OfferEventType" add value if not exists 'fell_through';

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- report_fall_through — collapse an accepted offer and reopen the listing clean.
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
  v_role          public."OfferActorRole";
  v_recipient     uuid;
  v_actor_name    text;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;

  -- Lock the offer + its listing for the transaction (mirrors respond_offer) so a
  -- concurrent respond/report can't race the accepted->fell_through transition.
  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.assigned_advisor_id,
         l.owner_id, l.local_broker_id, l.is_single_unit, l.is_high_value, l.title
    into v_listing_id, v_tenant_id, v_status, v_advisor_id,
         v_owner, v_broker, v_single, v_high_value, v_listing_title
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id
   for update;
  if v_listing_id is null then raise exception 'offer_not_found'; end if;

  -- The active non-tenant party is the managing broker if broker-managed, else the
  -- owner (same resolution as respond_offer). Either party may report a fall-through.
  v_responder := coalesce(v_broker, v_owner);
  if v_uid = v_tenant_id then v_role := 'tenant';
  elsif v_uid = v_responder then v_role := 'owner';
  else raise exception 'forbidden';
  end if;

  -- Fall-through is only reachable from `accepted` — never from a live negotiation
  -- (that's decline/withdraw) or an already-terminal offer.
  if v_status <> 'accepted' then raise exception 'not_accepted'; end if;

  -- Terminal transition on THIS row only; guarded so a lost race is a clean error.
  update public.offers
     set status = 'fell_through', last_actor_role = v_role, updated_at = now()
   where id = p_offer_id and status = 'accepted';
  if not found then raise exception 'offer_closed'; end if;

  insert into public.offer_events (offer_id, actor_id, actor_role, type)
    values (p_offer_id, v_uid, v_role, 'fell_through');

  -- Reopen the listing clean. A single-unit listing was flipped to `reserved` on
  -- accept — flip it back to `active`. Previously auto_declined tenants are NOT
  -- revived or notified; a fresh offer pool forms. Multi-unit listings were never
  -- reserved, so there is nothing to reopen.
  if v_single then
    update public.listings
       set status = 'active', updated_at = now()
     where id = v_listing_id and status = 'reserved';
  end if;

  -- Notify with "not a terms rejection" context. High-value (managed) listings
  -- route the follow-up through the call center (the assigned advisor); the
  -- counterparty is told the advisor will follow up rather than being pointed at
  -- the other party directly. Below-threshold listings notify the counterparty.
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

  -- Managed marketplace: hand the re-coordination to the assigned advisor.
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
