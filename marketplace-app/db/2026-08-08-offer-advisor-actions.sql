-- Gezalink mobile: advisor action log on offers (P3 — "advisor nudges, owner decides").
--
-- The advisor (call_center_agent) auto-assigned to a high-value offer represents
-- the buyer and chases the owner, but never drives respond_offer — the owner
-- remains the sole decider of terms (see docs/managed-offer-todo.md P3). Until now
-- the advisor's queue was view-only; this adds the staff-only surface behind the
-- portal action affordances:
--
--   • owner_outreach_logged — advisor recorded an attempt to reach the owner.
--   • owner_nudged          — advisor re-pinged the owner via an in-app notification.
--   • note                  — internal advisor note, no external effect.
--
-- The writes run entirely from the portal via Prisma (recordAdvisorAction in
-- packages/api/src/offers.ts) — the same trusted server-side pattern the crons use.
-- Mobile (marketplace-app / partner-app) never touches this table. So this file
-- adds only the schema-level object the portal depends on.
--
-- Deliberately SEPARATE from offer_events (the tenant↔owner negotiation thread):
--   1. Advisor actions must not appear in, or reorder, that thread — the advisor
--      is not a party to the terms exchange (offer_events.actor_role is bounded to
--      tenant/owner and its rows drive the state machine; these do neither).
--   2. Being staff-only, an advisor note may be free text without breaching the
--      structured-only anti-leakage rule that governs the tenant↔owner thread.
--
-- RLS is enabled with NO policies: deny-all to the authenticated mobile role. The
-- portal writes via the Prisma pooler role, which bypasses RLS (same posture as
-- lead_submission_log and the other portal-only tables).
--
-- Mirrored (schema half) in Prisma migration 20260808170000_offer_advisor_actions.
-- Idempotent — safe to re-run. APPLY to the shared Supabase project.

begin;

do $$ begin
  create type public."OfferAdvisorActionType" as enum ('owner_outreach_logged', 'owner_nudged', 'note');
exception when duplicate_object then null; end $$;

create table if not exists public.offer_advisor_actions (
  id         uuid primary key default gen_random_uuid(),
  offer_id   uuid not null references public.offers(id) on delete cascade,
  advisor_id uuid references public.profiles(id) on delete set null,
  type       public."OfferAdvisorActionType" not null,
  note       text,
  created_at timestamptz not null default now()
);

create index if not exists offer_advisor_actions_offer_id_created_at_idx
  on public.offer_advisor_actions (offer_id, created_at);
create index if not exists offer_advisor_actions_advisor_id_created_at_idx
  on public.offer_advisor_actions (advisor_id, created_at);

alter table public.offer_advisor_actions enable row level security;

commit;
