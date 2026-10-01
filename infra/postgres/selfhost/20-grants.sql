-- ---------------------------------------------------------------------------
-- Phase 1 — grants for the objects this phase adds.
--
-- The 417 grants extracted from live (75 table, 342 routine, 0 sequence) are
-- applied straight from infra/postgres/extracted/ by provision-selfhost-db.sh.
-- They are not copied here: a second copy is a second thing to keep in step
-- with the live database, and extract-live-sql.sh already regenerates the
-- originals deterministically.
--
-- What is here is only what the transform created, which by definition has no
-- live counterpart.
--
-- live-schema.sql is dumped --no-acl, so the restore carries no privileges at
-- all. Everything any role can do is in this file or in extracted/grants-*.sql.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on

-- Schema usage. USAGE alone grants nothing on the objects inside; it only
-- makes them nameable.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth   TO anon, authenticated, service_role;

-- The auth shim. All four functions are STABLE and read nothing but GUCs, so
-- anon needs them too — auth.uid() returning NULL for an anonymous request is
-- the expected path through every RPC that starts `if v_uid is null then`.
GRANT EXECUTE ON FUNCTION auth.uid()   TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.jwt()   TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.role()  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.email() TO anon, authenticated, service_role;

-- auth.users. SELECT only, and not to anon.
--
-- The three functions that read it are SECURITY DEFINER and so read it as
-- gezalink_owner regardless; this grant exists for the API's own lookups and
-- to keep the Phase 2 view — which carries the same grant — a drop-in.
GRANT SELECT ON auth.users TO authenticated, service_role;

-- job_outbox. service_role only: the scheduler writes and drains it, the
-- triggers that fill it are SECURITY DEFINER, and no end-user request has any
-- business reading the queue.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_outbox           TO service_role;
GRANT USAGE, SELECT                  ON SEQUENCE public.job_outbox_id_seq TO service_role;
