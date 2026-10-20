-- Workflow rewrite, Phase 1.3: Requirement, shortlist, advisor history
-- (docs/new/implementation_plan/stage-1.md §Phase 1.3, workflow_diagnosis.md D5).
--
-- `property_requirements` is the central customer-work object: what one customer
-- is looking for, and the ONE advisor who currently owns that work
-- (`current_advisor_id`, the only current-owner field in the target model).
-- Around it:
--   requirement_areas          — preferred sub-cities beyond primary_sub_city_id
--   requirement_advisor_events — append-only ownership history (never "current")
--   requirement_listings       — the shortlist: listings recommended to, rejected
--                                by, or unavailable for this requirement
--
-- Expand only: nothing reads or writes these tables yet. Status moves go through
-- _transition_requirement (1.7) under the guard trigger (1.6); ownership through
-- _assign_requirement_advisor (1.7). Phase 1.8 populates them from `leads`
-- (dropped Stage 5.3).
--
-- Checked against infra/postgres/extracted/live-schema.sql (extracted 2026-10-02):
--   - none of the four table names exists in `public`;
--   - every constraint/index name below is unused;
--   - "ListingPurpose", "PropertyType" exist; cities, sub_cities, listings,
--     profiles exist with uuid `id` primary keys;
--   - "RequirementStatus", "RequirementCloseReason", "AdvisorChangeReason",
--     "RequirementListingStatus", "RequirementListingSource" come from
--     20261002130000_workflow_enums; `customers` from 20261002140000_workflow_customers.
--   - criteria column types match property_requests (numeric(15,2) budgets, int
--     counts/areas, date move-in), so the backfill copies them verbatim.
--
-- Not in this migration, by design:
--   - fulfilled_deal_id's FK to listing_transactions: added in Phase 1.5
--     (fk_req_fulfilled_deal), together with the other deal constraints.
--   - "one live requirement per intent": not a unique index (a customer may hold
--     two rent requirements — an office and an apartment). Guarded by the D5
--     attach rule in _find_or_create_requirement under
--     pg_advisory_xact_lock(hashtext('req:'||customer_id)) (1.7), and corrected
--     by merge_requirements.
--
-- Constraint names are explicit and mirrored in schema.prisma's `map:` arguments.
-- CHECK constraints are not expressible in Prisma; Prisma neither models nor
-- drops them. FKs to existing tables are ON UPDATE CASCADE like the rest of the
-- live schema; the delete action is exactly stage-1.md's.

