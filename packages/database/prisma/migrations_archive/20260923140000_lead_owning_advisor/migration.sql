-- Advisor ownership continuity (Phase 3b — docs/advisor-role-implementation-plan.md
-- §9 step 5; doc/crm_domain_architecture_third_order_review_sep23.md §16 item 2).
--
-- Adds Lead.owning_advisor_id: "who owns this customer's case", the field that was
-- missing so long as advisor identity lived only on the Offer. Path-A leads had NO
-- persisted owner at all between qualification and scheduling; Path-B leads had one
-- only indirectly, on the winning Offer.
--
-- Deliberately NOT the same thing as assigned_subcity_admin_id, which stays exactly
-- as-is: that answers "who runs the physical showing" (a local rep), a structurally
-- different person from the remote/phone advisor (audit §8).
--
-- Additive and nullable; NO BACKFILL. Historical leads keep owning_advisor_id NULL
-- and every read treats NULL as "unowned" — populated going forward only, by
-- qualifyLead (Path A) and _attach_or_create_offer_lead (Path B, Supabase-side; see
-- marketplace-app/db/2026-09-23-lead-owning-advisor.sql).
--
-- Depends on 20260923130000_advisor_role (the `advisor` role this field points at).

ALTER TABLE "public"."leads" ADD COLUMN "owning_advisor_id" UUID;

-- SET NULL, not RESTRICT: an advisor profile disappearing must never block the
-- lead row. Targets `profiles`, not `advisor_profiles`, for the same reason
-- offers.assigned_advisor_id does — a pre-split call_center_agent can legitimately
-- own an in-flight case (plan §8, "keep access until closed").
ALTER TABLE "public"."leads"
    ADD CONSTRAINT "fk_lead_owning_advisor" FOREIGN KEY ("owning_advisor_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Mirrors offers' [assigned_advisor_id, status] index: serves both the advisor's
-- own open-case list and the continuity lookup done at qualification time.
CREATE INDEX "leads_owning_advisor_id_status_idx" ON "public"."leads" ("owning_advisor_id", "status");
