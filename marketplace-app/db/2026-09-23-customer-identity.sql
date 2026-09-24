-- Gezalink: Customer identity + qualification carry-forward, schema half.
--
-- Phase 2 of doc/crm_domain_architecture_third_order_review_sep23.md §17.
-- Mirrors Prisma migration 20260923150000_customer_identity. APPLY THIS to the
-- shared Supabase project (both mobile apps read these tables via the resolver
-- RPCs; see the continuity file that follows).
--
-- WHAT THIS IS FOR, precisely: cross-LISTING continuity. Same-listing dedup is
-- already solved in three independent places, all untouched here —
-- convertContactAttemptToLead's dedupIdentity, getContactAttemptDetail's
-- live_offer check, and _attach_or_create_offer_lead's dedup query. What none of
-- them can do is recognise the customer who contacted Listing A last week and
-- Listing B today, or link a guest's pre-signup rows to the Profile they create
-- afterwards (§19 Scenarios 3 and 9).
--
-- WHAT IT IS NOT: a verified "this is definitely one human" constraint. It is a
-- best-effort MATCHING SIGNAL — phone numbers are shared (families, a broker's
-- handset, a mistyped digit). Nothing here rejects or hard-merges anything:
-- resolveCustomerIdentity() refuses to merge when the supplied signals point at
-- two existing identities and files a `customer_identity_merge_review` audit row
-- for a human instead.
--
-- ADDITIVE, NO BACKFILL. Historical leads/attempts stay NULL, and every reader
-- treats NULL as "not linked", never "new customer". Linking history is an
-- opt-in, dry-run-by-default script, never this file: a blind group-by-phone
-- would silently merge a household's shared line into one "customer".
--
-- SCHEMA ONLY — nothing reads or writes these tables until the portal ships its
-- resolver, and the resolve_offer_advisor() widening is a separate later file.
-- Safe to apply on its own. Idempotent — safe to re-run.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Enum values, as standalone leading statements.
--
-- Postgres forbids USING an enum value in the same transaction that adds it.
-- CustomerContactChannel is a brand-new type, so creating and using it together
-- is fine; the AuditAction ADD VALUE is unused in this file but kept out front
-- so the portal can write that action immediately after applying.
-- ─────────────────────────────────────────────────────────────────────────────
do $$ begin
  create type public."CustomerContactChannel" as enum ('phone', 'whatsapp', 'telegram');
exception when duplicate_object then null; end $$;

alter type public."AuditAction" add value if not exists 'customer_identity_merge_review';

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. customer_identities — a pure hub. It holds NO phone column: a customer
-- reaches the managed call center by phone, WhatsApp or Telegram, so the keys
-- are a SET (customer_contact_points below), not a field.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.customer_identities (
  id         uuid primary key default gen_random_uuid(),
  -- The guest→authenticated bridge. Nullable because a guest has no Profile
  -- yet; unique because a Profile is one person. Setting this ONE field links
  -- every row that already points at the identity — no per-row backfill.
  profile_id uuid,
  created_at timestamptz(6) not null default now(),
  updated_at timestamptz(6) not null default now()
);

create unique index if not exists uq_customer_identity_profile
  on public.customer_identities (profile_id);

do $$ begin
  alter table public.customer_identities
    add constraint fk_customer_identity_profile
    foreign key (profile_id) references public.profiles(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. customer_contact_points — one reachable contact detail per row.
--
-- KEY SPACES. `phone` and `whatsapp` share one: a WhatsApp number IS a phone
-- number, so the same digits must resolve to the same customer regardless of
-- which channel captured them, while `channel` preserves how they were actually
-- reached. `telegram` holds handles only, its own space; a Telegram account
-- given as a phone number is normalized to +251… and stored under a phone-shaped
-- channel instead (normalizeTelegramIdentifier in @Gezalink/core-sdk).
--
-- The invariant "an identity has a profile_id OR at least one contact point" is
-- deliberately NOT a check constraint — it spans two tables, which check cannot
-- express without a subquery. resolveCustomerIdentity() is the sole writer and
-- enforces it there; an identity with neither is unreachable by every lookup, so
-- it is inert rather than corrupting.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.customer_contact_points (
  id                   uuid primary key default gen_random_uuid(),
  customer_identity_id uuid not null,
  channel              public."CustomerContactChannel" not null,
  -- NORMALIZED key only (+251XXXXXXXXX, or a lowercased telegram handle).
  -- Storing raw operator input forks one customer into several identities and
  -- silently disables the whole mechanism. All normalization is TypeScript-side
  -- (@Gezalink/core-sdk) — there is no SQL normalizer to drift from it.
  value                text not null,
  created_at           timestamptz(6) not null default now()
);

-- One contact detail resolves to at most one identity. A second identity
-- claiming the same (channel, value) is exactly the ambiguity that must reach a
-- human, so the database refuses it rather than letting the resolver guess.
create unique index if not exists uq_contact_point_channel_value
  on public.customer_contact_points (channel, value);
-- Cross-channel lookup: match a phone-shaped value without knowing the channel.
create index if not exists customer_contact_points_value_idx
  on public.customer_contact_points (value);
create index if not exists customer_contact_points_customer_identity_id_idx
  on public.customer_contact_points (customer_identity_id);

do $$ begin
  alter table public.customer_contact_points
    add constraint fk_contact_point_identity
    foreign key (customer_identity_id) references public.customer_identities(id) on delete cascade on update cascade;
exception when duplicate_object then null; end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Link columns. All nullable, no defaults, no backfill.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.leads            add column if not exists customer_identity_id uuid;
alter table public.contact_attempts add column if not exists customer_identity_id uuid;

-- Qualification carry-forward provenance. The predicate
-- `qualification_source_lead_id is not null and qualified_at is null` means
-- exactly "these values were carried over and are NOT yet confirmed" — that is
-- what the call-center UI renders, and why the carry-forward write deliberately
-- leaves qualified_at/qualified_by_id null (status stays `new`, so funnel
-- reporting is unaffected). budget_confirmed is never carried either: it is an
-- assertion against one specific listing's price, which differs per listing.
alter table public.leads add column if not exists qualification_source_lead_id uuid;

do $$ begin
  alter table public.leads
    add constraint fk_lead_customer_identity
    foreign key (customer_identity_id) references public.customer_identities(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leads
    add constraint fk_lead_qualification_source
    foreign key (qualification_source_lead_id) references public.leads(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.contact_attempts
    add constraint fk_contact_attempt_customer_identity
    foreign key (customer_identity_id) references public.customer_identities(id) on delete set null on update cascade;
exception when duplicate_object then null; end $$;

-- Cross-listing reads: "this customer's other live cases" (continuity, the
-- carry-forward source lookup, returning-customer counts). Status is in the key
-- because every one of those readers filters on it.
create index if not exists leads_customer_identity_id_status_idx
  on public.leads (customer_identity_id, status);
create index if not exists contact_attempts_customer_identity_id_idx
  on public.contact_attempts (customer_identity_id);

-- Deny-by-default, like every other portal-written table: RLS on with no policy
-- = anon/authenticated via PostgREST get zero rows. The portal writes through
-- the Prisma pooler role (bypasses RLS) and resolve_offer_advisor() is SECURITY
-- DEFINER, so neither is affected. Mobile never writes identities — all
-- normalization lives in TypeScript.
alter table public.customer_identities      enable row level security;
alter table public.customer_contact_points  enable row level security;

commit;
