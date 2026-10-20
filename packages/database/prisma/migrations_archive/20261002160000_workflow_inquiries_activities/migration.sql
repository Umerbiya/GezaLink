-- Workflow rewrite, Phase 1.4: Inquiry, activity, follow-up
-- (docs/new/implementation_plan/stage-1.md §Phase 1.4).
--
--   inquiries   — a lightweight record of what caused contact (a dial tap, a
--                 web/app form, a find-me brief, a walk-in). Replaces
--                 contact_attempts, property_requests and lead_submission_log.
--   activities  — ONE append-only staff log per customer (calls, messages, notes,
--                 owner outreach, backfilled legacy events). Replaces
--                 offer_advisor_actions and call-center-interactions.ts's
--                 four-table union.
--   follow_ups  — ONE follow-up task table. Replaces callbacks.
--
-- Expand only: nothing reads or writes these tables yet. Phase 1.8 backfills them
-- from the legacy tables (dropped Stage 5.3). The ghost-ladder call-attempt count
-- stays derived from on_behalf_actions (ghost_call_attempt) and is unchanged.
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02,
-- server 17.6):
--   - none of the three table names exists in `public`;
--   - every constraint/index name below is unused;
--   - listings, customers, profiles, saved_searches, offers, showing_requests exist
--     with uuid `id` primary keys; property_requirements has
--     uq_requirement_id_customer (20261002150000_workflow_requirements);
--   - "InquiryChannel", "InquiryOutcome", "ActivityType", "ActivityDirection",
--     "CallDisposition", "FollowUpReason", "FollowUpStatus" come from
--     20261002130000_workflow_enums.
--   - `ON DELETE SET NULL (requirement_id)` (column-list form) needs PostgreSQL 15+;
--     production is 17.6, the replica 17.11.
--
-- Composite requirement FKs. Every child carries (requirement_id, customer_id) and
-- references property_requirements(id, customer_id), so a row can never point at
-- another customer's requirement. On inquiries/activities the delete action nulls
-- ONLY requirement_id: the customer link survives the requirement. With the
-- default MATCH SIMPLE an FK is not checked when any column is NULL, so:
--   - activities/follow_ups: customer_id is NOT NULL, the FK is always enforced
--     once requirement_id is set;
--   - inquiries: customer_id is nullable (guest dial tap), so
--     ck_inquiry_requirement_has_customer (not in stage-1.md, added here) closes
--     the hole where (requirement_id = X, customer_id = NULL) would skip the FK
--     and reference any requirement, or none.
--
-- Deviation from stage-1.md, deliberate: follow_ups.inquiry_id is ON DELETE
-- CASCADE, not SET NULL. ck_follow_up_one_context requires exactly one of
-- requirement_id / inquiry_id, so nulling inquiry_id on an inquiry-context
-- follow-up always violates the CHECK — SET NULL would make every inquiry with a
-- follow-up undeletable, with a CHECK error instead of an FK one. CASCADE matches
-- the requirement context (fk_follow_up_requirement is CASCADE too): a follow-up
-- never outlives the thing it follows up.
--
-- Constraint names are explicit and mirrored in schema.prisma's `map:` arguments.
-- CHECK constraints, the partial index and the FK column list are not expressible
-- in Prisma; Prisma neither models nor drops them. FKs to existing tables are
-- ON UPDATE CASCADE like the rest of the live schema; the delete action is exactly
-- stage-1.md's (except the one above).

-- ---------------------------------------------------------------------------
-- inquiries — what caused contact
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."inquiries" (
    "id"                UUID NOT NULL DEFAULT gen_random_uuid(),
    "channel"           "public"."InquiryChannel" NOT NULL,
    "listing_id"        UUID,
    -- Null until identified (a guest dial tap has only a device and maybe a number).
    "customer_id"       UUID,
    "requirement_id"    UUID,
    -- The signed-in submitter, if any. Set later for a guest by
    -- _link_customer_profile (1.7).
    "profile_id"        UUID,
    "device_id"         TEXT,
    -- Normalized (+251XXXXXXXXX | lower(email) | lower(telegram)), for rate limiting
    -- and identification. Never raw input.
    "contact_value"     TEXT,
    "contact_name"      TEXT,
    "saved_search_id"   UUID,
    -- The customer's own words (web form; legacy leads.message).
    "message"           TEXT,
    -- Consent record (legacy leads.tc_accepted_at; web forms that show T&C).
    "terms_accepted_at" TIMESTAMPTZ(6),
    "ip"                TEXT,
    -- Dial taps only (system_configuration.contact_attempt_ttl_hours).
    "expires_at"        TIMESTAMPTZ(6),
    "handled_at"        TIMESTAMPTZ(6),
    -- Null = the system (auto-linked or expired).
    "handled_by_id"     UUID,
    "outcome"           "public"."InquiryOutcome",
    "outcome_note"      TEXT,
    "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "inquiries_pkey" PRIMARY KEY ("id"),
    -- handled_at and outcome are set together: an inquiry is open or resolved.
    CONSTRAINT "ck_inquiry_handled"          CHECK (("handled_at" IS NULL) = ("outcome" IS NULL)),
    CONSTRAINT "ck_inquiry_linked"           CHECK ("outcome" IS DISTINCT FROM 'linked' OR "requirement_id" IS NOT NULL),
    CONSTRAINT "ck_inquiry_listing_channels" CHECK ("channel" NOT IN ('contact_property','send_offer') OR "listing_id" IS NOT NULL),
    CONSTRAINT "ck_inquiry_unreachable_note" CHECK ("outcome" IS DISTINCT FROM 'unreachable' OR "outcome_note" IS NOT NULL),
    -- See header: without it, MATCH SIMPLE skips fk_inquiry_requirement whenever
    -- customer_id is NULL.
    CONSTRAINT "ck_inquiry_requirement_has_customer" CHECK ("requirement_id" IS NULL OR "customer_id" IS NOT NULL)
);

