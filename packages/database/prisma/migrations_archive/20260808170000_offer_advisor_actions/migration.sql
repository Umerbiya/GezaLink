-- P3: advisor action log (managed-offer audit — "advisor nudges, owner decides").
--
-- The advisor (call_center_agent) on a high-value offer represents the buyer and
-- chases the owner, but never drives respond_offer — the owner remains the sole
-- decider of terms. This adds the staff-only audit surface behind the portal
-- action affordances (log owner outreach, nudge the owner, add an internal note).
-- Written only from the portal via Prisma (recordAdvisorAction in
-- packages/api/src/offers.ts); mobile never touches this table.
--
-- Deliberately separate from offer_events (the tenant↔owner negotiation thread):
-- advisor actions must not appear in, or reorder, that thread, and — being
-- staff-only — may carry a free-text note without breaching the structured-only
-- anti-leakage rule that governs the thread.

CREATE TYPE "public"."OfferAdvisorActionType" AS ENUM ('owner_outreach_logged', 'owner_nudged', 'note');

CREATE TABLE "public"."offer_advisor_actions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "offer_id" UUID NOT NULL,
    "advisor_id" UUID,
    "type" "public"."OfferAdvisorActionType" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "offer_advisor_actions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "offer_advisor_actions_offer_id_created_at_idx" ON "public"."offer_advisor_actions" ("offer_id", "created_at");
CREATE INDEX "offer_advisor_actions_advisor_id_created_at_idx" ON "public"."offer_advisor_actions" ("advisor_id", "created_at");

ALTER TABLE "public"."offer_advisor_actions"
    ADD CONSTRAINT "fk_offer_advisor_action_offer" FOREIGN KEY ("offer_id")
    REFERENCES "public"."offers" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."offer_advisor_actions"
    ADD CONSTRAINT "fk_offer_advisor_action_advisor" FOREIGN KEY ("advisor_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Staff-only: deny-all to the authenticated mobile role. The portal writes via the
-- Prisma pooler role, which bypasses RLS.
ALTER TABLE "public"."offer_advisor_actions" ENABLE ROW LEVEL SECURITY;
