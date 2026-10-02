-- ---------------------------------------------------------------------------
-- Phase 2 — identity moves to Better Auth.
--
-- Migration plan §2.2 / §2.4, and the obligation Phase 1 handed forward in
-- §1.9: "`auth.users` is a table and must become a view —
-- `selfhost/90-phase2-auth-users-view.sql` is written; apply it in the same
-- migration that creates `ba_user`."  This is that migration, and it does both.
--
-- Four sections:
--   1. The five Better Auth tables (generated from the configured instance).
--   2. Ownership, RLS and grants — the part a CLI `push` cannot do, and the
--      part Phase 1's finding says is load-bearing.
--   3. The `auth.users` swap: DROP TABLE → CREATE VIEW over `ba_user`.
--   4. Assertions, so a half-applied migration fails here rather than at
--      2 a.m. on a mobile request path.
--
-- >> READ THIS BEFORE RUNNING IT ANYWHERE <<
--
-- Section 3 contains `DROP TABLE auth.users`. On the live Supabase project — and
-- on the dev replica, which mirrors it — `auth.users` is GoTrue's real user
-- table holding real accounts, and dropping it destroys every identity in the
-- system. It is therefore guarded by a triple test for "this is a Phase 1
-- self-hosted database, not a Supabase one" (no GoTrue sibling tables, the
-- `gezalink_owner` role present, and `auth.users` still a base table). On any
-- database that fails the test the section is skipped with a NOTICE and sections
-- 1, 2 and 4 still apply — which is exactly what we want during Phases 2–8,
-- where development happens against the Supabase-shaped replica while the
-- self-hosted database is the target.
--
-- Prisma cannot express sections 2–4, so this file is hand-written rather than
-- produced by `prisma migrate dev` — which phase-1-findings §1.9 forbids running
-- against this database anyway (it would silently drop six foreign keys
-- production has and the datamodel does not). Section 1 was generated with
-- `prisma migrate diff` from the previous committed schema, and pasted verbatim.
-- ---------------------------------------------------------------------------

-- ===========================================================================
-- 1. Tables  (generated: prisma migrate diff --from-schema <prev> --to-schema)
-- ===========================================================================

-- CreateTable
CREATE TABLE "ba_user" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "phoneNumber" TEXT,
    "phoneNumberVerified" BOOLEAN,
    "lastSignInAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ba_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ba_session" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" UUID NOT NULL,
    "portalRole" TEXT,
    "assignmentStatus" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ba_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ba_account" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "providerId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMPTZ(6),
    "refreshTokenExpiresAt" TIMESTAMPTZ(6),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ba_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ba_verification" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ba_verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ba_jwks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "publicKey" TEXT NOT NULL,
    "privateKey" TEXT NOT NULL,
    "alg" TEXT,
    "crv" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6),

    CONSTRAINT "ba_jwks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ba_user_email_key" ON "ba_user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "ba_user_phoneNumber_key" ON "ba_user"("phoneNumber");

-- CreateIndex
CREATE INDEX "ba_session_userId_idx" ON "ba_session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ba_session_token_key" ON "ba_session"("token");

-- CreateIndex
CREATE INDEX "ba_account_userId_idx" ON "ba_account"("userId");

-- CreateIndex
CREATE INDEX "ba_account_userId_providerId_idx" ON "ba_account"("userId", "providerId");

-- CreateIndex
CREATE INDEX "ba_verification_identifier_idx" ON "ba_verification"("identifier");

-- AddForeignKey
ALTER TABLE "ba_session" ADD CONSTRAINT "ba_session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ba_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ba_account" ADD CONSTRAINT "ba_account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "ba_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===========================================================================
-- 2. Ownership, RLS and grants
-- ===========================================================================
-- This section is the Phase 1 finding applied to five new tables. Phase 1
-- discovered that "who owns the object" is one of the four legs authorization
-- rests on, and that getting it wrong returns **zero rows and raises nothing**
-- (phase-1-findings §1). Five new tables created by whichever role ran the
-- migration would be exactly that mistake repeated.
--
-- Concretely: section 3 turns `auth.users` into a non-`security_invoker` VIEW
-- over `ba_user`, read by three SECURITY DEFINER functions the mobile apps
-- depend on (`adopt_guest_activity`, `become_owner`, `get_broker_context`). A
-- view reads its base table as the VIEW's owner. `ba_user` has RLS enabled and
-- no policy. So unless both the view and `ba_user` are owned by a role with an
-- RLS exemption, those three functions read an empty `auth.users` — silently.
-- `gezalink_owner` (NOLOGIN NOSUPERUSER BYPASSRLS) is that role.
--
-- Everything here is conditional on the role existing, so the same migration
-- applies cleanly to the Supabase-shaped dev replica, where it does not.

