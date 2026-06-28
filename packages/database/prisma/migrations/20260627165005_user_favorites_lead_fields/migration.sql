-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "allow_direct_call" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "prospect_email" TEXT;

-- CreateTable
CREATE TABLE "user_favorites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_favorites_profile_id_idx" ON "user_favorites"("profile_id");

-- CreateIndex
CREATE INDEX "user_favorites_listing_id_idx" ON "user_favorites"("listing_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_favorites_profile_id_listing_id_key" ON "user_favorites"("profile_id", "listing_id");

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
