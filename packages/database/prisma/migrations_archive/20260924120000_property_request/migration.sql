-- Find-Me-Property intake (Phase 4 — doc/crm_domain_architecture_third_order_review_sep23.md
-- §10, §17 Phase 4; first audit §6 / stage C3).
--
-- Adds the third managed-marketplace entry channel. Contact (Path A,
-- contact_attempts) and Offer (Path B) both already have full intake treatment;
-- "have someone find this for me" had none — saved_searches is a passive
-- notify-me feature that never reaches the call center and never becomes a lead.
--
-- WHY A NEW TABLE, against §10's "not a new table". A find-me brief has NO
-- listing, and both rows §10 proposed reusing require one: contact_attempts
-- .listing_id and leads.listing_id are each NOT NULL, and §4 of that same review
-- independently re-confirms that Lead must STAY listing-scoped. Widening
-- contact_attempts.listing_id instead was rejected concretely: the call-center
-- queue scopes agents by city THROUGH the listing relation (a listing-less row
-- would be invisible to every scoped agent), the 2-hour TTL sweep is wrong for a
-- standing brief nobody has rung about, and ~10 requirement columns would sit
-- NULL on every ordinary attempt row. This is NOT the `property_interest` table
-- §4/§12/§15 reject: that would have mirrored facts already live on
-- offers/showing_requests; this holds a requirement stored nowhere else, and it
-- stops existing the moment an agent matches it onto a listing.
--
-- ADDITIVE ONLY. Nothing reads or writes this table until the portal action, the
-- call-center queue and the create_find_me_request RPC land, so it is inert on
-- its own. No backfill: there is no historical find-me data to recover.

-- Postgres forbids USING an enum value in the same transaction that adds it.
-- Nothing below uses 'find_me' (property_requests carries PropertyRequestStatus,
-- not LeadSource; the value is first written by the match action, later), so the
-- two can share this migration — same reasoning as 20260923130000_advisor_role.
ALTER TYPE "public"."LeadSource" ADD VALUE IF NOT EXISTS 'find_me';

-- Audit actions for the two ways a brief leaves the queue. Same enum rule: neither
-- value is USED below, only added.
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'property_request_matched';
ALTER TYPE "public"."AuditAction" ADD VALUE IF NOT EXISTS 'property_request_closed';

-- Mirrors ContactAttemptStatus minus `expired`: a brief leaves `pending` only
-- when a human acts, never by a sweep.
CREATE TYPE "public"."PropertyRequestStatus" AS ENUM ('pending', 'matched', 'closed');

