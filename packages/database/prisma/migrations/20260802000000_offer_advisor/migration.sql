-- Managed-marketplace advisor on offers.
--
-- Each offer on a high-value ("managed") listing is auto-assigned a
-- `call_center_agent` at submit time — the buyer's single named point of
-- contact who chases the owner and coordinates the viewing. Below-threshold
-- listings stay owner-direct and leave this null. The assignment RPC logic
-- lives in the mobile db/*.sql file (SECURITY DEFINER); this migration only
-- adds the column, FK, and lookup index.

ALTER TABLE "public"."offers"
  ADD COLUMN "assigned_advisor_id" UUID;

ALTER TABLE "public"."offers"
  ADD CONSTRAINT "fk_offer_advisor"
  FOREIGN KEY ("assigned_advisor_id") REFERENCES "public"."profiles"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "offers_assigned_advisor_id_status_idx"
  ON "public"."offers" ("assigned_advisor_id", "status");
