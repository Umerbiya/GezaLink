-- Gezalink: call-center callbacks.
--
-- Phase 4 of docs/callcenter/sep_25_implementationplan.md. Mirrors Prisma
-- migration 20260925150000_callbacks. Mobile never reads or writes this table —
-- callbacks are a portal/call-center-only concept — but this tree is the record
-- of the live type's shape (the same parity call every prior 2026-09-2x file in
-- this index has made), so a value present in Prisma but absent here would read
-- as drift the next time someone diffs the two. Idempotent — safe to re-run.
--
-- "Schedule a callback" is one of the two most common outcomes of an intake call
-- and, before this, there was no entity, no enum, no queue and no field for it
-- anywhere in the tree. A callback is a standing promise to ring one customer
-- back, grown out of EXACTLY ONE existing interaction (lead / listing / contact
-- attempt / find-me brief — enforced by the portal action layer, not a CHECK
-- constraint here, the same posture callcenter_on_behalf_actions' offer_id/
-- listing_id pair takes).
--
-- ASSIGNED, NOT POOLED. Unlike contact_attempts/property_requests, which any
-- in-scope agent may pick up, a callback is a promise ONE agent made —
-- assigned_to_id (defaulting to whoever scheduled it) is what the portal's
-- Due-now / My Tasks queues scope by. Both staff FKs are ON DELETE SET NULL,
-- mirroring callcenter_on_behalf_actions.agent_id: a departing agent never
-- erases the record, just its "assigned to me" visibility.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Enum types, as standalone leading statements — brand new, so using them
-- immediately below in the same transaction is fine (Postgres only forbids
-- using a value added to an EXISTING type in the transaction that adds it).
-- ─────────────────────────────────────────────────────────────────────────────
do $$ begin
  create type public."CallbackReason" as enum (
    'customer_requested',
    'missed_call',
    'needs_time_to_decide',
    'awaiting_document',
    'internal_follow_up',
    'other'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public."CallbackStatus" as enum ('scheduled', 'completed', 'missed', 'cancelled');
exception when duplicate_object then null; end $$;

-- Four additive audit actions. Unused by any mobile RPC — kept for the same
-- parity reason as the table itself.
alter type public."AuditAction" add value if not exists 'callback_scheduled';
alter type public."AuditAction" add value if not exists 'callback_completed';
alter type public."AuditAction" add value if not exists 'callback_missed';
alter type public."AuditAction" add value if not exists 'callback_rescheduled';

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. callbacks
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.callbacks (
  id                   uuid primary key default gen_random_uuid(),
  customer_identity_id uuid not null,

  -- Exactly one of the four below is set — see the file header.
  lead_id              uuid,
  listing_id           uuid,
  contact_attempt_id   uuid,
  property_request_id  uuid,

  reason public."CallbackReason" not null,
  due_at timestamptz(6) not null,
  notes  text,

  status       public."CallbackStatus" not null default 'scheduled',
  completed_at timestamptz(6),

  assigned_to_id uuid,
  created_by_id  uuid,

  created_at timestamptz(6) not null default now(),
  updated_at timestamptz(6) not null default now()
);

do $$ begin
  alter table public.callbacks
    add constraint fk_callback_customer_identity
    foreign key (customer_identity_id) references public.customer_identities(id) on delete cascade on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.callbacks
    add constraint fk_callback_lead
    foreign key (lead_id) references public.leads(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.callbacks
    add constraint fk_callback_listing
    foreign key (listing_id) references public.listings(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.callbacks
    add constraint fk_callback_contact_attempt
    foreign key (contact_attempt_id) references public.contact_attempts(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.callbacks
    add constraint fk_callback_property_request
    foreign key (property_request_id) references public.property_requests(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.callbacks
    add constraint fk_callback_assigned_to
    foreign key (assigned_to_id) references public.profiles(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.callbacks
    add constraint fk_callback_created_by
    foreign key (created_by_id) references public.profiles(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

-- The Due-now/Overdue/Today/Upcoming queue, scoped to one agent's open work.
create index if not exists callbacks_assigned_to_id_status_due_at_idx
  on public.callbacks (assigned_to_id, status, due_at);
-- The hub's callbacksDue / callbacksOverdue counts — platform-wide for super_admin.
create index if not exists callbacks_status_due_at_idx
  on public.callbacks (status, due_at);
create index if not exists callbacks_customer_identity_id_idx
  on public.callbacks (customer_identity_id);

-- Deny-by-default, like every other portal-written table: RLS on with no policy
-- = anon/authenticated via PostgREST get zero rows. The portal writes through
-- the Prisma pooler role (bypasses RLS). Mobile never reads or writes callbacks.
alter table public.callbacks enable row level security;

commit;
