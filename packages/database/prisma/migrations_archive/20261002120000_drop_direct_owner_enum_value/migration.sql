-- Phase 12 (docs/api/migration-to-rest-api.md §15.3): drop the retired
-- `direct_owner` value from the `UserRole` enum.
--
-- Confirmed before writing this migration:
--   - packages/api/src/users.ts normalizes `direct_owner` to
--     `{ role: 'tenant', is_owner: true }` at every write site (createUser,
--     updateUser) — the literal value is never persisted. Owning/listing has
--     been a capability on `Profile.is_owner`, not a role, since before this
--     migration.
--   - Zero live rows use it: `select count(*) from profiles where
--     role='direct_owner'` and the same for `agreement_events.actor_role`
--     (the only two columns typed `UserRole`) both returned 0 against the
--     self-hosted database.
--   - apps/portal/lib/route-rules.ts's `PORTAL_ROLES` already excludes it
--     (route-rules.test.ts pins that), and the admin UI's `PortalRole` union
--     (packages/api/src/types.ts) is a hand-maintained type independent of
--     this enum, not generated from it — removing the Postgres value has no
--     effect on that picker/display vocabulary, which is a separate,
--     unrelated UX surface and out of scope here.
--
-- Postgres has no `ALTER TYPE ... DROP VALUE`, so narrowing an enum means
-- rebuilding it: rename the old type out of the way, create the new one
-- without the retired value, repoint every column, then drop the old type.
BEGIN;

ALTER TYPE "public"."UserRole" RENAME TO "UserRole_old";

CREATE TYPE "public"."UserRole" AS ENUM (
    'super_admin',
    'city_admin',
    'city_finance',
    'subcity_admin',
    'call_center_agent',
    'advisor',
    'local_broker',
    'tenant'
);

ALTER TABLE "public"."profiles"
    ALTER COLUMN "role" DROP DEFAULT,
    ALTER COLUMN "role" TYPE "public"."UserRole" USING ("role"::text::"public"."UserRole"),
    ALTER COLUMN "role" SET DEFAULT 'tenant';

ALTER TABLE "public"."agreement_events"
    ALTER COLUMN "actor_role" TYPE "public"."UserRole" USING ("actor_role"::text::"public"."UserRole");

DROP TYPE "public"."UserRole_old";

COMMIT;
