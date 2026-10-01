-- ---------------------------------------------------------------------------
-- Phase 1.1 — roles for the self-hosted database.
--
-- Run as a superuser, against the target database, BEFORE restoring the schema.
-- Requires:  -v app_password=<secret>
--
-- Four roles, and the reason each exists:
--
--   anon / authenticated / service_role
--       Recreated by name so that all 75 table grants and 342 routine grants
--       extracted from live replay verbatim, and so the six RLS policies —
--       every one of which is `TO authenticated` — keep meaning what they mean
--       today. NOLOGIN NOINHERIT, matching live. service_role keeps BYPASSRLS
--       because the portal's admin client reads all 60 tables and 56 of them
--       have RLS enabled.
--
--   gezalink_owner
--       Owns every object. This role has no equivalent in the migration plan,
--       and leaving it out is the single most expensive mistake available in
--       Phase 1. On Supabase every table, view and function is owned by
--       `postgres`, a SUPERUSER — and superusers bypass row security
--       unconditionally. That is load-bearing in two places:
--
--         a. public.contact_attempts has FORCE ROW LEVEL SECURITY and zero
--            policies. FORCE removes the table owner's normal RLS exemption,
--            so an ordinary owner role is default-DENIED on its own table and
--            create_contact_attempt() — the anonymous "reveal contact" flow —
--            silently stops working.
--         b. The three mobile_* views are not security_invoker, so they read
--            listings/listing_media/sub_cities as their owner. An owner
--            without an RLS exemption turns every anonymous listing search
--            into an empty result set.
--
--       Neither raises an error. Both return zero rows. So the owner needs an
--       RLS exemption — but it does NOT need to be a superuser to get one.
--       BYPASSRLS is exactly that exemption and nothing else, and unlike
--       SUPERUSER it does not also hand every SECURITY DEFINER function the
--       ability to read pg_authid, write files or disable triggers. This role
--       cannot log in; it is only ever reached with SET ROLE by the
--       provisioning superuser.
--
--   gezalink_app
--       The one LOGIN role the application uses. NOINHERIT, deliberately: it
--       is the analogue of Supabase's `authenticator`, and it starts a
--       connection with no privileges at all. The Phase 3 request context
--       issues `SET LOCAL ROLE anon|authenticated|service_role` per
--       transaction alongside `SET LOCAL request.jwt.claims`, which is what
--       makes auth.uid() and the policies agree with each other.
--
--       >> Inherited obligation for Phases 3 and 7 <<  Because it is
--       NOINHERIT, a plain Prisma connection as gezalink_app can read nothing.
--       The portal's in-process Prisma client must issue `SET ROLE
--       service_role` (it is the Supabase service key's replacement), and the
--       API must SET LOCAL ROLE per request. A connection that forgets gets
--       permission errors, not silent empties — which is the right way round,
--       and the reason NOINHERIT is worth the friction.
--
-- Idempotent: safe to re-run against an already-provisioned database.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on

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
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_owner') THEN
    CREATE ROLE gezalink_owner NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gezalink_app') THEN
    CREATE ROLE gezalink_app LOGIN NOINHERIT;
  END IF;
END
$$;

-- Attributes are set unconditionally, not just at creation: a database
-- provisioned by an earlier revision of this file, or a role someone ALTERed
-- by hand, must converge on the intended shape rather than keep its own.
ALTER ROLE service_role   BYPASSRLS;
ALTER ROLE gezalink_owner BYPASSRLS NOSUPERUSER NOLOGIN;
ALTER ROLE gezalink_app   NOINHERIT NOSUPERUSER NOBYPASSRLS LOGIN;

-- provision-selfhost-db.sh refuses to run without app_password, so an unset
-- variable here means someone ran psql by hand; psql leaves `:'app_password'`
-- unsubstituted and ON_ERROR_STOP turns that into a hard stop rather than a
-- role with whatever password it had before.
ALTER ROLE gezalink_app PASSWORD :'app_password';

-- Phase 10 finding (phase-10-findings.md §10): packages/database/src/client.ts
-- sets `options: '-c role=service_role'` on every connection, which works
-- when gezalink_app connects directly to Postgres but is SILENTLY A NO-OP
-- through pgBouncer in transaction-pooling mode — pgBouncer does not forward
-- arbitrary `-c name=value` GUC assignments from a client's startup packet to
-- the backend connection it hands that client, `track_extra_parameters`
-- included (that setting only matches pooled connections against Postgres's
-- own small set of ParameterStatus-reported GUCs, which `role` is not one
-- of). Confirmed empirically: direct to Postgres, `-c role=service_role`
-- correctly sets `current_setting('role')`; through pgBouncer, the exact
-- same options string connects successfully but leaves the session as plain
-- `gezalink_app` — NOINHERIT, zero grants, so every query then fails
-- `42501 permission denied`, which is this file's own documented "a
-- connection that forgets gets permission errors, not silent empties"
-- failure mode, just triggered by the pooler instead of the app.
--
-- A role-level default closes this regardless of how the connection was
-- made: Postgres applies a role's own `SET` defaults when it creates the
-- backend SESSION, which happens once per pgBouncer backend connection,
-- independent of which client's options triggered opening it. Re-verified
-- through a freshly restarted pgBouncer after adding this line:
-- `current_setting('role')` reads `service_role` on the first query of a
-- brand new pooled connection, with no client-side options needed at all.
ALTER ROLE gezalink_app SET role = 'service_role';

-- Membership. The provisioning superuser must be able to SET ROLE
-- gezalink_owner to restore the schema under that ownership; gezalink_app must
-- be able to SET ROLE to the three request roles.
DO $$
BEGIN
  EXECUTE format('GRANT gezalink_owner TO %I', current_user);
END
$$;

GRANT anon, authenticated, service_role TO gezalink_app;

-- The owner creates the public and auth schemas during the restore.
DO $$
BEGIN
  EXECUTE format('GRANT CREATE, CONNECT ON DATABASE %I TO gezalink_owner', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO gezalink_app', current_database());
END
$$;

-- Deliberately NOT granted anywhere in this file: CREATE on any schema to
-- anon/authenticated/service_role. They read and write through grants and
-- SECURITY DEFINER functions; none of them should be able to add objects.
