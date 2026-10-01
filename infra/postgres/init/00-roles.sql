-- ---------------------------------------------------------------------------
-- Supabase-compatible database roles.
--
-- These must exist BEFORE the live schema dump is restored and before
-- extracted/grants-*.sql is applied: 75 table grants and 255 function grants
-- name `anon`, `authenticated` or `service_role` as grantee, and a GRANT to a
-- role that does not exist is an error, not a warning.
--
-- NOLOGIN NOINHERIT matches the live database. They are targets of GRANT and
-- of `SET ROLE`, never login identities of their own — the Phase 3 API will
-- connect as the application role and `SET LOCAL ROLE authenticated` for the
-- duration of a request transaction.
--
-- service_role gets BYPASSRLS because the live service_role has it. That is
-- load-bearing: 55 public tables have RLS enabled, and the portal's admin
-- client reads all of them. Drop BYPASSRLS and the portal goes blind.
--
-- Phase 1 adds the `auth` compatibility shim alongside this file. It is not
-- here because the live schema dump already carries the real `auth.uid()`,
-- `auth.jwt()`, `auth.role()` and `auth.email()` definitions — see
-- infra/postgres/extracted/live-schema.sql. Phase 1 lifts those verbatim
-- rather than paraphrasing them; the paraphrase in the migration plan drops
-- the legacy `request.jwt.claim.sub` GUC that the real definitions read first.
--
-- Runs once, on an empty data directory, via docker-entrypoint-initdb.d.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END
$$;

-- The application login role (POSTGRES_USER) must be able to SET ROLE to each
-- of the three. current_user is used rather than a hardcoded name so this file
-- works unchanged when the production compose file uses a different username.
DO $$
BEGIN
  EXECUTE format('GRANT anon, authenticated, service_role TO %I', current_user);
END
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
