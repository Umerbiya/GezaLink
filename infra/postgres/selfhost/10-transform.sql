-- ---------------------------------------------------------------------------
-- Phase 1 — the transform.
--
-- Applied immediately after restoring infra/postgres/extracted/live-schema.sql
-- into the self-hosted database, under `SET ROLE gezalink_owner`.
--
-- THIS FILE IS THE REVIEW SURFACE. Everything the self-hosted database differs
-- from production by is here and only here; there is no second, generated copy
-- of the schema to keep in sync. Read this file and you have read the whole
-- delta.
--
-- The plan's §1.5 proposed the opposite construction — hand-assemble the
-- self-hosted schema by replaying extracted/functions.sql, policies.sql and
-- grants.sql as one new Prisma migration. Phase 0 ruled that out: the
-- repository cannot rebuild this database (findings §1), so the only
-- trustworthy starting point is the dump, and the only trustworthy edit is a
-- small, enumerated diff against it. Every statement below is a deletion or an
-- addition with a named reason. None of them touches the 114 function bodies,
-- the 6 policies or the 56 RLS settings — those arrive from the dump byte for
-- byte, which is the whole point.
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on

BEGIN;

-- ===========================================================================
-- 1. The GoTrue signup trigger.
-- ===========================================================================
-- on_auth_user_created fires public.handle_new_user() AFTER INSERT on
-- auth.users and creates the profile row. It goes for two reasons: Supabase
-- Auth no longer inserts into auth.users, and in Phase 2 auth.users becomes a
-- VIEW, which cannot carry a row trigger at all. Profile creation moves into
-- the signup transaction in the API (plan §2.4), which is where it belongs —
-- a failure there should fail the signup, not leave a user with no profile.
--
-- public.handle_new_user() itself is deliberately KEPT, orphaned. Dropping it
-- would take the function count to 113 and break the object-for-object parity
-- that the Phase 1 gate (verify-phase1.sh, deleted in v2 S2.5) asserted against live, in exchange for nothing. It is
-- on the Phase 12 cleanup list with the rest of the Supabase residue.

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

-- ===========================================================================
-- 2. Supabase Storage.
-- ===========================================================================
-- The `storage` schema is Supabase's storage service: 8 tables, 20 functions,
-- 7 triggers, all of them owned by a service we are removing. Phase 4 finishes
-- the move to Cloudflare R2, at which point nothing reads it.
--
-- Nothing in `public` depends on it — no grant in extracted/grants-*.sql names
-- a storage object (all 417 are `public.`), and no public function body
-- references `storage.`. provision-selfhost-db.sh counts public objects before
-- and after this file and fails if that turns out to be wrong, because CASCADE
-- is the kind of statement that is only safe until it isn't.
--
-- The 35 objects currently in the `media` bucket are inventoried in
-- extracted/storage-objects.tsv; Phase 4 copies them by key, not by table.

DROP SCHEMA IF EXISTS storage CASCADE;

-- ===========================================================================
-- 3. GoTrue's tables and types.
-- ===========================================================================
-- 27 tables and 9 enums belonging to the auth service. Better Auth owns
-- identity from Phase 2 and has its own schema; keeping GoTrue's would leave
-- two tables claiming to be the user list.
--
-- What survives this block is the only part of `auth` our own SQL actually
-- touches: auth.uid(), auth.jwt(), auth.role(), auth.email(). Those four come
-- through the dump untouched and are NOT redefined here — the plan's §1.1
-- paraphrase of auth.uid() drops the legacy `request.jwt.claim.sub` GUC that
-- the real definition reads first (findings §5), and paraphrasing a function
-- that gates every RPC to save four lines of copying is a bad trade at any
-- price. Copying is free. Not copying is how authorization changes by accident.
--
-- Enumerated from the catalog rather than listed by name so that a GoTrue
-- version bump between now and cutover cannot leave a table behind.

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'auth' AND c.relkind IN ('r', 'p')
     ORDER BY c.relname
  LOOP
    EXECUTE format('DROP TABLE IF EXISTS auth.%I CASCADE', r.relname);
  END LOOP;

  FOR r IN
    SELECT t.typname
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'auth' AND t.typtype = 'e'
     ORDER BY t.typname
  LOOP
    EXECUTE format('DROP TYPE IF EXISTS auth.%I CASCADE', r.typname);
  END LOOP;
END
$$;

