-- Oct-19 plan P3.6: the outbox drain gets handlers and a way to park work it cannot do yet.
--
-- Before: /internal/jobs/drain claimed rows, found no handler, and released them with
-- last_error = 'no handler registered…', every five minutes, forever (audit F3).
-- Now a row whose kind has no integration yet (erpnext.*) is stamped deferred_at once and is no
-- longer claimed; it is kept for replay (UPDATE job_outbox SET deferred_at = NULL ...). A row
-- whose handler keeps failing is parked the same way after 5 attempts, with its last error.
--
-- job_outbox is created by infra/postgres/selfhost/10-transform.sql (the self-hosted database),
-- not by Prisma, so a database built from the migrations alone (CI, or Supabase production before
-- the cutover) has no such table. This migration is therefore conditional; 10-transform.sql
-- already creates the new shape for a fresh self-hosted database.

DO $$
BEGIN
  IF to_regclass('public.job_outbox') IS NOT NULL THEN
    ALTER TABLE public.job_outbox ADD COLUMN IF NOT EXISTS deferred_at timestamptz;
    DROP INDEX IF EXISTS public.job_outbox_pending_idx;
    CREATE INDEX job_outbox_pending_idx ON public.job_outbox (kind, created_at)
      WHERE done_at IS NULL AND deferred_at IS NULL;
  END IF;
END
$$;
