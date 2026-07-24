-- Add video support to listing_media (additive, non-destructive).
--
-- Video assets are stored on Cloudflare R2 (raw .mp4/.webm) instead of
-- Supabase Storage; provider is generic so a future migration to Cloudflare
-- Stream only requires adding a new enum value, not a new table. Existing
-- image rows are unaffected: all new columns default to values that make
-- them behave exactly as they do today.

CREATE TYPE "public"."MediaType" AS ENUM ('image', 'video');
CREATE TYPE "public"."MediaProvider" AS ENUM ('supabase', 'r2', 'stream');
CREATE TYPE "public"."MediaAssetStatus" AS ENUM ('pending', 'ready', 'failed');

ALTER TABLE "public"."listing_media"
  ADD COLUMN "media_type" "public"."MediaType" NOT NULL DEFAULT 'image',
  ADD COLUMN "provider" "public"."MediaProvider" NOT NULL DEFAULT 'supabase',
  ADD COLUMN "status" "public"."MediaAssetStatus" NOT NULL DEFAULT 'ready',
  ADD COLUMN "size_bytes" INTEGER;

-- One video per listing. Scoped to non-failed rows so a failed upload
-- attempt doesn't permanently block retries.
CREATE UNIQUE INDEX "listing_media_one_video_per_listing"
  ON "public"."listing_media" ("listing_id")
  WHERE "media_type" = 'video' AND "status" <> 'failed';
