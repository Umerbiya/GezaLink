-- ============================================================================
-- Lead closure reasons (Phase 5).
--
-- Phase 5 of doc/crm_domain_architecture_third_order_review_sep23.md §17 /
-- second-order audit §11 / first audit stage C4. Mirrors Prisma migration
-- 20260924160000_lead_closure_reason and re-emits the ONE mobile RPC that
-- archives a lead, so the reason is recorded no matter which client closed it.
--
-- WHY THIS FILE EXISTS IN partner-app/db. The schema half is portal-owned (the
-- Prisma migration above is authoritative and is what production runs); it is
-- repeated here idempotently only so this file can be applied standalone, in the
-- order this folder's README requires, without assuming the Prisma deploy landed
-- first. The substantive change is `complete_broker_showing`: a `not_interested`
-- outcome archives the lead from the partner app, and before this it recorded no
-- reason — leaving the mobile half of the pipeline as the one place a case could
-- still die anonymously after Phase 5.
--
-- SUPERSEDES `complete_broker_showing` from 2026-07-16-showing-geofence-noshow.sql
-- (which itself supersedes 2026-07-16-partner-scheduler-subcity-admin.sql). The
-- body below is that file's complete body, carried through verbatim — scheduler
-- keying (assigned_rep_id or assigned_broker_id), the attendance rules, the
-- mandatory no-show reason, the owner-cancelled slot delete + listing re-check,
-- the audit row and the call-center re-engagement notification — plus the closure
-- stamp and its audit row. Re-emitted whole, per this folder's one rule.
--
-- Idempotent — safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Enum + columns, as standalone leading statements.
--
-- Postgres forbids USING an enum value in the same transaction that adds it.
-- LeadClosureReason is a brand-new type, so creating and referencing it together
-- would be fine; 'lead_closed' is an addition to an EXISTING type and is written
-- by the function body at call time (after this file commits), never here.
-- ---------------------------------------------------------------------------
do $$ begin
  create type public."LeadClosureReason" as enum (
    'found_elsewhere',
    'budget_too_low',
    'no_longer_looking',
    'requirements_changed',
    'could_not_contact',
    'customer_cancelled',
    'property_unavailable',
    'not_interested',
    'other'
  );
exception when duplicate_object then null; end $$;

alter type public."AuditAction" add value if not exists 'lead_closed';

begin;

-- Prisma-owned columns; added here idempotently (matches schema.prisma exactly).
-- NOT backfilled: a lead archived before Phase 5 keeps closure_reason NULL, which
-- every reader renders as "no reason on file" and never as 'other'. A guessed
-- reason would be indistinguishable from a recorded one the moment it is written.
alter table public.leads
  add column if not exists closure_reason public."LeadClosureReason",
  add column if not exists closure_note   text,
  add column if not exists closed_at      timestamptz(6),
  add column if not exists closed_by_id   uuid;