-- ---------------------------------------------------------------------------
-- property_requirements
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."property_requirements" (
    "id"                  UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id"         UUID NOT NULL,
    "status"              "public"."RequirementStatus" NOT NULL DEFAULT 'new',

    -- Criteria (typed; moved verbatim from property_requests + lead qualification).
    -- purpose is nullable while `new`/`qualifying`; required once live
    -- (ck_req_purpose_when_live).
    "purpose"             "public"."ListingPurpose",
    "property_types"      "public"."PropertyType"[] NOT NULL DEFAULT '{}',
    -- Scoping for the intake queues. NOT NULL: a requirement nobody can scope to a
    -- city is invisible to every intake agent.
    "city_id"             UUID NOT NULL,
    -- Advisor routing (resolve_requirement_advisor tier 1).
    "primary_sub_city_id" UUID,
    "budget_min"          NUMERIC(15,2),
    "budget_max"          NUMERIC(15,2),
    "bedrooms_min"        INTEGER,
    "bathrooms_min"       INTEGER,
    "area_min"            INTEGER,
    "area_max"            INTEGER,
    "move_in_from"        DATE,
    "move_in_to"          DATE,
    "occupant_count"      INTEGER,
    "notes"               TEXT,

    -- Ownership: THE ONLY current-owner field in the system. Written only by
    -- _assign_requirement_advisor (compare-and-set on the expected current value);
    -- history lives in requirement_advisor_events. RESTRICT: an advisor who still
    -- owns work cannot be deleted out from under it — reassign first.
    "current_advisor_id"  UUID,

    "qualified_at"        TIMESTAMPTZ(6),
    "qualified_by_id"     UUID,
    -- Drives expiry. Maintained by trg_requirement_touch (1.6) as
    -- greatest(last_activity_at, NEW.created_at), never by callers.
    "last_activity_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "closed_at"           TIMESTAMPTZ(6),
    "closed_by_id"        UUID,
    "close_reason"        "public"."RequirementCloseReason",
    "close_note"          TEXT,
    "merged_into_id"      UUID,
    -- The deal that fulfilled this requirement. One deal fulfils at most one
    -- requirement (UNIQUE). FK to listing_transactions added in Phase 1.5.
    "fulfilled_deal_id"   UUID,
    "created_by_id"       UUID,
    "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "property_requirements_pkey" PRIMARY KEY ("id"),
    -- Target of the composite FKs (inquiries, activities, follow_ups in 1.4;
    -- offers, showing_requests in 1.5): a child row's requirement must belong to
    -- the same customer as the child row itself.
    CONSTRAINT "uq_requirement_id_customer" UNIQUE ("id", "customer_id"),
    CONSTRAINT "ck_req_owner_when_live"    CHECK ("status" NOT IN ('active','paused') OR "current_advisor_id" IS NOT NULL),
    CONSTRAINT "ck_req_purpose_when_live"  CHECK ("status" NOT IN ('active','paused') OR "purpose" IS NOT NULL),
    CONSTRAINT "ck_req_fulfilled_has_deal" CHECK ("status" <> 'fulfilled' OR "fulfilled_deal_id" IS NOT NULL),
    -- closed_at is set exactly when the requirement is terminal.
    CONSTRAINT "ck_req_closed_fields"      CHECK (("status" IN ('fulfilled','cancelled','expired')) = ("closed_at" IS NOT NULL)),
    CONSTRAINT "ck_req_cancel_reason"      CHECK ("status" <> 'cancelled' OR "close_reason" IS NOT NULL),
    CONSTRAINT "ck_req_other_needs_note"   CHECK ("close_reason" IS DISTINCT FROM 'other' OR "close_note" IS NOT NULL),
    CONSTRAINT "ck_req_merged"             CHECK ("merged_into_id" IS NULL OR ("status" = 'cancelled' AND "close_reason" = 'merged')),
    CONSTRAINT "ck_req_budget"             CHECK ("budget_min" IS NULL OR "budget_max" IS NULL OR "budget_min" <= "budget_max")
);

CREATE UNIQUE INDEX "uq_req_fulfilled_deal" ON "public"."property_requirements" ("fulfilled_deal_id");

CREATE INDEX "ix_req_customer_status" ON "public"."property_requirements" ("customer_id", "status");
CREATE INDEX "ix_req_advisor_status"  ON "public"."property_requirements" ("current_advisor_id", "status");
-- Intake queue: open requirements of one city, oldest first.
CREATE INDEX "ix_req_city_status"     ON "public"."property_requirements" ("city_id", "status", "created_at");
-- Expiry sweep: live requirements by staleness.
CREATE INDEX "ix_req_expiry"          ON "public"."property_requirements" ("status", "last_activity_at");

