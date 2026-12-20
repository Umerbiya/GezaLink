-- R7.3 (dec-13, AUD-024): drop the orphan web-push table.
--
-- public.push_subscriptions was the v1 web-push registry (endpoint + p256dh + auth). No code
-- reads or writes it: device pushes go through public.device_push_tokens (Expo), and no web-push
-- feature exists. The owner counted the rows on production (read-only, 2026-12-20): 0. So there is
-- nothing to copy into archive_v1 (the S2.2 pattern), and no _manifest row to add.
--
-- The guard keeps that true: if a row has appeared since the count, the migration stops instead of
-- destroying it, and the rows must be copied to archive_v1 first (see 20261201100000_v2_archive).
--
-- The table has no foreign key in either direction, so nothing else is touched. Its two indexes,
-- its primary key, its row-security flag and the service_role grant go with it.

DO $$
DECLARE
  n bigint := 0;
BEGIN
  -- Dynamic SQL: the table may already be gone (a re-run), and a static query would fail to plan.
  IF to_regclass('public.push_subscriptions') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.push_subscriptions' INTO n;
  END IF;
  IF n > 0 THEN
    RAISE EXCEPTION 'push_subscriptions_not_empty: % row(s); copy them into archive_v1 (with a _manifest row) before dropping the table', n
      USING ERRCODE = 'P0001';
  END IF;
END
$$;

DROP TABLE IF EXISTS public.push_subscriptions;
