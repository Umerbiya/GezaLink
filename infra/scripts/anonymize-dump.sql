-- dec-13 R5.2 (AUD-001): anonymize a restored PRODUCTION dump on STAGING, before any application container starts.
--
--   docker exec -i gezalink-staging-postgres-1 psql -U postgres -d gezalink -X --no-psqlrc -v ON_ERROR_STOP=1 \
--     -f - < infra/scripts/anonymize-dump.sql
--
--   -v archive_mode=truncate   (default) empty every archive_v1 table the migrations do not read
--   -v archive_mode=keep       leave archive_v1 alone (the sweep at the end still has to pass; on real v1 data it will not)
--
-- WHAT IT IS FOR. A restore of production's dump (the pre-deploy schema: the S2.4 state plus feature_flags) into the staging
-- database, so the 29 forward migrations can be rehearsed on production's real shape and volume. It is NOT a general masking tool: it
-- knows production's schema as of that dump. A missing table or column makes a step "skipped" (reported), and the sweep at the end
-- is the net for anything it does not know.
--
-- WHAT IT REFUSES. It does nothing unless the DATABASE carries the staging marker `gezalink.environment = 'staging'`, which
-- production never has. Set it once, on the staging host, right after the database is created (release_runbook, part B):
--     ALTER DATABASE gezalink SET gezalink.environment = 'staging';
-- It also needs a superuser: it turns triggers off for its own transaction, so no audit row, status guard or updated_at fires.
--
-- WHAT IT DOES, in ONE transaction (it commits only if the sweep at the end finds nothing; otherwise everything rolls back):
--   identity   e-mails -> u+<id>@staging.invalid; phones -> +251900NNNNNN (an unallocated block, NOT an official test range: staging
--              sends no SMS and the gateway names are blackholed too); names -> "User <n>" / "Agency <n>"; telegram_username,
--              avatars and agency logos -> NULL; credential password hashes and OAuth tokens -> NULL (a staff member signs in with
--              the forgot-password link, which lands in Mailpit); Better Auth sessions, verification codes and signing keys,
--              device_push_tokens and push_subscriptions -> deleted (sendExpoPush has no kill switch: release_runbook A.1).
--   free text  e-mail addresses and Ethiopian phone numbers inside listing titles and descriptions, notes, reasons, audit values
--              and saved-search filters -> redacted. A NAME written inside free text cannot be found by a pattern and may remain.
--   logs       notification_logs, in_app_notifications, workflow_transition_violations and job_outbox -> emptied (recipients,
--              rendered text, queries; the staging scheduler would also drain the outbox and skew R5.2's drain measurement).
--   business   system_configuration contacts -> a test number; the company bank handoff rows -> TEST-<n>.
--   archive_v1 truncated, except the tables the migrations read (v2_handoff_*) and the ones with no personal data (_manifest,
--              v2_migration_map, v2_workflow_*_v1): the v1 customers, agreements, deals and broker applications hold names, phone
--              numbers and ID numbers, and no code reads them. The _manifest keeps the row counts it had.
--
-- WHAT IT KEEPS. Ids, roles, statuses, prices, listing content (public on the marketplace, apart from contact details), the exact
-- listing pins (lat/lng), photo KEYS (the objects are not in staging's buckets), and the row counts of the core tables.
--
-- OUTPUT. Counts only: rows changed per step, the sweep's per-column hit counts, and a REVIEW list of column NAMES that look personal
-- and are not handled here. It never prints a value from the data. Exit status 0 only if the sweep is clean.

\set ON_ERROR_STOP on
\if :{?archive_mode}
\else
  \set archive_mode truncate
\endif
SELECT set_config('anon.archive_mode', :'archive_mode', false) \gset

\echo
\echo '== R5.2 anonymize-dump'

-- 0. the guards ----------------------------------------------------------------------------------------------------------------
DO $guard$
BEGIN
  IF current_setting('gezalink.environment', true) IS DISTINCT FROM 'staging' THEN
    RAISE EXCEPTION 'refusing: database % does not carry the staging marker (ALTER DATABASE % SET gezalink.environment = ''staging''). This script rewrites personal data and must never run on production.', current_database(), current_database();
  END IF;
  IF current_setting('is_superuser') <> 'on' THEN
    RAISE EXCEPTION 'refusing: needs a superuser (it disables triggers for its own transaction)';
  END IF;
  IF current_setting('anon.archive_mode') NOT IN ('truncate', 'keep') THEN
    RAISE EXCEPTION 'archive_mode must be truncate or keep';
  END IF;
  IF to_regclass('public.profiles') IS NULL OR to_regclass('public.ba_user') IS NULL THEN
    RAISE EXCEPTION 'public.profiles / public.ba_user are missing: nothing Gezalink has been restored into this database';
  END IF;
END
$guard$;

BEGIN;
SET LOCAL session_replication_role = replica;   -- no triggers and no FK actions, in this transaction only
SET LOCAL statement_timeout = 0;
SET LOCAL lock_timeout = '30s';
\o /dev/null

-- 1. helpers (pg_temp: gone at the end of the session) ----------------------------------------------------------------------------
CREATE TEMP TABLE anon_report (seq serial, step text NOT NULL, rows_changed bigint, note text);

-- an e-mail address, and an Ethiopian mobile number in the shapes people type (0911223344, +251 91 122 3344, 251-911-223-344)
CREATE FUNCTION pg_temp.scrub_text(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT regexp_replace(
           regexp_replace(t, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', 'redacted@staging.invalid', 'g'),
           '(?<![0-9A-Za-z_-])(\+251|251|0)[\s.-]?[79](?:[\s.-]?[0-9]){8}(?![0-9])', '+251900000000', 'g')
$f$;

-- a json value with personal-looking keys redacted and every string scrubbed, recursively
CREATE FUNCTION pg_temp.jstrip(j jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE jsonb_typeof(j)
    WHEN 'object' THEN coalesce((SELECT jsonb_object_agg(e.k,
        CASE WHEN e.k ~* '(name|mail|phone|telegram|whatsapp|address|token|contact|chat|ip$|^ip)' AND jsonb_typeof(e.v) IN ('string', 'number')
             THEN to_jsonb('redacted'::text) ELSE pg_temp.jstrip(e.v) END)
        FROM jsonb_each(j) AS e(k, v)), '{}'::jsonb)
    WHEN 'array' THEN coalesce((SELECT jsonb_agg(pg_temp.jstrip(v)) FROM jsonb_array_elements(j) AS a(v)), '[]'::jsonb)
    WHEN 'string' THEN to_jsonb(pg_temp.scrub_text(j #>> '{}'))
    ELSE j
  END
$f$;

-- does 'schema.table' or 'schema.table.column' exist
CREATE FUNCTION pg_temp.has(tok text) RETURNS boolean LANGUAGE plpgsql AS $f$
DECLARE parts text[] := string_to_array(tok, '.');
BEGIN
  IF array_length(parts, 1) = 2 THEN
    RETURN to_regclass(quote_ident(parts[1]) || '.' || quote_ident(parts[2])) IS NOT NULL;
  END IF;
  RETURN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = parts[1] AND table_name = parts[2] AND column_name = parts[3]);
END
$f$;

-- run one statement if everything it needs exists, and record how many rows it changed (never a value)
CREATE FUNCTION pg_temp.run(label text, stmt text, VARIADIC needs text[]) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE n bigint; tok text;
BEGIN
  FOREACH tok IN ARRAY needs LOOP
    IF NOT pg_temp.has(tok) THEN
      INSERT INTO anon_report (step, rows_changed, note) VALUES (label, NULL, 'skipped: ' || tok || ' does not exist');
      RETURN;
    END IF;
  END LOOP;
  EXECUTE stmt;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO anon_report (step, rows_changed) VALUES (label, n);
END
$f$;

-- 2. a stable number for every person -------------------------------------------------------------------------------------------------
-- n is the position of the id among every profile and Better Auth user, so "User 17" is one person in both tables and on a re-run.
-- The phone flags are taken BEFORE anything is cleared: a unique column is emptied first and set after, so a re-run whose numbering
-- shifted cannot collide with itself in the middle of a statement.
CREATE TEMP TABLE anon_ids AS
  SELECT u.id, row_number() OVER (ORDER BY u.id) AS n,
         p.phone_number IS NOT NULL AS p_phone, b."phoneNumber" IS NOT NULL AS b_phone
    FROM (SELECT id FROM public.profiles UNION SELECT id FROM public.ba_user) u
    LEFT JOIN public.profiles p ON p.id = u.id
    LEFT JOIN public.ba_user b ON b.id = u.id;
CREATE UNIQUE INDEX ON anon_ids (id);
DO $chk$
BEGIN
  IF coalesce((SELECT max(n) FROM anon_ids), 0) > 999999 THEN RAISE EXCEPTION 'more than 999999 people: widen the +251900NNNNNN block'; END IF;
END
$chk$;

-- 3. identity --------------------------------------------------------------------------------------------------------------------------
SELECT pg_temp.run('profiles: phone cleared',  'UPDATE public.profiles p SET phone_number = NULL FROM anon_ids a WHERE a.id = p.id AND a.p_phone', 'public.profiles.phone_number');
SELECT pg_temp.run('profiles: name, phone, e-mail, avatar',
  $s$UPDATE public.profiles p
        SET full_name = 'User ' || a.n,
            phone_number = CASE WHEN a.p_phone THEN '+251900' || lpad(a.n::text, 6, '0') END,
            email = CASE WHEN p.email IS NOT NULL THEN 'u+' || p.id || '@staging.invalid' END,
            avatar_url = NULL
       FROM anon_ids a WHERE a.id = p.id$s$, 'public.profiles');
SELECT pg_temp.run('profiles: notification_prefs scrubbed',
  $s$UPDATE public.profiles SET notification_prefs = pg_temp.jstrip(notification_prefs) WHERE notification_prefs IS NOT NULL$s$, 'public.profiles.notification_prefs');
SELECT pg_temp.run('profiles: telegram_username cleared',
  $s$UPDATE public.profiles SET telegram_username = NULL WHERE telegram_username IS NOT NULL$s$, 'public.profiles.telegram_username');

SELECT pg_temp.run('ba_user: phone cleared', 'UPDATE public.ba_user u SET "phoneNumber" = NULL FROM anon_ids a WHERE a.id = u.id AND a.b_phone', 'public.ba_user');
SELECT pg_temp.run('ba_user: name, phone, e-mail, image',
  $s$UPDATE public.ba_user u
        SET name = 'User ' || a.n,
            "phoneNumber" = CASE WHEN a.b_phone THEN '+251900' || lpad(a.n::text, 6, '0') END,
            email = 'u+' || u.id || '@staging.invalid',
            image = NULL
       FROM anon_ids a WHERE a.id = u.id$s$, 'public.ba_user');
SELECT pg_temp.run('ba_account: hashes and tokens cleared',
  $s$UPDATE public.ba_account SET password = NULL, "accessToken" = NULL, "refreshToken" = NULL, "idToken" = NULL,
            "accountId" = CASE WHEN "providerId" = 'credential' THEN "accountId" ELSE 'anon-' || id::text END$s$, 'public.ba_account');
SELECT pg_temp.run('ba_session deleted',          'DELETE FROM public.ba_session',          'public.ba_session');
SELECT pg_temp.run('ba_verification deleted',     'DELETE FROM public.ba_verification',     'public.ba_verification');
SELECT pg_temp.run('ba_jwks deleted',             'DELETE FROM public.ba_jwks',             'public.ba_jwks');
SELECT pg_temp.run('device_push_tokens deleted',  'DELETE FROM public.device_push_tokens',  'public.device_push_tokens');
SELECT pg_temp.run('push_subscriptions deleted',  'DELETE FROM public.push_subscriptions',  'public.push_subscriptions');

-- 4. agencies and verifications ------------------------------------------------------------------------------------------------------
SELECT pg_temp.run('agency_profiles: name, slug, contact, media',
  $s$UPDATE public.agency_profiles g
        SET business_name = 'Agency ' || a.n, slug = 'agency-' || a.n,
            logo_key = NULL, cover_key = NULL,
            about_en = pg_temp.scrub_text(g.about_en), about_am = pg_temp.scrub_text(g.about_am),
            office_address = NULL, office_phone = NULL, website = NULL,
            license_number = CASE WHEN g.license_number IS NOT NULL THEN 'LIC-' || a.n END
       FROM anon_ids a WHERE a.id = g.profile_id$s$, 'public.agency_profiles');
SELECT pg_temp.run('verifications: document number, evidence keys, note',
  $s$UPDATE public.verifications v
        SET document_no = CASE WHEN v.document_no IS NOT NULL THEN 'DOC-' || a.n END,
            evidence_keys = '{}', note = pg_temp.scrub_text(v.note)
       FROM anon_ids a WHERE a.id = v.profile_id$s$, 'public.verifications');

-- 5. listings and their free text ------------------------------------------------------------------------------------------------------
SELECT pg_temp.run('listings: contact details out of free text, agent name',
  $s$UPDATE public.listings
        SET title = pg_temp.scrub_text(title), description = pg_temp.scrub_text(description),
            rejection_reason = pg_temp.scrub_text(rejection_reason), neighborhood = pg_temp.scrub_text(neighborhood),
            agent_display_name = CASE WHEN agent_display_name IS NOT NULL THEN 'Agent' END
      WHERE title IS DISTINCT FROM pg_temp.scrub_text(title) OR description IS DISTINCT FROM pg_temp.scrub_text(description)
         OR rejection_reason IS DISTINCT FROM pg_temp.scrub_text(rejection_reason) OR neighborhood IS DISTINCT FROM pg_temp.scrub_text(neighborhood)
         OR agent_display_name IS NOT NULL$s$, 'public.listings');
SELECT pg_temp.run('property_metadata: karta_id',
  $s$UPDATE public.property_metadata m SET karta_id = 'KARTA-' || r.rn
       FROM (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM public.property_metadata WHERE karta_id IS NOT NULL) r
      WHERE r.id = m.id$s$, 'public.property_metadata.karta_id');
SELECT pg_temp.run('listing_price_history: note',
  $s$UPDATE public.listing_price_history SET note = pg_temp.scrub_text(note) WHERE note IS DISTINCT FROM pg_temp.scrub_text(note)$s$, 'public.listing_price_history.note');
SELECT pg_temp.run('listing_reports: note, review_note',
  $s$UPDATE public.listing_reports SET note = pg_temp.scrub_text(note), review_note = pg_temp.scrub_text(review_note)
      WHERE note IS DISTINCT FROM pg_temp.scrub_text(note) OR review_note IS DISTINCT FROM pg_temp.scrub_text(review_note)$s$, 'public.listing_reports');
SELECT pg_temp.run('saved_searches: name, filters',
  $s$UPDATE public.saved_searches SET name = 'Saved search', filters = pg_temp.jstrip(filters)$s$, 'public.saved_searches');

-- 6. audit trail -------------------------------------------------------------------------------------------------------------------------
SELECT pg_temp.run('audit_logs: ip, note, old and new values',
  $s$UPDATE public.audit_logs
        SET ip_address = NULL, note = pg_temp.scrub_text(note),
            old_value = CASE WHEN old_value IS NOT NULL THEN pg_temp.jstrip(old_value) END,
            new_value = CASE WHEN new_value IS NOT NULL THEN pg_temp.jstrip(new_value) END$s$, 'public.audit_logs');

-- 7. logs and queues --------------------------------------------------------------------------------------------------------------------
SELECT pg_temp.run('notification_logs deleted',               'DELETE FROM public.notification_logs',               'public.notification_logs');
SELECT pg_temp.run('in_app_notifications deleted',            'DELETE FROM public.in_app_notifications',            'public.in_app_notifications');
SELECT pg_temp.run('workflow_transition_violations deleted',  'DELETE FROM public.workflow_transition_violations',  'public.workflow_transition_violations');
SELECT pg_temp.run('job_outbox deleted (the migrations enqueue their own)', 'DELETE FROM public.job_outbox',        'public.job_outbox');

-- 8. company contacts ---------------------------------------------------------------------------------------------------------------------
SELECT pg_temp.run('system_configuration: company contacts',
  $s$UPDATE public.system_configuration SET call_center_phone = '+251900000000', company_whatsapp = NULL, company_telegram = NULL$s$, 'public.system_configuration');

-- 9. archive_v1 ----------------------------------------------------------------------------------------------------------------------------
DO $arch$
DECLARE r record; n bigint := 0;
BEGIN
  IF to_regnamespace('archive_v1') IS NULL THEN
    INSERT INTO anon_report (step, note) VALUES ('archive_v1', 'skipped: no archive_v1 schema');
    RETURN;
  END IF;
  IF current_setting('anon.archive_mode') = 'keep' THEN
    INSERT INTO anon_report (step, note) VALUES ('archive_v1', 'kept as is (archive_mode=keep)');
  ELSE
    FOR r IN SELECT c.relname FROM pg_class c
              WHERE c.relnamespace = 'archive_v1'::regnamespace AND c.relkind IN ('r', 'p')
                AND c.relname NOT IN ('_manifest', 'v2_migration_map', 'v2_workflow_transitions_v1', 'v2_workflow_guard_mode_v1')
                AND c.relname NOT LIKE 'v2\_handoff\_%'
    LOOP
      EXECUTE format('TRUNCATE TABLE archive_v1.%I', r.relname);
      n := n + 1;
    END LOOP;
    INSERT INTO anon_report (step, rows_changed, note) VALUES ('archive_v1: tables truncated', n, 'row counts in _manifest are unchanged and now exceed the live counts');
  END IF;
END
$arch$;
-- the company's bank handoff (read by the S4.1 migration): the number is the primary key, so it is renamed in two steps
SELECT pg_temp.run('archive_v1.v2_handoff_bank_accounts: numbers made unique and anonymous',
  $s$UPDATE archive_v1.v2_handoff_bank_accounts SET account_number = 'TMP-' || md5(account_number)$s$, 'archive_v1.v2_handoff_bank_accounts');
SELECT pg_temp.run('archive_v1.v2_handoff_bank_accounts: names and numbers',
  $s$UPDATE archive_v1.v2_handoff_bank_accounts h SET account_number = 'TEST-' || r.rn, bank_name = 'Test Bank', account_name = 'Staging account ' || r.rn
       FROM (SELECT account_number AS old, row_number() OVER (ORDER BY sort_order, account_number) AS rn FROM archive_v1.v2_handoff_bank_accounts) r
      WHERE r.old = h.account_number$s$, 'archive_v1.v2_handoff_bank_accounts');

-- 10. the sweep ---------------------------------------------------------------------------------------------------------------------------
-- Every text, varchar, jsonb and text[] column of every base table in public and archive_v1 is searched for an e-mail address (other than
-- @staging.invalid) and an Ethiopian mobile number (other than the +251900NNNNNN block). It reports table.column and a COUNT, never a value.
-- One hit fails the whole run and rolls everything back.
DO $sweep$
DECLARE
  r record; hits bigint; bad text := ''; scanned int := 0;
  email_re text := '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}';
  phone_re text := '(?<![0-9A-Za-z_-])(\+251|251|0)[\s.-]?[79](?:[\s.-]?[0-9]){8}(?![0-9])';
BEGIN
  FOR r IN
    SELECT n.nspname, c.relname, a.attname
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname IN ('public', 'archive_v1')
     WHERE a.attnum > 0 AND NOT a.attisdropped
       AND a.atttypid IN ('text'::regtype, 'varchar'::regtype, 'jsonb'::regtype, 'json'::regtype, 'text[]'::regtype, 'varchar[]'::regtype)
       AND c.relname <> '_prisma_migrations'
     ORDER BY 1, 2, 3
  LOOP
    scanned := scanned + 1;
    EXECUTE format(
      $q$SELECT count(*) FROM %I.%I
          WHERE (regexp_replace(%I::text, '[A-Za-z0-9._%%+-]+@staging\.invalid', '', 'g') ~ %L)
             OR (regexp_replace(%I::text, '\+?251900[0-9]{6}', '', 'g') ~ %L)$q$,
      r.nspname, r.relname, r.attname, email_re, r.attname, phone_re) INTO hits;
    IF hits > 0 THEN bad := bad || format(E'\n   %s.%s.%s: %s row(s)', r.nspname, r.relname, r.attname, hits); END IF;
  END LOOP;
  INSERT INTO anon_report (step, rows_changed, note) VALUES ('sweep: columns searched for e-mails and phone numbers', scanned, CASE WHEN bad = '' THEN 'clean' ELSE 'HITS' END);
  IF bad <> '' THEN
    RAISE EXCEPTION E'the sweep found personal data the steps above do not cover (counts only):%\nNothing was committed. Add a step for each column, or run with archive_mode=truncate, then run again.', bad;
  END IF;
END
$sweep$;

\o
-- 11. the report ----------------------------------------------------------------------------------------------------------------------------
\echo
\echo '== steps (rows changed; counts only)'
SELECT rpad(step, 74) AS step, coalesce(rows_changed::text, '-') AS rows_changed, coalesce(note, '') AS note FROM anon_report ORDER BY seq;

\echo
\echo '== people after anonymization (counts only)'
SELECT role::text AS role, status::text AS status, count(*) AS profiles FROM public.profiles GROUP BY 1, 2 ORDER BY 1, 2;

\echo
\echo '== REVIEW: columns whose NAME looks personal and that no step above handles (inspect each; none is a failure)'
CREATE TEMP TABLE anon_handled (sch text, tbl text, col text);
INSERT INTO anon_handled VALUES
  ('public', 'profiles', 'full_name'), ('public', 'profiles', 'phone_number'), ('public', 'profiles', 'email'), ('public', 'profiles', 'avatar_url'),
  ('public', 'profiles', 'telegram_username'), ('public', 'profiles', 'notification_prefs'),
  ('public', 'ba_user', 'name'), ('public', 'ba_user', 'email'), ('public', 'ba_user', 'phoneNumber'), ('public', 'ba_user', 'image'),
  ('public', 'ba_account', 'password'), ('public', 'ba_account', 'accessToken'), ('public', 'ba_account', 'refreshToken'), ('public', 'ba_account', 'idToken'),
  ('public', 'ba_account', 'accountId'),
  ('public', 'agency_profiles', 'business_name'), ('public', 'agency_profiles', 'slug'), ('public', 'agency_profiles', 'office_address'),
  ('public', 'agency_profiles', 'office_phone'), ('public', 'agency_profiles', 'website'), ('public', 'agency_profiles', 'license_number'),
  ('public', 'verifications', 'document_no'), ('public', 'verifications', 'document_type'), ('public', 'verifications', 'evidence_keys'),
  ('public', 'listings', 'agent_display_name'), ('public', 'property_metadata', 'karta_id'),
  ('public', 'audit_logs', 'ip_address'), ('public', 'saved_searches', 'name'),
  ('public', 'system_configuration', 'call_center_phone'), ('public', 'system_configuration', 'company_whatsapp'), ('public', 'system_configuration', 'company_telegram'),
  -- reviewed and safe: public names of places, enum-like keys, structural columns
  ('public', 'cities', 'name'), ('public', 'sub_cities', 'name'), ('public', 'feature_flags', 'key'), ('public', 'ba_session', 'ipAddress'), ('public', 'ba_session', 'userAgent'),
  ('public', 'ba_verification', 'identifier'), ('public', 'ba_jwks', 'privateKey'), ('public', 'ba_jwks', 'publicKey'), ('public', 'device_push_tokens', 'expo_token'),
  ('public', 'push_subscriptions', 'endpoint'), ('public', 'notification_logs', 'recipient'), ('public', 'workflow_transition_violations', 'db_user'),
  ('public', 'job_outbox', 'payload'), ('public', 'in_app_notifications', 'payload'), ('public', 'agency_profiles', 'logo_key'), ('public', 'agency_profiles', 'cover_key'),
  ('public', 'listing_media', 'storage_url'), ('public', 'listing_media', 'watermarked_url'), ('public', 'ba_session', 'token'),
  ('public', 'notification_logs', 'payload'), ('archive_v1', '_manifest', 'table_name'),
  ('archive_v1', 'v2_handoff_bank_accounts', 'account_name'), ('archive_v1', 'v2_handoff_bank_accounts', 'account_number'),
  ('archive_v1', 'v2_handoff_bank_accounts', 'bank_name');
SELECT n.nspname || '.' || c.relname || '.' || a.attname AS review
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname IN ('public', 'archive_v1')
 WHERE a.attnum > 0 AND NOT a.attisdropped
   AND a.atttypid IN ('text'::regtype, 'varchar'::regtype, 'jsonb'::regtype, 'json'::regtype, 'text[]'::regtype, 'varchar[]'::regtype)
   AND a.attname ~* '(name|mail|phone|telegram|whatsapp|address|token|secret|password|hash|_ip$|^ip|ipaddress|username|license|national|holder|account_number|signature|payload)'
   AND c.relname <> '_prisma_migrations'
   AND NOT (n.nspname = 'archive_v1' AND current_setting('anon.archive_mode') = 'truncate'
            AND c.relname NOT IN ('_manifest', 'v2_migration_map', 'v2_workflow_transitions_v1', 'v2_workflow_guard_mode_v1') AND c.relname NOT LIKE 'v2\_handoff\_%')
   AND NOT EXISTS (SELECT 1 FROM anon_handled h WHERE h.sch = n.nspname AND h.tbl = c.relname AND h.col = a.attname)
 ORDER BY 1;

COMMIT;
\echo
\echo 'ANONYMIZATION COMPLETE: the sweep is clean and the changes are committed. Start no application container before you have read the report above.'