-- Intake inbox: open inquiries, oldest first.
CREATE INDEX "ix_inquiries_open"     ON "public"."inquiries" ("created_at") WHERE "handled_at" IS NULL;
CREATE INDEX "ix_inquiries_customer" ON "public"."inquiries" ("customer_id", "created_at");
CREATE INDEX "ix_inquiries_listing"  ON "public"."inquiries" ("listing_id", "created_at");
-- Velocity guards (replace lead_submission_log).
CREATE INDEX "ix_inquiries_device"   ON "public"."inquiries" ("device_id", "created_at");
CREATE INDEX "ix_inquiries_contact"  ON "public"."inquiries" ("contact_value", "created_at");
CREATE INDEX "ix_inquiries_ip"       ON "public"."inquiries" ("ip", "created_at");

ALTER TABLE "public"."inquiries"
    ADD CONSTRAINT "fk_inquiry_listing" FOREIGN KEY ("listing_id")
    REFERENCES "public"."listings" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."inquiries"
    ADD CONSTRAINT "fk_inquiry_customer" FOREIGN KEY ("customer_id")
    REFERENCES "public"."customers" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Nulls only requirement_id when the requirement goes; the customer link stays.
ALTER TABLE "public"."inquiries"
    ADD CONSTRAINT "fk_inquiry_requirement" FOREIGN KEY ("requirement_id", "customer_id")
    REFERENCES "public"."property_requirements" ("id", "customer_id")
    ON DELETE SET NULL ("requirement_id") ON UPDATE CASCADE;

