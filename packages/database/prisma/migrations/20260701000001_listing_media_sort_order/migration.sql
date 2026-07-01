-- Add manual ordering support for listing media (drag-to-reorder in the portal)

ALTER TABLE "public"."listing_media" ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0;

-- Backfill existing rows with a stable order based on current creation order
WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY listing_id ORDER BY is_primary DESC, created_at ASC) - 1 AS rn
  FROM "public"."listing_media"
)
UPDATE "public"."listing_media" lm
SET sort_order = ordered.rn
FROM ordered
WHERE lm.id = ordered.id;

CREATE INDEX "listing_media_listing_id_sort_order_idx" ON "public"."listing_media"("listing_id", "sort_order");
