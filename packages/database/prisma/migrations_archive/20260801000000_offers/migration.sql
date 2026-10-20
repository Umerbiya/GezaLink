-- Tenant offers / negotiation ("Send Offer" feature).
--
-- A tenant submits a structured offer (amount + occupancy details, no free-text)
-- on a listing; the owner/broker and tenant then Accept / Decline / Counter until
-- the thread reaches a terminal status. `offers` is the negotiation thread head;
-- `offer_events` is the append-only round history. Tables are written exclusively
-- by SECURITY DEFINER RPCs (shipped separately in the mobile db/*.sql file); RLS is
-- enabled with no policies so only the definer / service_role can touch them.

CREATE TYPE "public"."OfferStatus" AS ENUM ('awaiting_owner', 'awaiting_tenant', 'accepted', 'declined', 'withdrawn', 'auto_declined');
CREATE TYPE "public"."OfferEventType" AS ENUM ('offer', 'counter', 'accept', 'decline', 'withdraw', 'auto_decline');
CREATE TYPE "public"."OfferActorRole" AS ENUM ('tenant', 'owner');
CREATE TYPE "public"."OccupantType" AS ENUM ('family', 'individual', 'company', 'students', 'other');

-- Accepting one offer auto-declines the rest only when the listing is a single unit.
ALTER TABLE "public"."listings"
  ADD COLUMN "is_single_unit" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "public"."offers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "listing_id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "occupant_count" INTEGER NOT NULL,
  "move_in_date" DATE NOT NULL,
  "move_in_end_date" DATE,
  "lease_duration_months" INTEGER,
  "occupant_type" "public"."OccupantType",
  "has_pets" BOOLEAN NOT NULL DEFAULT false,
  "initial_amount" DECIMAL(15,2) NOT NULL,
  "current_amount" DECIMAL(15,2) NOT NULL,
  "status" "public"."OfferStatus" NOT NULL DEFAULT 'awaiting_owner',
  "last_actor_role" "public"."OfferActorRole" NOT NULL DEFAULT 'tenant',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."offer_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "offer_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "actor_role" "public"."OfferActorRole" NOT NULL,
  "type" "public"."OfferEventType" NOT NULL,
  "amount" DECIMAL(15,2),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "offer_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "offers_listing_id_status_idx" ON "public"."offers" ("listing_id", "status");
CREATE INDEX "offers_tenant_id_status_idx" ON "public"."offers" ("tenant_id", "status");
CREATE INDEX "offer_events_offer_id_created_at_idx" ON "public"."offer_events" ("offer_id", "created_at");

ALTER TABLE "public"."offers"
  ADD CONSTRAINT "fk_offer_listing" FOREIGN KEY ("listing_id") REFERENCES "public"."listings" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."offers"
  ADD CONSTRAINT "fk_offer_tenant" FOREIGN KEY ("tenant_id") REFERENCES "public"."profiles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."offer_events"
  ADD CONSTRAINT "fk_offer_event_offer" FOREIGN KEY ("offer_id") REFERENCES "public"."offers" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."offers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."offer_events" ENABLE ROW LEVEL SECURITY;
