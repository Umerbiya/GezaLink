-- Advisor role, step 1 of 4 (docs/advisor-role-implementation-plan.md §9).
--
-- Splits "Advisor" (offer-negotiation owner on managed/high-value listings) out
-- of `call_center_agent` into its own first-class UserRole with its own per-role
-- profile table. Advisors are scoped to exactly ONE SubCity — unlike
-- call_center_agent, which stays N-city-scoped via call_center_assignments and is
-- untouched by this migration.
--
-- SCHEMA ONLY — no behavior change ships here:
--   * resolve_offer_advisor() still draws from call_center_agent (rewritten in
--     step 4, Supabase-side; see marketplace-app/db/).
--   * getAdvisorOfferQueue() still gates on call_center_agent (step 4).
--   * Nothing creates advisor_profiles rows yet (step 2: createUser).
-- Nothing reads or writes the new table until those land, so this is safe to
-- deploy on its own.
--
-- Offer.assigned_advisor_id is deliberately NOT re-pointed at this table: it FKs
-- to `profiles` and must keep resolving for in-flight offers already assigned to
-- call_center_agent profiles (plan §8). Only the candidate pool changes, later.

-- Postgres forbids USING an enum value in the same transaction that adds it.
-- Nothing below uses 'advisor' (advisor_profiles keys on profiles.id and carries
-- AssignmentStatus, not UserRole), so the two can share this migration.
ALTER TYPE "public"."UserRole" ADD VALUE IF NOT EXISTS 'advisor';

CREATE TABLE "public"."advisor_profiles" (
    "id" UUID NOT NULL,
    "assigned_sub_city_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "assignment_status" "public"."AssignmentStatus" NOT NULL DEFAULT 'active',
    "blocked_by_id" UUID,
    "blocked_at" TIMESTAMPTZ(6),
    "block_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "advisor_profiles_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "advisor_profiles_assigned_sub_city_id_idx" ON "public"."advisor_profiles" ("assigned_sub_city_id");

ALTER TABLE "public"."advisor_profiles"
    ADD CONSTRAINT "fk_advisor_profile_id" FOREIGN KEY ("id")
    REFERENCES "public"."profiles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RESTRICT (not CASCADE): deactivate a sub-city rather than deleting one that
-- still has advisors attached — same posture as SubCity's other FKs.
ALTER TABLE "public"."advisor_profiles"
    ADD CONSTRAINT "advisor_profiles_assigned_sub_city_id_fkey" FOREIGN KEY ("assigned_sub_city_id")
    REFERENCES "public"."sub_cities" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- blocked_by_id mirrors subcity_admin_profiles: FK enforced in SQL only (Prisma
-- models it as a bare uuid to avoid a second Profile relation on this table).
ALTER TABLE "public"."advisor_profiles"
    ADD CONSTRAINT "fk_advisor_profile_blocked_by" FOREIGN KEY ("blocked_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Deny-by-default, like every other per-role profile table (§0.1b of
-- 20260703120000): RLS on with no policy means anon/authenticated via PostgREST
-- get zero rows. The portal's Prisma pooler role and SECURITY DEFINER RPCs
-- (resolve_offer_advisor, from step 4) are unaffected.
ALTER TABLE "public"."advisor_profiles" ENABLE ROW LEVEL SECURITY;
