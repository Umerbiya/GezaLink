-- RecentlyViewed: per-profile recently-viewed listing history (web marketplace §7.1).
-- Guests hold this in localStorage; on sign-in the sync orchestrator bulk-upserts
-- here. RLS mirrors public.user_favorites (own rows only); server-side syncs run
-- with the service role and bypass RLS.

CREATE TABLE "public"."recently_viewed" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "viewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "recently_viewed_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recently_viewed_profile_id_listing_id_key"
    ON "public"."recently_viewed" ("profile_id", "listing_id");

CREATE INDEX "recently_viewed_profile_id_viewed_at_idx"
    ON "public"."recently_viewed" ("profile_id", "viewed_at");

CREATE INDEX "recently_viewed_listing_id_idx"
    ON "public"."recently_viewed" ("listing_id");

ALTER TABLE "public"."recently_viewed"
    ADD CONSTRAINT "recently_viewed_profile_id_fkey"
    FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."recently_viewed"
    ADD CONSTRAINT "recently_viewed_listing_id_fkey"
    FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: a profile may only see/write its own rows.
ALTER TABLE "public"."recently_viewed" ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."recently_viewed" TO authenticated;

DROP POLICY IF EXISTS "own recently viewed" ON "public"."recently_viewed";
CREATE POLICY "own recently viewed" ON "public"."recently_viewed"
    FOR ALL TO authenticated
    USING ("profile_id" = auth.uid())
    WITH CHECK ("profile_id" = auth.uid());