DO $$
DECLARE
  t text;
  has_owner boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner');
BEGIN
  FOREACH t IN ARRAY ARRAY['ba_user', 'ba_session', 'ba_account', 'ba_verification', 'ba_jwks']
  LOOP
    -- RLS on, and NO policy, for all five. This is the same default-deny posture
    -- as the 50 other policy-less tables: nothing reaches them except a
    -- BYPASSRLS role. It matters most for `ba_account` (password hashes and
    -- OAuth refresh tokens) and `ba_jwks` (the encrypted signing key that can
    -- mint a token for any `sub`).
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    IF has_owner THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO gezalink_owner', t);
    END IF;

    -- Explicit revoke rather than "we simply never granted". PUBLIC carries no
    -- default table privileges in Postgres, but `DEFAULT PRIVILEGES` configured
    -- on the schema can grant them at creation time, and Supabase ships exactly
    -- such a configuration for anon/authenticated. Revoking is the only way to
    -- be sure the grant did not arrive by default.
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t);
    END IF;
    -- service_role is the identity the application connects as (Phase 7 issues
    -- `SET ROLE service_role` for the in-process Prisma client). It needs full
    -- DML: Better Auth writes sessions, accounts and verification rows on every
    -- sign-in. It has BYPASSRLS, so the policy-less RLS above does not block it.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
    END IF;
  END LOOP;

  IF NOT has_owner THEN
    RAISE NOTICE 'gezalink_owner does not exist; ownership not reassigned. Expected on the Supabase-shaped dev replica, NOT on the self-hosted target.';
  END IF;
END
$$;

COMMENT ON TABLE public.ba_user IS
  'Better Auth users; replaces auth.users (GoTrue). id is a uuid and MUST stay '
  'one: it is Profile.id, 59 models hang off it, and auth.users is a view that '
  'casts it. See packages/auth/src/index.ts (generateId) and docs/api/migration-to-rest-api.md §2.2.';
COMMENT ON TABLE public.ba_account IS
  'Credentials and OAuth links. providerId=''credential'' holds the password '
  '(Supabase bcrypt on import, scrypt after first sign-in). RLS on, no policy, '
  'service_role only.';
COMMENT ON TABLE public.ba_jwks IS
  'JWT signing keys. privateKey is encrypted with BETTER_AUTH_SECRET. Whoever '
  'can read AND decrypt this row can mint a token for any sub and therefore read '
  'every table as any user. RLS on, no policy, service_role only.';

-- ===========================================================================
-- 3. auth.users: table → view  (was infra/postgres/selfhost/90-phase2-auth-users-view.sql)
-- ===========================================================================
-- Guarded, for the reason in the file header: on Supabase this table holds the
-- real users. The three conditions together identify a Phase 1 self-hosted
-- database and nothing else:
--
--   a. no `auth.identities` — Phase 1's transform dropped all 27 GoTrue tables;
--      a live Supabase project always has it
--   b. `gezalink_owner` exists — created only by selfhost/00-roles.sql
--   c. `auth.users` is still a base table — so re-running is a no-op, not an error
--
-- The column list is NOT re-derived here. It is the one Phase 1 landed as a
-- table, transcribed unchanged, because the swap must not be able to alter what
-- those three SECURITY DEFINER functions see. Two details that are easy to get
-- wrong and were: `emailVerified` is a *boolean* in Better Auth while
-- `email_confirmed_at` is a timestamptz, and `become_owner()` reads
-- `raw_user_meta_data ->> 'phone'`, not `'phone_number'` (both keys are emitted).