-- RESTRICT: a customer with requirements is never silently deleted; merge instead.
ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_customer" FOREIGN KEY ("customer_id")
    REFERENCES "public"."customers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_city" FOREIGN KEY ("city_id")
    REFERENCES "public"."cities" ("id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_primary_sub_city" FOREIGN KEY ("primary_sub_city_id")
    REFERENCES "public"."sub_cities" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_current_advisor" FOREIGN KEY ("current_advisor_id")
    REFERENCES "public"."profiles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_qualified_by" FOREIGN KEY ("qualified_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_closed_by" FOREIGN KEY ("closed_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- NO ACTION on delete: a requirement others were merged into cannot be deleted
-- out from under them (same as fk_customer_merged_into).
ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_merged_into" FOREIGN KEY ("merged_into_id")
    REFERENCES "public"."property_requirements" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "public"."property_requirements"
    ADD CONSTRAINT "fk_req_created_by" FOREIGN KEY ("created_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- requirement_areas — additional preferred sub-cities beyond primary_sub_city_id
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."requirement_areas" (
    "requirement_id" UUID NOT NULL,
    "sub_city_id"    UUID NOT NULL,

    CONSTRAINT "requirement_areas_pkey" PRIMARY KEY ("requirement_id", "sub_city_id")
);

ALTER TABLE "public"."requirement_areas"
    ADD CONSTRAINT "fk_req_area_requirement" FOREIGN KEY ("requirement_id")
    REFERENCES "public"."property_requirements" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."requirement_areas"
    ADD CONSTRAINT "fk_req_area_sub_city" FOREIGN KEY ("sub_city_id")
    REFERENCES "public"."sub_cities" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- requirement_advisor_events — append-only ownership history; never "current"
-- ---------------------------------------------------------------------------

CREATE TABLE "public"."requirement_advisor_events" (
    "id"              UUID NOT NULL DEFAULT gen_random_uuid(),
    "requirement_id"  UUID NOT NULL,
    -- Null from_advisor_id = first assignment.
    "from_advisor_id" UUID,
    "to_advisor_id"   UUID,
    "reason"          "public"."AdvisorChangeReason" NOT NULL,
    "note"            TEXT,
    -- Null actor = the system resolver (resolve_requirement_advisor).
    "actor_id"        UUID,
    "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "requirement_advisor_events_pkey" PRIMARY KEY ("id"),
    -- A human taking work off another human says why.
    CONSTRAINT "ck_manual_reassign_note" CHECK ("reason" <> 'manual_reassignment' OR "note" IS NOT NULL)
);

CREATE INDEX "ix_req_adv_events" ON "public"."requirement_advisor_events" ("requirement_id", "created_at");

ALTER TABLE "public"."requirement_advisor_events"
    ADD CONSTRAINT "fk_req_adv_event_requirement" FOREIGN KEY ("requirement_id")
    REFERENCES "public"."property_requirements" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."requirement_advisor_events"
    ADD CONSTRAINT "fk_req_adv_event_from" FOREIGN KEY ("from_advisor_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."requirement_advisor_events"
    ADD CONSTRAINT "fk_req_adv_event_to" FOREIGN KEY ("to_advisor_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."requirement_advisor_events"
    ADD CONSTRAINT "fk_req_adv_event_actor" FOREIGN KEY ("actor_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- requirement_listings — the shortlist / "property interactions"
-- ---------------------------------------------------------------------------
-- Holds facts that exist nowhere else: an advisor recommended a property, the
-- customer rejected it, it turned out unavailable for this requirement. Showings
-- and offers do NOT mirror their state here; they only upsert the row's existence
-- (source `showing`/`offer`) so the shortlist is complete. Listing availability
-- itself stays a listing fact (listings.last_verified_at + lister_verification_tasks).

CREATE TABLE "public"."requirement_listings" (
    "id"             UUID NOT NULL DEFAULT gen_random_uuid(),
    "requirement_id" UUID NOT NULL,
    "listing_id"     UUID NOT NULL,
    "status"         "public"."RequirementListingStatus" NOT NULL DEFAULT 'suggested',
    -- How the listing first got onto the shortlist.
    "source"         "public"."RequirementListingSource" NOT NULL,
    -- Staff-only; never shown to the customer or the property side.
    "note"           TEXT,
    "added_by_id"    UUID,
    "created_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "requirement_listings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_requirement_listing" UNIQUE ("requirement_id", "listing_id")
);

CREATE INDEX "ix_req_listings_listing" ON "public"."requirement_listings" ("listing_id");

ALTER TABLE "public"."requirement_listings"
    ADD CONSTRAINT "fk_req_listing_requirement" FOREIGN KEY ("requirement_id")
    REFERENCES "public"."property_requirements" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."requirement_listings"
    ADD CONSTRAINT "fk_req_listing_listing" FOREIGN KEY ("listing_id")
    REFERENCES "public"."listings" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."requirement_listings"
    ADD CONSTRAINT "fk_req_listing_added_by" FOREIGN KEY ("added_by_id")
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
  FOREACH t IN ARRAY ARRAY['property_requirements', 'requirement_areas',
                           'requirement_advisor_events', 'requirement_listings']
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

COMMENT ON TABLE public.property_requirements IS
  'Workflow rewrite central customer-work object (Phase 1.3). current_advisor_id is the '
  'only current-owner field. Replaces leads (dropped Stage 5.3). Deny-all RLS; status '
  'moves only via _transition_requirement, ownership only via _assign_requirement_advisor.';
COMMENT ON TABLE public.requirement_areas IS
  'Additional preferred sub-cities of a requirement, beyond primary_sub_city_id.';
COMMENT ON TABLE public.requirement_advisor_events IS
  'Append-only advisor ownership history of a requirement. Never read as "current"; '
  'that is property_requirements.current_advisor_id.';
COMMENT ON TABLE public.requirement_listings IS
  'The shortlist: listings suggested to, wanted by, rejected by or unavailable for a '
  'requirement. Showings/offers upsert existence only, never mirror their state.';
