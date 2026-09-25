-- Phase 4 of docs/callcenter/sep_25_implementationplan.md — Callbacks.
--
-- "Schedule a callback" is one of the two most common outcomes of an intake call
-- (§3.2) and, before this, there was no entity, no enum, no queue and no field
-- for it anywhere in the tree. A Callback is a standing promise to ring one
-- customer back, grown out of EXACTLY ONE existing interaction — never a bare
-- reminder untethered from any case (see the model's own comment in
-- schema.prisma for why lead_id/listing_id/contact_attempt_id/
-- property_request_id are all nullable but exactly one is set, enforced at the
-- action layer to mirror CallCenterOnBehalfAction's offer_id/listing_id pair).
--
-- ASSIGNED, NOT POOLED. Unlike ContactAttempt/PropertyRequest, which any
-- in-scope agent may pick up, a callback is a promise ONE agent made — so
-- assigned_to_id (defaulting to whoever scheduled it) is what "Due now" /
-- "My Tasks" scopes by, not the customer's city. Both staff FKs are
-- ON DELETE SET NULL, mirroring CallCenterOnBehalfAction.agent_id: a departing
-- agent never erases the record, just its "assigned to me" visibility.
--
-- Two brand-new enum types, used immediately in the CREATE TABLE below — fine,
-- Postgres only forbids USING a value added to an EXISTING type in the same
-- transaction that adds it, not using a type that transaction itself created.
CREATE TYPE "public"."CallbackReason" AS ENUM (
    'customer_requested',
    'missed_call',
    'needs_time_to_decide',
    'awaiting_document',
    'internal_follow_up',
    'other'
);

CREATE TYPE "public"."CallbackStatus" AS ENUM ('scheduled', 'completed', 'missed', 'cancelled');

CREATE TABLE "public"."callbacks" (
    "id"                   UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_identity_id" UUID NOT NULL,
    "lead_id"              UUID,
    "listing_id"           UUID,
    "contact_attempt_id"   UUID,
    "property_request_id"  UUID,
    "reason"               "public"."CallbackReason" NOT NULL,
    "due_at"               TIMESTAMPTZ(6) NOT NULL,
    "notes"                TEXT,
    "status"               "public"."CallbackStatus" NOT NULL DEFAULT 'scheduled',
    "completed_at"         TIMESTAMPTZ(6),
    "assigned_to_id"       UUID,
    "created_by_id"        UUID,
    "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at"           TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "callbacks_pkey" PRIMARY KEY ("id")
);

-- The Due-now/Overdue/Today/Upcoming queue, scoped to one agent's open work.
CREATE INDEX "callbacks_assigned_to_id_status_due_at_idx" ON "public"."callbacks" ("assigned_to_id", "status", "due_at");
-- The hub's callbacksDue / callbacksOverdue counts — platform-wide for super_admin.
CREATE INDEX "callbacks_status_due_at_idx" ON "public"."callbacks" ("status", "due_at");
CREATE INDEX "callbacks_customer_identity_id_idx" ON "public"."callbacks" ("customer_identity_id");

ALTER TABLE "public"."callbacks"
    ADD CONSTRAINT "fk_callback_customer_identity" FOREIGN KEY ("customer_identity_id")
    REFERENCES "public"."customer_identities" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."callbacks"
    ADD CONSTRAINT "fk_callback_lead" FOREIGN KEY ("lead_id")
    REFERENCES "public"."leads" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."callbacks"
    ADD CONSTRAINT "fk_callback_listing" FOREIGN KEY ("listing_id")
    REFERENCES "public"."listings" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."callbacks"
    ADD CONSTRAINT "fk_callback_contact_attempt" FOREIGN KEY ("contact_attempt_id")
    REFERENCES "public"."contact_attempts" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."callbacks"
    ADD CONSTRAINT "fk_callback_property_request" FOREIGN KEY ("property_request_id")
    REFERENCES "public"."property_requests" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."callbacks"
    ADD CONSTRAINT "fk_callback_assigned_to" FOREIGN KEY ("assigned_to_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."callbacks"
    ADD CONSTRAINT "fk_callback_created_by" FOREIGN KEY ("created_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Four additive audit actions, each used only by code OUTSIDE this migration:
--   * callback_scheduled  — scheduleCallback() (packages/api/src/callbacks.ts)
--   * callback_completed  — completeCallback()
--   * callback_missed     — markCallbackUnreachable() (the "Mark unreachable"
--     queue action — terminal, distinct from ContactAttemptStatus.unreachable,
--     which describes a Path-A intake window, not an agent-scheduled call)
--   * callback_rescheduled — rescheduleCallback()
-- callbacks itself carries status/notes/due_at, so these audit rows are not the
-- only record of the fact (unlike contact_attempt_marked_unreachable, which had
-- no column to hold its note) — they exist for the same cross-entity queryable
-- log every other meaningful status transition in this tree gets (mirrors
-- property_request_matched/property_request_closed).
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'callback_scheduled';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'callback_completed';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'callback_missed';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'callback_rescheduled';