DO $$
DECLARE
  is_selfhost boolean :=
        NOT EXISTS (SELECT 1 FROM pg_tables  WHERE schemaname = 'auth' AND tablename = 'identities')
    AND     EXISTS (SELECT 1 FROM pg_roles   WHERE rolname = 'gezalink_owner')
    AND     EXISTS (SELECT 1 FROM pg_tables  WHERE schemaname = 'auth' AND tablename = 'users');
BEGIN
  IF NOT is_selfhost THEN
    RAISE NOTICE 'auth.users left untouched: this is not a Phase 1 self-hosted database (GoTrue tables present, gezalink_owner missing, or auth.users already a view). Sections 1, 2 and 4 still applied.';
    RETURN;
  END IF;

  DROP TABLE auth.users;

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

  -- security_invoker is left OFF, matching the three mobile_* views and for the
  -- same reason: the readers are SECURITY DEFINER functions running as
  -- gezalink_owner, and ba_user has RLS enabled with no policy.
  ALTER VIEW auth.users OWNER TO gezalink_owner;
  GRANT SELECT ON auth.users TO authenticated, service_role;

  COMMENT ON VIEW auth.users IS
    'Read-only projection of Better Auth''s ba_user, shaped exactly like the '
    'Phase 1 table it replaced. Read by adopt_guest_activity(), become_owner() '
    'and get_broker_context(). Do not add a column here without adding it to '
    'every reader; do not set security_invoker.';
END
$$;

-- ===========================================================================
-- 4. Assertions
-- ===========================================================================
-- A migration that creates tables but silently skips the RLS or the ownership
-- is worse than one that fails, because the failure mode downstream is empty
-- result sets rather than errors. Check the invariants here, while there is
-- still a transaction to abort.

DO $$
DECLARE
  n int;
BEGIN
  -- All five tables exist with RLS on and no policy.
  SELECT count(*) INTO n
    FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE ns.nspname = 'public'
     AND c.relname IN ('ba_user', 'ba_session', 'ba_account', 'ba_verification', 'ba_jwks')
     AND c.relrowsecurity;
  IF n <> 5 THEN
    RAISE EXCEPTION 'expected 5 Better Auth tables with RLS enabled, found %', n;
  END IF;

  SELECT count(*) INTO n FROM pg_policies
   WHERE schemaname = 'public'
     AND tablename IN ('ba_user', 'ba_session', 'ba_account', 'ba_verification', 'ba_jwks');
  IF n <> 0 THEN
    RAISE EXCEPTION 'Better Auth tables must have no RLS policy (default-deny); found %', n;
  END IF;

  -- No privilege for anon or authenticated on any of them. A single grant here
  -- would expose password hashes or the JWT signing key to a request that only
  -- has to reach the database.
  SELECT count(*) INTO n FROM information_schema.role_table_grants
   WHERE table_schema = 'public'
     AND table_name IN ('ba_user', 'ba_session', 'ba_account', 'ba_verification', 'ba_jwks')
     AND grantee IN ('anon', 'authenticated', 'PUBLIC');
  IF n <> 0 THEN
    RAISE EXCEPTION 'anon/authenticated/PUBLIC must have no privilege on the Better Auth tables; found % grant(s)', n;
  END IF;

  -- On a self-hosted database, everything must be owned by the BYPASSRLS role
  -- and auth.users must be a view. Both are skipped on the dev replica.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    SELECT count(*) INTO n
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
      JOIN pg_roles r ON r.oid = c.relowner
     WHERE ns.nspname = 'public'
       AND c.relname IN ('ba_user', 'ba_session', 'ba_account', 'ba_verification', 'ba_jwks')
       AND r.rolname = 'gezalink_owner';
    IF n <> 5 THEN
      RAISE EXCEPTION 'expected all 5 Better Auth tables owned by gezalink_owner, found %', n;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_views WHERE schemaname = 'auth' AND viewname = 'users') THEN
      RAISE EXCEPTION 'auth.users is not a view; the Phase 2 swap did not run on a self-hosted database';
    END IF;

    -- The whole point of the view: these three must still resolve it. A broken
    -- projection is invisible until a mobile request hits one of them.
    PERFORM 1 FROM auth.users LIMIT 1;
  END IF;
END
$$;