-- ===========================================================================
-- 4. auth.users — the identity projection.
-- ===========================================================================
-- Three SECURITY DEFINER functions read auth.users and they are not optional:
--
--   adopt_guest_activity()  reads u.phone and u.email to claim the leads a
--                           visitor created before signing in
--   become_owner()          reads u.raw_user_meta_data->>'full_name', ->>'name',
--                           ->>'phone' and u.email to self-heal a missing
--                           profile row  (`select * from auth.users where …`)
--   get_broker_context()    reads u.email for the broker header
--
-- So `auth.users` has to keep resolving, with those exact columns, at every
-- point between here and cutover. Phase 2 makes it a VIEW over Better Auth's
-- ba_user table — 90-phase2-auth-users-view.sql, already written, is a
-- DROP TABLE + CREATE VIEW away. Until Better Auth's tables exist there is
-- nothing to put a view on, so Phase 1 lands the same column list as a table.
--
-- The column list is identical in both, on purpose: the Phase 2 swap must not
-- be able to change what these three functions see.
--
-- Note the two spellings of the phone key in raw_user_meta_data. Supabase
-- writes 'phone_number' in our signup metadata; become_owner() reads 'phone'.
-- The Phase 2 view emits both, so this table does too — a projection that
-- loses a key the reader wants is the same silent-empty failure as the rest of
-- this phase, just smaller.

CREATE TABLE auth.users (
  id                  uuid PRIMARY KEY,
  email               text,
  phone               text,
  raw_user_meta_data  jsonb       NOT NULL DEFAULT '{}'::jsonb,
  email_confirmed_at  timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE auth.users IS
  'Phase 1 identity projection. Replaced in Phase 2 by a read-only VIEW over '
  'Better Auth (see selfhost/90-phase2-auth-users-view.sql). Columns are the '
  'ones adopt_guest_activity(), become_owner() and get_broker_context() read; '
  'do not add more without adding them to the view as well.';

-- No FK from public.profiles to auth.users, matching live. The absence is
-- deliberate and predates this migration — it is what lets identity be
-- re-pointed at Better Auth without touching 59 Prisma models.

-- ===========================================================================
-- 5. job_outbox — the replacement for pg_net.
-- ===========================================================================
-- The plan (§1.4) expected to rewrite a trigger on listing_media that calls
-- net.http_post() to fire the watermark Edge Function. That trigger does not
-- exist on live. Neither does the watermark_retry_15m cron job. Both are in
-- migration 20260613000003_media_pipeline, which was never applied to
-- production — replaying the migration files would have CREATED them, pointing
-- at an Edge Function that no longer exists (findings §1d). So there is no
-- trigger body to rewrite, and this file does not invent one.
--
-- pg_net's one real consumer is the single live cron job, showing-reminder-15min,
-- which POSTs to https://geza-link-portal.vercel.app — an address the portal
-- left when it moved to Cloudflare Workers. It has been firing into the void.
-- Phase 9 reimplements it in the Node scheduler; it is not carried over here,
-- and with it go pg_net, pg_cron and supabase_vault, whose only purpose was to
-- hold that job's cron_secret.
--
-- What IS created here is the table those replacements land in. Phase 6 gives
-- index-listing-search an INSERT trigger on listings writing kind='search_index';
-- the media pipeline, if it is ever revived, writes kind='watermark'. The
-- scheduler drains it over POST /internal/jobs/drain. This is strictly better
-- than what it replaces: a durable, inspectable, retryable row instead of a
-- fire-and-forget HTTP call inside a transaction that loses the work if the
-- far end is down — which, as the cron job demonstrates, it can be for months
-- without anyone noticing.

CREATE TABLE public.job_outbox (
  id          bigserial PRIMARY KEY,
  kind        text        NOT NULL,
  payload     jsonb       NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz,
  done_at     timestamptz,
  attempts    int         NOT NULL DEFAULT 0,
  last_error  text,
  -- P3.6: parked work (erpnext.* with no integration yet, or a handler that gave up). Never
  -- claimed again until a person clears it for replay.
  deferred_at timestamptz
);

-- Partial index on the only access path the drainer has: oldest unfinished
-- work of one kind.
CREATE INDEX job_outbox_pending_idx
  ON public.job_outbox (kind, created_at)
  WHERE done_at IS NULL AND deferred_at IS NULL;

-- RLS on, no policy — the same default-deny posture as the other 50 tables
-- that have no policy. Only service_role (BYPASSRLS) touches it, which is what
-- the scheduler connects as. anon and authenticated get no grant at all.
ALTER TABLE public.job_outbox ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.job_outbox IS
  'Durable job queue replacing pg_net. Drained by the Phase 9 scheduler via '
  'POST /internal/jobs/drain. service_role only.';

COMMIT;