CREATE TABLE "public"."property_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),

    -- Best-effort identity, same three-signal shape as contact_attempts. Unlike
    -- that table a contact detail is REQUIRED at submission — enforced at the
    -- action/RPC layer, not here, because a legacy/partial row must stay
    -- representable. A brief nobody can be rung back about is unworkable.
    "prospect_name" TEXT,
    "prospect_contact" TEXT,
    "device_id" TEXT,
    "authenticated_prospect_id" UUID,

    -- Cross-listing customer identity (Phase 2). How a brief joins the rest of the
    -- customer's history, and what lets qualification carry-forward fire when the
    -- brief is matched. NULL means "not linked", never "new customer".
    "customer_identity_id" UUID,

    -- Provenance. SET NULL, not CASCADE: deleting a saved search must not delete
    -- the standing brief the call center is working from it.
    "saved_search_id" UUID,

    -- The requirement, in TYPED COLUMNS (§10's whole point). Extracted from the
    -- client's search filters AT WRITE TIME, never parsed back out of
    -- saved_searches.filters at queue time — that blob is untyped and its shape
    -- differs between the two clients, so a read-time parse would break silently
    -- the next time either shape moves.
    "purpose" "public"."ListingPurpose",
    "property_types" "public"."PropertyType"[],

    -- sub_city_id is the customer's stated preference and a real FK because it is
    -- user input that must be valid. city_id is a DENORMALIZED copy of that
    -- sub-city's city, mirroring leads.city_id and non-FK for the same reason: it
    -- exists so the call-center queue can be city-scoped at all. Not optional
    -- plumbing — cityScopeClause() reaches the city through the listing relation,
    -- and this row has no listing.
    "sub_city_id" UUID,
    "city_id" UUID,

    "budget_min" DECIMAL(15,2),
    "budget_max" DECIMAL(15,2),
    "bedrooms_min" INTEGER,
    "bathrooms_min" INTEGER,
    "area_min" INTEGER,
    "area_max" INTEGER,

    -- Stated on the find-me form itself, NOT derivable from any search filter —
    -- which is why the form exists rather than a bare "follow up on this search"
    -- flag. These seed the matched lead's qualification columns directly.
    "move_in_from" DATE,
    "move_in_to" DATE,
    "occupant_count" INTEGER,
    "notes" TEXT,

    "status" "public"."PropertyRequestStatus" NOT NULL DEFAULT 'pending',

    -- Match stamp, the analogue of contact_attempts' conversion stamp.
    "matched_lead_id" UUID,
    "matched_at" TIMESTAMPTZ(6),
    -- FK to profiles.id (the call-center agent), enforced in SQL only — same as
    -- contact_attempts.converted_by_id, which Prisma likewise does not model.
    "matched_by_id" UUID,

    -- Closed without a match. A reason is required at the action layer so a dead
    -- brief is explained rather than silently dropping out of the queue.
    "closed_reason" TEXT,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_requests_pkey" PRIMARY KEY ("id")
);

-- NOTE there is deliberately no expires_at and no expiry cron. A contact_attempt
-- is a 2-hour window around a call already being placed; this is an open brief
-- that ends when an agent matches or closes it. Do not "fix" the omission.

CREATE INDEX "property_requests_status_created_at_idx" ON "public"."property_requests" ("status", "created_at");
CREATE INDEX "property_requests_city_id_idx" ON "public"."property_requests" ("city_id");
CREATE INDEX "property_requests_sub_city_id_idx" ON "public"."property_requests" ("sub_city_id");
CREATE INDEX "property_requests_customer_identity_id_idx" ON "public"."property_requests" ("customer_identity_id");
CREATE INDEX "property_requests_authenticated_prospect_id_idx" ON "public"."property_requests" ("authenticated_prospect_id");

ALTER TABLE "public"."property_requests"
    ADD CONSTRAINT "fk_property_request_prospect" FOREIGN KEY ("authenticated_prospect_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."property_requests"
    ADD CONSTRAINT "fk_property_request_customer_identity" FOREIGN KEY ("customer_identity_id")
    REFERENCES "public"."customer_identities" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."property_requests"
    ADD CONSTRAINT "fk_property_request_saved_search" FOREIGN KEY ("saved_search_id")
    REFERENCES "public"."saved_searches" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."property_requests"
    ADD CONSTRAINT "fk_property_request_sub_city" FOREIGN KEY ("sub_city_id")
    REFERENCES "public"."sub_cities" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."property_requests"
    ADD CONSTRAINT "fk_property_request_lead" FOREIGN KEY ("matched_lead_id")
    REFERENCES "public"."leads" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Agent attribution, SQL-only FKs (see matched_by_id above).
ALTER TABLE "public"."property_requests"
    ADD CONSTRAINT "fk_property_request_matched_by" FOREIGN KEY ("matched_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."property_requests"
    ADD CONSTRAINT "fk_property_request_closed_by" FOREIGN KEY ("closed_by_id")
    REFERENCES "public"."profiles" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Deny-by-default, like every other portal-written table: the pooler role
-- bypasses RLS. Mobile reaches this table only through create_find_me_request,
-- a SECURITY DEFINER RPC — never by a direct client insert.
ALTER TABLE "public"."property_requests" ENABLE ROW LEVEL SECURITY;