ALTER TABLE "public"."inquiries"
    ADD CONSTRAINT "fk_inquiry_profile" FOREIGN KEY ("profile_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."inquiries"
    ADD CONSTRAINT "fk_inquiry_saved_search" FOREIGN KEY ("saved_search_id")
    REFERENCES "public"."saved_searches" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."inquiries"
    ADD CONSTRAINT "fk_inquiry_handled_by" FOREIGN KEY ("handled_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- activities — the one append-only staff log
-- ---------------------------------------------------------------------------
-- Append-only: no function will ever UPDATE or DELETE a row (the only updates are
-- the FK SET NULL actions below). `body` is staff-only and never shown to the
-- customer or the property side.

CREATE TABLE "public"."activities" (
    "id"             UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id"    UUID NOT NULL,
    "requirement_id" UUID,
    "inquiry_id"     UUID,
    "listing_id"     UUID,
    "offer_id"       UUID,
    "showing_id"     UUID,
    "type"           "public"."ActivityType" NOT NULL,
    "direction"      "public"."ActivityDirection",
    "disposition"    "public"."CallDisposition",
    "body"           TEXT,
    "actor_id"       UUID,
    "created_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_activity_call_disposition" CHECK ("type" <> 'call' OR "disposition" IS NOT NULL),
    CONSTRAINT "ck_activity_outreach_offer"   CHECK ("type" <> 'owner_outreach' OR ("offer_id" IS NOT NULL OR "listing_id" IS NOT NULL)),
    -- legacy_event is backfill-only history (diagnosis §8); it must say what happened.
    CONSTRAINT "ck_activity_legacy_body"      CHECK ("type" <> 'legacy_event' OR "body" IS NOT NULL)
);

CREATE INDEX "ix_activities_customer"    ON "public"."activities" ("customer_id", "created_at" DESC);
CREATE INDEX "ix_activities_requirement" ON "public"."activities" ("requirement_id", "created_at" DESC);
CREATE INDEX "ix_activities_offer"       ON "public"."activities" ("offer_id", "created_at");
CREATE INDEX "ix_activities_actor"       ON "public"."activities" ("actor_id", "created_at" DESC);

ALTER TABLE "public"."activities"
    ADD CONSTRAINT "fk_activity_customer" FOREIGN KEY ("customer_id")
    REFERENCES "public"."customers" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Nulls only requirement_id (customer_id is NOT NULL and stays).
ALTER TABLE "public"."activities"
    ADD CONSTRAINT "fk_activity_requirement" FOREIGN KEY ("requirement_id", "customer_id")
    REFERENCES "public"."property_requirements" ("id", "customer_id")
    ON DELETE SET NULL ("requirement_id") ON UPDATE CASCADE;

ALTER TABLE "public"."activities"
    ADD CONSTRAINT "fk_activity_inquiry" FOREIGN KEY ("inquiry_id")
    REFERENCES "public"."inquiries" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."activities"
    ADD CONSTRAINT "fk_activity_listing" FOREIGN KEY ("listing_id")
    REFERENCES "public"."listings" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."activities"
    ADD CONSTRAINT "fk_activity_offer" FOREIGN KEY ("offer_id")
    REFERENCES "public"."offers" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."activities"
    ADD CONSTRAINT "fk_activity_showing" FOREIGN KEY ("showing_id")
    REFERENCES "public"."showing_requests" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."activities"
    ADD CONSTRAINT "fk_activity_actor" FOREIGN KEY ("actor_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- follow_ups — the one follow-up task table
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."follow_ups" (
    "id"             UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id"    UUID NOT NULL,
    -- Exactly one context: a requirement, or (before one exists) an inquiry.
    "requirement_id" UUID,
    "inquiry_id"     UUID,
    "reason"         "public"."FollowUpReason" NOT NULL,
    "due_at"         TIMESTAMPTZ(6) NOT NULL,
    "notes"          TEXT,
    "status"         "public"."FollowUpStatus" NOT NULL DEFAULT 'scheduled',
    -- When the task left `scheduled` (completed, missed or cancelled).
    "completed_at"   TIMESTAMPTZ(6),
    "assigned_to_id" UUID,
    "created_by_id"  UUID,
    "created_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "follow_ups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_follow_up_one_context" CHECK (num_nonnulls("requirement_id", "inquiry_id") = 1),
    CONSTRAINT "ck_follow_up_other_note"  CHECK ("reason" <> 'other' OR "notes" IS NOT NULL),
    CONSTRAINT "ck_follow_up_terminal"    CHECK (("status" = 'scheduled') = ("completed_at" IS NULL))
);

-- "My follow-ups": one assignee's open tasks by due time.
CREATE INDEX "ix_follow_ups_assignee" ON "public"."follow_ups" ("assigned_to_id", "status", "due_at");
-- Missed sweep and overdue dashboards.
CREATE INDEX "ix_follow_ups_due"      ON "public"."follow_ups" ("status", "due_at");

ALTER TABLE "public"."follow_ups"
    ADD CONSTRAINT "fk_follow_up_customer" FOREIGN KEY ("customer_id")
    REFERENCES "public"."customers" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."follow_ups"
    ADD CONSTRAINT "fk_follow_up_requirement" FOREIGN KEY ("requirement_id", "customer_id")
    REFERENCES "public"."property_requirements" ("id", "customer_id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- CASCADE, not stage-1.md's SET NULL: see header (ck_follow_up_one_context).
ALTER TABLE "public"."follow_ups"
    ADD CONSTRAINT "fk_follow_up_inquiry" FOREIGN KEY ("inquiry_id")
    REFERENCES "public"."inquiries" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."follow_ups"
    ADD CONSTRAINT "fk_follow_up_assigned_to" FOREIGN KEY ("assigned_to_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."follow_ups"
    ADD CONSTRAINT "fk_follow_up_created_by" FOREIGN KEY ("created_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- RBAC: deny-all. RLS on with NO policy, explicit revokes, service_role only.
-- Same block as 20261002140000_workflow_customers. Reads come through Stage 2
-- domain functions (SECURITY DEFINER), never PostgREST or a client role.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH t IN ARRAY ARRAY['inquiries', 'activities', 'follow_ups']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    IF has_owner THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO gezalink_owner', t);
    END IF;

    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
    END IF;
  END LOOP;
END
$$;

COMMENT ON TABLE public.inquiries IS
  'Workflow rewrite (Phase 1.4): what caused contact. Replaces contact_attempts, '
  'property_requests and lead_submission_log (dropped Stage 5.3). Deny-all RLS.';
COMMENT ON TABLE public.activities IS
  'Workflow rewrite (Phase 1.4): the one append-only staff activity log per customer. '
  'Replaces offer_advisor_actions and the call-center interaction union. body is '
  'staff-only. Deny-all RLS.';
COMMENT ON TABLE public.follow_ups IS
  'Workflow rewrite (Phase 1.4): the one follow-up task table; exactly one context '
  '(requirement or inquiry). Replaces callbacks (dropped Stage 5.3). Deny-all RLS.';
