-- Workflow rewrite, Phase 1.1: enums and role additions
-- (docs/new/implementation_plan/stage-1.md §Phase 1.1, workflow_diagnosis.md).
--
-- Expand only: every type the target model needs is created here, ALONGSIDE the
-- legacy ones. Nothing is removed, no column uses any of these types yet, and no
-- existing code path changes behaviour.
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02):
--   - none of the CREATE TYPE names below exists in `public`;
--   - none of the ADD VALUE labels exists on its type;
--   - `consumed_on_deal` / `code_consumed`, the BEFORE anchors, both exist.
--
-- Independent of 20261002120000_drop_direct_owner_enum_value: `intake_agent` is
-- appended, so this applies identically whether `UserRole` still carries
-- `direct_owner` (production, today) or has been rebuilt without it.
--
-- ALTER TYPE ... ADD VALUE is legal inside a transaction on PG >= 12 as long as
-- the new label is not USED in that same transaction. Nothing here uses one.

-- ---------------------------------------------------------------------------
-- Additions to existing enums
-- ---------------------------------------------------------------------------

-- The intake role. `call_center_agent` (and `direct_owner`, where still present)
-- are removed in Stage 5.3, not here.
ALTER TYPE "public"."UserRole" ADD VALUE IF NOT EXISTS 'intake_agent';

-- D6: explicit trail of showing-executor assignment changes (trg_showing_executor_rules, 1.6).
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'showing_executor_changed';
-- Written by _transition_requirement (1.7).
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'requirement_status_changed';

-- D10: the paper form is bound to an agreement at the photo step, before close.
ALTER TYPE "public"."AgreementCodeStatus" ADD VALUE IF NOT EXISTS 'bound_to_agreement' BEFORE 'consumed_on_deal';
ALTER TYPE "public"."AgreementEventType"  ADD VALUE IF NOT EXISTS 'code_bound'         BEFORE 'code_consumed';

-- ---------------------------------------------------------------------------
-- Customer
-- ---------------------------------------------------------------------------

CREATE TYPE "public"."CustomerStatus" AS ENUM ('active', 'inactive', 'blocked');

-- Kind of a customer_contacts row. WhatsApp is a flag on a phone contact, not a
-- kind, so one number can never belong to two customers (D7).
CREATE TYPE "public"."ContactKind" AS ENUM ('phone', 'email', 'telegram');

-- ---------------------------------------------------------------------------
-- Requirement
-- ---------------------------------------------------------------------------

CREATE TYPE "public"."RequirementStatus" AS ENUM (
  'new', 'qualifying', 'active', 'paused', 'fulfilled', 'cancelled', 'expired'
);

CREATE TYPE "public"."RequirementCloseReason" AS ENUM (
  'found_elsewhere', 'budget_mismatch', 'no_longer_looking',
  'could_not_contact', 'customer_cancelled', 'merged', 'other'
);

CREATE TYPE "public"."AdvisorChangeReason" AS ENUM (
  'initial_assignment', 'manual_reassignment', 'advisor_unavailable', 'advisor_revoked'
);

CREATE TYPE "public"."RequirementListingStatus" AS ENUM (
  'suggested', 'interested', 'rejected', 'unavailable'
);

CREATE TYPE "public"."RequirementListingSource" AS ENUM (
  'inquiry', 'advisor_match', 'showing', 'offer'
);

-- ---------------------------------------------------------------------------
-- Inquiry, activity, follow-up
-- ---------------------------------------------------------------------------

CREATE TYPE "public"."InquiryChannel" AS ENUM (
  'contact_property', 'send_offer', 'find_me',
  'phone_call', 'whatsapp', 'telegram', 'walk_in'
);

CREATE TYPE "public"."InquiryOutcome" AS ENUM ('linked', 'unreachable', 'spam', 'expired');

-- `legacy_event` is backfill-only history (diagnosis §8); a trigger in 1.8 rejects
-- it outside the backfill flag.
CREATE TYPE "public"."ActivityType" AS ENUM (
  'call', 'message', 'note', 'owner_outreach', 'legacy_event'
);

CREATE TYPE "public"."ActivityDirection" AS ENUM ('inbound', 'outbound');

-- Exactly packages/api/src/call-disposition.ts CALL_DISPOSITIONS, same order.
-- That module now type-checks against this enum, so the two cannot drift.
CREATE TYPE "public"."CallDisposition" AS ENUM ('connected', 'no_answer', 'busy', 'voicemail');

-- Same values as the legacy "CallbackReason", which is dropped in Stage 5.3.
CREATE TYPE "public"."FollowUpReason" AS ENUM (
  'customer_requested', 'missed_call', 'needs_time_to_decide',
  'awaiting_document', 'internal_follow_up', 'other'
);

CREATE TYPE "public"."FollowUpStatus" AS ENUM ('scheduled', 'completed', 'missed', 'cancelled');

-- ---------------------------------------------------------------------------
-- Offer / showing (V2: Postgres cannot drop enum values in place, so these sit
-- beside "OfferStatus" / "ShowingStatus" / "ShowingOutcome" during expand. Stage
-- 5.3 drops the old types and renames ...V2 to the canonical name.)
-- ---------------------------------------------------------------------------

CREATE TYPE "public"."OfferStatusV2" AS ENUM (
  'draft', 'submitted', 'countered', 'accepted', 'rejected',
  'withdrawn', 'expired', 'fell_through'
);

CREATE TYPE "public"."OfferCloseReason" AS ENUM (
  'rejected_by_property', 'rejected_by_customer', 'competing_offer_won',
  'listing_unavailable', 'requirement_closed', 'customer_withdrew',
  'ghost_exit', 'ttl_elapsed'
);

CREATE TYPE "public"."ShowingStatusV2" AS ENUM (
  'requested', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'
);

CREATE TYPE "public"."ShowingOutcomeV2" AS ENUM ('interested', 'not_interested', 'needs_follow_up');

CREATE TYPE "public"."ShowingCancelReason" AS ENUM (
  'customer_cancelled', 'owner_cancelled', 'executor_unavailable',
  'listing_unavailable', 'requirement_closed', 'bypassed'
);
