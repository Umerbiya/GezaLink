-- Phase 4 — call-center on-behalf actions (§11). The schema half of the audited
-- on-behalf path: whenever a call-center agent accepts/declines/counters an offer
-- FOR a party (§4 ghost resolution outcomes 2 & 3), or extends a §6 reservation
-- TTL, it must be a structurally separate, fully-audited write — not an
-- actor-type flag on the self-serve function.
--
-- This migration adds:
--   • OfferActorType — self | call_center — stamped on every offer_events row.
--   • CallCenterOnBehalfAction — the "call record": who acted, for whom, the
--     action, the call outcome, and the mandatory verbal-consent note.
--   • offer_events.actor_type / on_behalf_agent_id / call_record_id — so no
--     on-behalf write is silent (each thread row is self-describing).
--
-- The RPC/action logic lives in packages/api (public/offers.ts, reservations.ts)
-- and marketplace-app/db/2026-08-16-call-center-on-behalf.sql; this is schema-only.
-- All three enums are brand-new types created before the columns that reference
-- them, so this is safe as a single migration (unlike ADD VALUE on an existing
-- enum, which cannot be used in the same transaction).

CREATE TYPE "public"."OfferActorType" AS ENUM ('self', 'call_center');
CREATE TYPE "public"."CallCenterActionType" AS ENUM ('offer_accept', 'offer_decline', 'offer_counter', 'reservation_extend');
CREATE TYPE "public"."CallCenterActionOutcome" AS ENUM ('reached_declined', 'reached_continuing', 'reached_extension', 'unreachable_documented');
CREATE TYPE "public"."CallCenterOnBehalfParty" AS ENUM ('tenant', 'owner', 'reserving_tenant');

CREATE TABLE "public"."call_center_on_behalf_actions" (
  "id"                  UUID NOT NULL DEFAULT gen_random_uuid(),
  "agent_id"            UUID,
  "offer_id"            UUID,
  "listing_id"          UUID,
  "action_type"         "public"."CallCenterActionType" NOT NULL,
  "on_behalf_of"        "public"."CallCenterOnBehalfParty" NOT NULL,
  "counter_amount"      DECIMAL(15, 2),
  "call_outcome"        "public"."CallCenterActionOutcome" NOT NULL,
  "verbal_consent_note" TEXT NOT NULL,
  "call_reference"      TEXT,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "call_center_on_behalf_actions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "call_center_on_behalf_actions_offer_id_created_at_idx" ON "public"."call_center_on_behalf_actions" ("offer_id", "created_at");
CREATE INDEX "call_center_on_behalf_actions_listing_id_created_at_idx" ON "public"."call_center_on_behalf_actions" ("listing_id", "created_at");
CREATE INDEX "call_center_on_behalf_actions_agent_id_created_at_idx" ON "public"."call_center_on_behalf_actions" ("agent_id", "created_at");

ALTER TABLE "public"."call_center_on_behalf_actions"
  ADD CONSTRAINT "fk_on_behalf_action_agent" FOREIGN KEY ("agent_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."call_center_on_behalf_actions"
  ADD CONSTRAINT "fk_on_behalf_action_offer" FOREIGN KEY ("offer_id") REFERENCES "public"."offers" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."call_center_on_behalf_actions"
  ADD CONSTRAINT "fk_on_behalf_action_listing" FOREIGN KEY ("listing_id") REFERENCES "public"."listings" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Portal/RPC-written only (deny-all to the authenticated mobile role; the Prisma
-- pooler and SECURITY DEFINER definer bypass RLS). Mirrors offer_advisor_actions.
ALTER TABLE "public"."call_center_on_behalf_actions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."offer_events"
  ADD COLUMN "actor_type" "public"."OfferActorType" NOT NULL DEFAULT 'self',
  ADD COLUMN "on_behalf_agent_id" UUID,
  ADD COLUMN "call_record_id" UUID;

ALTER TABLE "public"."offer_events"
  ADD CONSTRAINT "fk_offer_event_on_behalf_agent" FOREIGN KEY ("on_behalf_agent_id") REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."offer_events"
  ADD CONSTRAINT "fk_offer_event_call_record" FOREIGN KEY ("call_record_id") REFERENCES "public"."call_center_on_behalf_actions" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