-- ON UPDATE CASCADE is not decoration — it is what Prisma emits, and omitting it
-- leaves permanent schema drift between this mirror and the migration (the exact
-- defect caught in Phase 4's mirror, and in Phase 2's before it was applied).
do $$ begin
  alter table public.leads
    add constraint fk_lead_closed_by foreign key (closed_by_id)
    references public.profiles (id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

-- The reason column exists to be aggregated ("how did we lose the cases we lost").
-- Partial-index semantics come free from the leading column — every non-archived
-- lead has a NULL reason.
create index if not exists leads_closure_reason_closed_at_idx
  on public.leads (closure_reason, closed_at);

-- ---------------------------------------------------------------------------
-- 2. complete_broker_showing — stamp the closure when the outcome archives the
--    lead. Complete body, re-emitted from 2026-07-16-showing-geofence-noshow.sql.
-- ---------------------------------------------------------------------------
create or replace function public.complete_broker_showing(p_showing_id uuid, p_outcome text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b uuid := public._require_scheduler();
  v_sr record;
  v_final text;
  v_lead_status text;
  v_note text;
begin
  if p_outcome not in ('interested','not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend') then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  select * into v_sr from public.showing_requests
   where id = p_showing_id and (assigned_rep_id = b or assigned_broker_id = b);
  if v_sr is null then raise exception 'showing_not_found' using errcode='P0002'; end if;
  if v_sr.status <> 'in_progress' then raise exception 'not_started' using errcode='P0001'; end if;

  -- Attendance rule: a no-show is only valid when the code was never verified,
  -- any other outcome requires a verified code, and a no-show needs a reason.
  if p_outcome = 'tenant_did_not_attend' and v_sr.code_verified_at is not null then
    raise exception 'invalid_input' using errcode='P0001';
  end if;
  if p_outcome <> 'tenant_did_not_attend' and v_sr.code_verified_at is null then
    raise exception 'code_required' using errcode='P0003';
  end if;
  if p_outcome = 'tenant_did_not_attend' and coalesce(btrim(p_note), '') = '' then
    raise exception 'reason_required' using errcode='P0003';
  end if;

  v_final := case when p_outcome = 'owner_cancelled' then 'cancelled' else 'completed' end;
  v_note  := nullif(btrim(coalesce(p_note, '')), '');

  update public.showing_requests
     set status = v_final::public."ShowingStatus",
         outcome = p_outcome::public."ShowingOutcome",
         tenant_note = coalesce(p_note, tenant_note),
         updated_at = now()
   where id = p_showing_id;

  -- Lead transitions. `not_interested` ARCHIVES the lead, so from Phase 5 it also
  -- records WHY: 'not_interested' is system-stamped (the showing happened and the
  -- tenant said no) and is deliberately absent from the operator close form, which
  -- carries customer-side reasons instead. The rep's own note goes into
  -- closure_note — it is usually the only record of what the tenant objected to.
  if v_sr.lead_id is not null then
    v_lead_status := case p_outcome
        when 'interested' then 'negotiating'
        when 'not_interested' then 'archived'
        else null end;

    if v_lead_status = 'archived' then
      update public.leads
         set status = 'archived'::public."LeadStatus",
             closure_reason = 'not_interested'::public."LeadClosureReason",
             closure_note = v_note,
             closed_at = now(),
             closed_by_id = b
       where id = v_sr.lead_id;

      -- In ADDITION to the showing_completed row below, not instead of it: "why
      -- did this case die" then answers from one action across every closing path.
      insert into public.audit_logs (action, entity_type, entity_id, actor_id, new_value, note)
        values ('lead_closed', 'lead', v_sr.lead_id, b,
          jsonb_build_object('closure_reason', 'not_interested', 'closure_note', v_note),
          'Lead closed — tenant not interested after the showing');
    elsif v_lead_status is not null then
      update public.leads set status = v_lead_status::public."LeadStatus" where id = v_sr.lead_id;
    end if;
  end if;

  if p_outcome = 'owner_cancelled' then
    delete from public.calendar_slots where showing_request_id = p_showing_id;
    update public.listings set last_verified_at = null where id = v_sr.listing_id;
  end if;

  insert into public.audit_logs (action, entity_type, entity_id, actor_id, old_value, new_value, note)
    values ('showing_completed', 'showing_request', p_showing_id, b,
      jsonb_build_object('status', v_sr.status),
      jsonb_build_object('status', v_final, 'outcome', p_outcome),
      p_note);

  if p_outcome in ('not_interested','needs_follow_up','owner_cancelled','tenant_did_not_attend')
     and v_sr.city_id is not null then
    insert into public.in_app_notifications (recipient_id, template_id, payload, title, body, deep_link)
    select cca.profile_id, 'showing_outcome', jsonb_build_object('showing_id', p_showing_id),
      'Showing outcome recorded',
      'A showing was marked "' || replace(p_outcome, '_', ' ') || '". Re-engagement may be needed.',
      '/dashboard/call-center'
    from public.call_center_assignments cca
    where cca.city_id = v_sr.city_id;
  end if;

  return jsonb_build_object('ok', true, 'outcome', p_outcome);
end $$;
grant execute on function public.complete_broker_showing(uuid, text, text) to authenticated;

commit;
