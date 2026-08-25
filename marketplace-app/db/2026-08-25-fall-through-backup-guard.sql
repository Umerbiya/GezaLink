-- Gezalink Phase 8 (Objective 3 / audit B3) — a backup offer's fall-through must
-- not collapse the winning tenant's Tier-2 reserve.
--
-- Supersedes report_fall_through from 2026-08-16-two-tier-reserve.sql,
-- owner_list_offers from 2026-08-21-offer-owner-list-bucket-filter.sql, and
-- get_offer_thread from 2026-08-09-offer-thread-contact-broker.sql.
--
-- THE DEFECT (audit B3, BLOCKER):
--   1. Tenant A signs → _mark_agreement_signed takes the Tier-2 hard reserve
--      (listing → `reserved`, 72h deadline) and stamps backup_queued_at on every
--      other live offer, including tenant B's still-`accepted` one.
--   2. report_fall_through's ONLY offer-level guard was `status = 'accepted'`.
--      It then branched on the LISTING's status, not on which offer actually
--      holds the reserve.
--   3. So reporting fall-through on B's BACKUP offer ran the Tier-2 collapse
--      path: listing back to `active`, reserved_at / reserved_deadline_at /
--      reservation_extension_used NULLED, and the whole backup queue revived and
--      notified — voiding tenant A's live 72h reserve while A's Agreement may
--      already sit at `tenant_signed`.
--
-- THE FIX — at the state check, not the UI. Only the offer that actually HOLDS
-- the reserve may collapse it. The reserve-holder is identified with the linkage
-- the codebase already uses everywhere else: `backup_queued_at is null`
-- (close_broker_deal resolves the winning offer with exactly
-- `status = 'accepted' and backup_queued_at is null` —
-- partner-app/db/2026-08-17-close-broker-deal-tenant-confirm.sql:111,114).
--
-- A fall-through reported on a backup-queued offer now:
--   • still transitions THAT offer to `fell_through` and writes its offer_events
--     row — the audit trail is preserved, the report is not silently dropped;
--   • does NOT touch listings.status, reserved_at, reserved_deadline_at or
--     reservation_extension_used;
--   • does NOT revive or notify the rest of the backup queue;
--   • tells the counterparty the truth — the listing stays reserved by another
--     tenant, rather than the old "the listing is open again for new offers".
--
-- close_broker_deal is UNAFFECTED: it reads the same `accepted AND
-- backup_queued_at is null` predicate, and a backup offer moving to
-- `fell_through` simply drops out of its accepted-offer count.
--
-- Also here (additive, no behavior change): owner_list_offers and get_offer_thread
-- now RETURN backup_queued_at. partner-app could not see it (audit A10), which is
-- exactly why a broker reached this defect in the first place — a suspended backup
-- offer rendered as a plain green "Accepted" card. This is the minimum A10 overlap
-- needed to make the server fix legible in the UI; the rest of A10 (queue position,
-- ETA, backup counts) is deliberately NOT built in this phase.
--
-- Function bodies only — no schema change, no Prisma migration
-- (offers.backup_queued_at already exists, added by 20260815150000_two_tier_reserve).
-- Idempotent. APPLY after 2026-08-21-offer-owner-list-bucket-filter.sql.

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- report_fall_through — reserve-holder-scoped reopen (Phase 8 / B3).
-- Everything else carried forward verbatim from 2026-08-16-two-tier-reserve.sql.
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
  v_backup_queued timestamptz;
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

  select ofr.listing_id, ofr.tenant_id, ofr.status, ofr.backup_queued_at, ofr.assigned_advisor_id,
         l.owner_id, l.local_broker_id, l.is_single_unit, l.is_high_value, l.title, l.status
    into v_listing_id, v_tenant_id, v_status, v_backup_queued, v_advisor_id,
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

  -- The offer itself always closes — a backup tenant's arrangement genuinely can
  -- collapse, and that report must be recorded either way (audit trail).
  update public.offers
     set status = 'fell_through', last_actor_role = v_role, updated_at = now()
   where id = p_offer_id and status = 'accepted';
  if not found then raise exception 'offer_closed'; end if;

  insert into public.offer_events (offer_id, actor_id, actor_role, type)
    values (p_offer_id, v_uid, v_role, 'fell_through');

  -- Tier-aware reopen — B3 GUARD: only the offer that HOLDS the reserve may
  -- collapse it. A backup-queued offer (backup_queued_at is not null) is by
  -- definition NOT the reserve holder; a different tenant signed first and their
  -- 72h clock is running. Reporting a backup's fall-through must leave the
  -- listing, the reserve fields and the rest of the queue completely untouched.
  if v_single and v_backup_queued is null then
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
  -- A backup fall-through must NOT claim the listing reopened — it didn't.
  v_recipient := case when v_role = 'tenant' then v_responder else v_tenant_id end;
  select full_name into v_actor_name from public.profiles where id = v_uid;

  insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    values (
      v_recipient, 'offer_fell_through',
      jsonb_build_object('offer_id', p_offer_id, 'listing_id', v_listing_id),
      'Arrangement fell through',
      coalesce(v_actor_name, 'The other party')
        || ' reported the accepted offer fell through — this is not a rejection of your terms. '
        || case when v_backup_queued is not null
                then 'This offer was a backup — the listing stays reserved for the tenant who signed first.'
                when v_high_value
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
        case when v_backup_queued is not null
             then 'A BACKUP offer on "' || coalesce(v_listing_title, 'a listing')
                  || '" fell through — the listing''s reserve is unaffected and still held by the signing tenant.'
             else 'An accepted offer on "' || coalesce(v_listing_title, 'a listing')
                  || '" fell through — re-coordinate with the parties and re-market the listing.' end,
        '/offers/' || p_offer_id
      );
  end if;

  -- `backup_queued` (additive) lets a caller tell the two paths apart without
  -- re-reading the offer. Existing keys unchanged.
  return jsonb_build_object(
    'status', 'fell_through',
    'recipient_id', v_recipient,
    'backup_queued', (v_backup_queued is not null)
  );
