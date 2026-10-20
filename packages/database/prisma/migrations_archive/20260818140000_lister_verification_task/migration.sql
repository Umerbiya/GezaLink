-- Phase 6 (Objective 4) — Lister Verification Task: its own entity + queue for
-- chasing an unresponsive lister. Distinct from a Lead (tenant interest) and from
-- CallCenterOnBehalfAction (acting FOR a party), so lister-chasing has its own SLA
-- and outcome codes and never contaminates Lead-conversion metrics.
--
-- Fed by two triggers: an offer ghosting while awaiting the owner (ghost_ladder,
-- from the offer-expiry cron) and a Path-A availability check where the lister is
-- unreachable (availability_check, from availability.ts). Queue + resolution logic
-- lives in packages/api (lister-verification.ts).
--
-- offer_id / lead_id / resolved_by_id are FK-enforced here (SQL), not as Prisma
-- relations, to keep the Offer/Lead/Profile models untouched.

CREATE TYPE "public"."ListerVerificationTrigger" AS ENUM ('ghost_ladder', 'availability_check');
CREATE TYPE "public"."ListerVerificationTaskStatus" AS ENUM ('open', 'resolved');
CREATE TYPE "public"."ListerVerificationOutcome" AS ENUM ('confirmed_available', 'confirmed_unavailable', 'unreachable');

CREATE TABLE "public"."lister_verification_tasks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "listing_id" UUID NOT NULL,
  "trigger" "public"."ListerVerificationTrigger" NOT NULL,
  "status" "public"."ListerVerificationTaskStatus" NOT NULL DEFAULT 'open',
  "offer_id" UUID,
  "lead_id" UUID,
  "sla_due_at" TIMESTAMPTZ(6) NOT NULL,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "outcome" "public"."ListerVerificationOutcome",
  "resolution_note" TEXT,
  "resolved_by_id" UUID,
  "resolved_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "lister_verification_tasks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "lister_verification_tasks_status_sla_due_at_idx"
  ON "public"."lister_verification_tasks"("status", "sla_due_at");
CREATE INDEX "lister_verification_tasks_listing_id_status_idx"
  ON "public"."lister_verification_tasks"("listing_id", "status");

ALTER TABLE "public"."lister_verification_tasks"
  ADD CONSTRAINT "fk_lister_verification_listing" FOREIGN KEY ("listing_id")
  REFERENCES "public"."listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."lister_verification_tasks"
  ADD CONSTRAINT "fk_lister_verification_offer" FOREIGN KEY ("offer_id")
  REFERENCES "public"."offers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."lister_verification_tasks"
  ADD CONSTRAINT "fk_lister_verification_lead" FOREIGN KEY ("lead_id")
  REFERENCES "public"."leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."lister_verification_tasks"
  ADD CONSTRAINT "fk_lister_verification_resolved_by" FOREIGN KEY ("resolved_by_id")
  REFERENCES "public"."profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
