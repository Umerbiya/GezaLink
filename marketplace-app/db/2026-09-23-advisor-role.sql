-- Gezalink: Advisor as a first-class role — schema half.
--
-- Step 1 of 4 in docs/advisor-role-implementation-plan.md §9. Mirrors Prisma
-- migration `20260923130000_advisor_role` so this file can be applied standalone
-- to the shared Supabase project.
--
-- WHY A NEW ROLE (plan §1): "Advisor" is today a job a `call_center_agent` does
-- (offers.assigned_advisor_id, picked by resolve_offer_advisor()), sharing one
-- UserRole with a structurally different job — intake/qualification, which is
-- scoped to N cities via call_center_assignments. Advisors need ONE-SubCity
-- scoping and subcity_admin-level provisioning; bolting that onto
-- call_center_agent would mean two contradictory meanings of "scope" on the same
-- role. call_center_agent is unchanged by this file.
--
-- SCHEMA ONLY — nothing reads or writes advisor_profiles yet:
--   * resolve_offer_advisor() is UNTOUCHED here and still draws from
--     call_center_agent. Its subcity-first rewrite is step 4 and MUST NOT ship
--     until at least one active advisor exists per sub-city that needs one
--     (plan §8) — otherwise every new managed offer resolves to NULL, silently
--     reproducing the on-behalf bug 2026-09-23-offer-advisor-assignment.sql
--     just fixed, by a different route.
--   * offers.assigned_advisor_id keeps FK-ing to `profiles`, not to this table:
--     in-flight offers point at call_center_agent profiles with no row here and
--     must keep resolving. Only the candidate pool changes, in step 4.
--
-- Idempotent — safe to re-run. APPLY THIS to the shared Supabase project.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Enum value — DELIBERATELY OUTSIDE the transaction below.
-- Postgres forbids using an enum value in the same transaction that adds it.
-- Nothing in this file uses 'advisor', but keeping the ADD VALUE as a standalone
-- leading statement means a later file (the step-4 resolve_offer_advisor
-- rewrite, which does use it) can be applied right after with no ordering trap.
-- ─────────────────────────────────────────────────────────────────────────────
alter type public."UserRole" add value if not exists 'advisor';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. advisor_profiles — per-role profile, shaped after subcity_admin_profiles
-- minus subcity_phone_number (advisors aren't a click-to-chat routing target)
-- and the bank fields (advisors never receive commission payouts).
-- ─────────────────────────────────────────────────────────────────────────────
begin;

create table if not exists public.advisor_profiles (
  id                   uuid primary key,
  assigned_sub_city_id uuid not null,
  is_active            boolean not null default true,
  -- Same block/revoke columns as every other BLOCKABLE_ROLES profile table;
  -- role-assignment.ts's setAssignment() writes them uniformly (step 2).
  assignment_status    public."AssignmentStatus" not null default 'active',
  blocked_by_id        uuid,
  blocked_at           timestamptz(6),
  block_reason         text,
  created_at           timestamptz(6) not null default now(),
  updated_at           timestamptz(6) not null default now()
);

do $$ begin
  alter table public.advisor_profiles
    add constraint fk_advisor_profile_id
    foreign key (id) references public.profiles(id) on delete cascade;
exception when duplicate_object then null; end $$;

-- restrict, not cascade: deactivate a sub-city rather than delete one that still
-- has advisors attached (same posture as sub_cities' other inbound FKs).
do $$ begin
  alter table public.advisor_profiles
    add constraint advisor_profiles_assigned_sub_city_id_fkey
    foreign key (assigned_sub_city_id) references public.sub_cities(id) on delete restrict;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.advisor_profiles
    add constraint fk_advisor_profile_blocked_by
    foreign key (blocked_by_id) references public.profiles(id) on delete set null;
exception when duplicate_object then null; end $$;

create index if not exists advisor_profiles_assigned_sub_city_id_idx
  on public.advisor_profiles (assigned_sub_city_id);

-- Deny-by-default, like every other per-role profile table: RLS on with no
-- policy = anon/authenticated via PostgREST get zero rows. The portal writes
-- through the Prisma pooler role (bypasses RLS) and the step-4
-- resolve_offer_advisor() is SECURITY DEFINER, so neither is affected. Mobile
-- never touches this table.
alter table public.advisor_profiles enable row level security;

commit;
