-- ---------------------------------------------------------------------------
-- Phase 2 — swap the auth.users projection for a view over Better Auth.
--
-- NOT APPLIED BY PHASE 1. provision-selfhost-db.sh skips it deliberately;
-- public.ba_user does not exist until Better Auth's Prisma models land, and a
-- view over a missing table is a provisioning failure, not a forward
-- reference. It lives here now because writing it next to the table it
-- replaces is the only way to guarantee the column lists match, and because
-- reviewing the swap is much easier while the reasoning is still fresh.
--
-- Apply it in Phase 2, after `prisma migrate deploy` has created ba_user, as
-- part of the same migration.
--
-- The three readers (adopt_guest_activity, become_owner, get_broker_context)
-- must not be able to tell the difference. They read:
--
--   u.id                                  → ba_user.id, cast to uuid
--   u.email                               → ba_user.email
--   u.phone                               → ba_user."phoneNumber"
--   u.raw_user_meta_data ->> 'full_name'  ┐
--   u.raw_user_meta_data ->> 'name'       │ synthesised from ba_user.name
--   u.raw_user_meta_data ->> 'phone'      ┘ and ba_user."phoneNumber"
--
-- All three keys are emitted. become_owner() coalesces 'full_name' then
-- 'name', and reads 'phone' (not 'phone_number'); the fourth key is kept
-- because that is the spelling our Supabase signup metadata used and something
-- else may yet read it.
--
-- >> The id cast is the part to check before running this. <<  Better Auth's
-- default id is a text cuid, not a uuid, and every profile_id / tenant_id /
-- owner_id in 59 Prisma models is a uuid that must keep matching the value
-- auth.uid() returns. Phase 2 must configure Better Auth to generate uuids
-- (`advanced.database.generateId`) and import the 23 existing users under
-- their existing auth.users ids. If ba_user.id is ever not a uuid string, this
-- cast throws at query time — inside a SECURITY DEFINER function, on a path
-- the mobile apps depend on.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on

BEGIN;

DROP TABLE IF EXISTS auth.users;

CREATE VIEW auth.users AS
SELECT
  u.id::uuid                                        AS id,
  u.email                                           AS email,
  u."phoneNumber"                                   AS phone,
  jsonb_strip_nulls(jsonb_build_object(
    'full_name',    u.name,
    'name',         u.name,
    'phone',        u."phoneNumber",
    'phone_number', u."phoneNumber"
  ))                                                AS raw_user_meta_data,
  CASE WHEN u."emailVerified" THEN u."updatedAt" END AS email_confirmed_at,
  u."createdAt"                                     AS created_at,
  u."updatedAt"                                     AS updated_at
FROM public.ba_user u;

-- security_invoker is left OFF, matching the mobile_* views and for the same
-- reason: the readers are SECURITY DEFINER functions running as
-- gezalink_owner, and ba_user will have RLS enabled with no policy.
ALTER VIEW auth.users OWNER TO gezalink_owner;

GRANT SELECT ON auth.users TO authenticated, service_role;

COMMIT;

-- ---------------------------------------------------------------------------
-- APPLIED IN PHASE 2 — this file is now a reference copy.
--
-- The swap shipped as section 3 of
--   packages/database/prisma/migrations/20260928120000_better_auth_identity/
-- which is where §1.9's instruction ("apply it in the same migration that creates
-- ba_user") pointed. Running THIS file directly is no longer the way to apply it,
-- and doing so would skip three things the migration adds:
--
--   1. a triple guard around `DROP TABLE auth.users`. On the live Supabase project
--      — and on the dev replica, which mirrors it — that table is GoTrue's real
--      user list, and dropping it destroys every identity in the system. The
--      migration refuses unless the database is demonstrably a Phase 1 self-hosted
--      one (no auth.identities, gezalink_owner present, auth.users still a table).
--   2. `ba_user` itself, plus the RLS/ownership/grants the view depends on.
--   3. post-conditions, so a half-applied swap fails inside the transaction rather
--      than surfacing later as an empty auth.users inside a SECURITY DEFINER
--      function.
--
-- Two things predicted above were confirmed in practice:
--   - the `u.id::uuid` cast holds, because Better Auth is configured with
--     `generateId: 'uuid'` (packages/auth/src/index.ts) — that setting is load-bearing
--     for this file, not a preference;
--   - the four raw_user_meta_data keys are all needed. become_owner() reads
--     'full_name' then 'name', and 'phone' (not 'phone_number'); the gate asserts
--     both spellings.
--
-- Verified by the Phase 2 gate, verify-phase2.sh sections C and D (deleted in v2 S2.5; `git show 3ddd570:infra/scripts/verify-phase2.sh`).
-- ---------------------------------------------------------------------------