end;
$$;

grant execute on function public.report_fall_through(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- owner_list_offers — ADDITIVE: return backup_queued_at (A10 partial, needed so
-- the broker can tell a suspended backup offer from a live accepted one).
-- Signature, bucket filter, keyset cursor and scoping carried forward verbatim
-- from 2026-08-21-offer-owner-list-bucket-filter.sql — signature is unchanged, so
-- this is a plain create-or-replace (no DROP / overload concern).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.owner_list_offers(
  p_limit             int         default 20,
  p_cursor_updated_at timestamptz default null,
  p_cursor_id         uuid        default null,
  p_bucket            text        default 'all'
)
returns json
language sql
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(t) order by t.updated_at desc, t.id desc), '[]'::json)
  from (
    select
      ofr.id, ofr.listing_id,
      ofr.current_amount::text as current_amount,
      ofr.status::text as status, ofr.last_actor_role::text as last_actor_role,
      ofr.occupant_count, ofr.move_in_date, ofr.move_in_end_date, ofr.updated_at,
      ofr.backup_queued_at,
      p.full_name as tenant_name,
      l.title as listing_title, l.price::text as listing_price
    from public.offers ofr
    join public.listings l on l.id = ofr.listing_id
    join public.profiles p on p.id = ofr.tenant_id
    where coalesce(l.local_broker_id, l.owner_id) = auth.uid()
      and (
        coalesce(p_bucket, 'all') = 'all'
        or (p_bucket = 'pending' and ofr.status in ('awaiting_owner', 'awaiting_tenant', 'ghost'))
        or (p_bucket = 'accepted' and ofr.status = 'accepted')
        or (p_bucket = 'declined' and ofr.status in ('declined', 'withdrawn', 'auto_declined', 'fell_through', 'expired'))
      )
      and (
        p_cursor_updated_at is null
        or (ofr.updated_at, ofr.id) < (p_cursor_updated_at, p_cursor_id)
      )
    order by ofr.updated_at desc, ofr.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t;
$$;

grant execute on function public.owner_list_offers(int, timestamptz, uuid, text) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- get_offer_thread — ADDITIVE: return backup_queued_at (same reason as above).
-- Body otherwise carried forward verbatim from
-- 2026-08-09-offer-thread-contact-broker.sql. get_offer_contact is NOT touched.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.get_offer_thread(p_offer_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_tenant    uuid;
  v_responder uuid;
  v_result    json;
begin
  if v_uid is null then raise exception 'unauthenticated'; end if;
  select ofr.tenant_id, coalesce(l.local_broker_id, l.owner_id)
    into v_tenant, v_responder
    from public.offers ofr join public.listings l on l.id = ofr.listing_id
   where ofr.id = p_offer_id;
  if v_tenant is null then raise exception 'offer_not_found'; end if;
  if v_uid not in (v_tenant, v_responder) then raise exception 'forbidden'; end if;

  select json_build_object(
    'id', ofr.id,
    'listing_id', ofr.listing_id,
    'listing_title', l.title,
    'listing_price', l.price::text,
    'is_high_value', l.is_high_value,
    'tenant_id', ofr.tenant_id,
    'tenant_name', p.full_name,
    'owner_id', coalesce(l.local_broker_id, l.owner_id),
    'advisor_name', adv.full_name,
    'occupant_count', ofr.occupant_count,
    'move_in_date', ofr.move_in_date,
    'move_in_end_date', ofr.move_in_end_date,
    'lease_duration_months', ofr.lease_duration_months,
    'occupant_type', ofr.occupant_type::text,
    'has_pets', ofr.has_pets,
    'initial_amount', ofr.initial_amount::text,
    'current_amount', ofr.current_amount::text,
    'status', ofr.status::text,
    'last_actor_role', ofr.last_actor_role::text,
    'backup_queued_at', ofr.backup_queued_at,
    'viewer_role', case when v_uid = ofr.tenant_id then 'tenant' else 'owner' end,
    'events', (
      select coalesce(json_agg(json_build_object(
        'id', e.id, 'actor_role', e.actor_role::text, 'type', e.type::text,
        'amount', e.amount::text, 'created_at', e.created_at
      ) order by e.created_at asc), '[]'::json)
      from public.offer_events e where e.offer_id = ofr.id
    )
  )
  into v_result
  from public.offers ofr
  join public.listings l on l.id = ofr.listing_id
  join public.profiles p on p.id = ofr.tenant_id
  left join public.profiles adv on adv.id = ofr.assigned_advisor_id
  where ofr.id = p_offer_id;

  return v_result;
end;
$$;

grant execute on function public.get_offer_thread(uuid) to authenticated;

commit;
