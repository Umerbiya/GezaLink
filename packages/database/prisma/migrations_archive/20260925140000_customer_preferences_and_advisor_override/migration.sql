-- Phase 3 of docs/callcenter/sep_25_implementationplan.md, scope items 1, 2 and 4.
--
-- 1. CustomerIdentity.preferred_channel / preferred_language (§2.5) — stable
--    facts about the PERSON, not one enquiry, captured once in the intake
--    workspace and read everywhere. `PreferredLanguage` is a brand-new type, so
--    creating it and using it in the same statement block below is fine —
--    Postgres only forbids USING a value added to an EXISTING type in the
--    transaction that adds it (the rule every ADD VALUE in this tree already
--    follows).
CREATE TYPE "public"."PreferredLanguage" AS ENUM ('en', 'am');

ALTER TABLE "public"."customer_identities"
  ADD COLUMN "preferred_channel" "public"."CustomerContactChannel",
  ADD COLUMN "preferred_language" "public"."PreferredLanguage";

-- 2. Additive audit actions, each used only OUTSIDE this migration (never in
--    the same transaction as their own ADD VALUE):
--      * customer_preferences_updated — updateCustomerPreferences()
--        (packages/api/src/contact-attempts.ts). preferred_channel/language have
--        no history of their own; this audit row is it.
--      * property_request_created_from_interaction — convertInteractionToFindMeBrief()
--        (packages/api/src/property-requests.ts). Distinct from
--        property_request_created (Phase 1's no-match brief) because the two
--        answer different questions ("found nobody" vs. "found someone, but not
--        this").
--      * lead_advisor_reassigned — reassignLeadAdvisor()
--        (packages/api/src/contact-attempts.ts). The manual override of
--        resolve_offer_advisor's automatic assignment, with a required reason.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'customer_preferences_updated';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'property_request_created_from_interaction';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'lead_advisor_reassigned';
