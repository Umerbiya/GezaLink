-- v2 rehearsal data: SYNTHETIC rows shaped like production, for rehearsing a migration on a LOCAL scratch database.
--
--   psql postgres://gezalink:devpassword@localhost:55432/gezalink_s22 -X -v ON_ERROR_STOP=1 -f infra/scripts/seed-v2-rehearsal-data.sql
--   (run from the repo root: it reads infra/postgres/extracted/table-rowcounts.txt)
--
-- Why it exists: the replica is schema-only, and a migration rehearsed on empty tables proves the order of the
-- statements but not the copy, the row counts, the *_v1 renames or the enum-to-text conversion (docs/nov_30/sql_drop_list.md
-- decision A.11). Real rows would need production data in a developer database; these are generated, so nothing
-- personal is involved, and every table gets exactly production's row count.
--
-- What it does to the scratch copy to make the generated values insertable: triggers are off (session_replication_role =
-- replica), and the CHECK constraints, partial unique indexes and composite foreign keys are DROPPED, because generated
-- values do not honour business rules. Single-column foreign keys are honoured (each row points at a real parent), so the
-- joins in mobile_listings work. Do not use a database seeded this way to test business logic, only to test a migration's
-- plumbing, and never run it on anything you want to keep: it refuses a database that is not a local, empty v1 schema.

\set ON_ERROR_STOP on
DO $guard$
BEGIN
  IF inet_server_addr() IS NOT NULL AND NOT inet_server_addr() <<= '127.0.0.0/8'::inet AND NOT inet_server_addr() <<= '172.16.0.0/12'::inet AND NOT inet_server_addr() <<= '192.168.0.0/16'::inet THEN
    RAISE EXCEPTION 'seed-v2-rehearsal-data: refusing to run against a non-local server (%)', inet_server_addr();
  END IF;
  IF current_database() IN ('gezalink', 'postgres') THEN
    RAISE EXCEPTION 'seed-v2-rehearsal-data: refusing to seed the long-lived database %; use a scratch copy (CREATE DATABASE gezalink_s22 TEMPLATE gezalink_s21)', current_database();
  END IF;
  IF to_regclass('public.customers') IS NULL THEN RAISE EXCEPTION 'seed-v2-rehearsal-data: not the v1 schema'; END IF;
  IF (SELECT count(*) FROM public.profiles) > 0 OR (SELECT count(*) FROM public.listings) > 0 THEN
    RAISE EXCEPTION 'seed-v2-rehearsal-data: the database already has rows';
  END IF;
END
$guard$;
SET session_replication_role = replica;
-- scratch copy only: the synthetic values do not honour business CHECKs, and the archive copy does not care
DO $$ DECLARE k record; BEGIN
  FOR k IN SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE contype='c' AND connamespace='public'::regnamespace LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', k.t, k.conname);
  END LOOP; END $$;
DO $$ DECLARE k record; BEGIN
  FOR k IN SELECT i.indexrelid::regclass AS ix FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid
           WHERE c.relnamespace='public'::regnamespace AND i.indisunique AND NOT i.indisprimary AND i.indpred IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM pg_constraint k2 WHERE k2.conindid=i.indexrelid) LOOP
    EXECUTE format('DROP INDEX %s', k.ix);
  END LOOP; END $$;
DO $$ DECLARE k record; BEGIN
  FOR k IN SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace AND array_length(conkey,1) > 1 LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', k.t, k.conname);
  END LOOP; END $$;
CREATE TEMP TABLE rc(t text, n int);
\copy rc FROM PROGRAM 'cat infra/postgres/extracted/table-rowcounts.txt' WITH (FORMAT text, DELIMITER '|')
DO $$
DECLARE
  r record; c record; i int; cols text; vals text; v text; done text[] := '{}'; pass int := 0; progress boolean;
  parents text[]; ready boolean; pn bigint;
BEGIN
  LOOP
    pass := pass + 1; progress := false;
    FOR r IN SELECT pc.relname AS t, coalesce((SELECT n FROM rc WHERE rc.t = pc.relname),0) AS n
             FROM pg_class pc WHERE pc.relnamespace='public'::regnamespace AND pc.relkind='r'
               AND pc.relname NOT IN ('_prisma_migrations','workflow_transitions','workflow_guard_mode','feature_flags')
               AND NOT (pc.relname = ANY(done)) ORDER BY 1
    LOOP
      SELECT coalesce(array_agg(DISTINCT cf.relname), '{}') INTO parents
        FROM pg_constraint k JOIN pg_class cf ON cf.oid=k.confrelid
        WHERE k.conrelid=format('public.%I',r.t)::regclass AND k.contype='f' AND cf.relname<>r.t;
      ready := NOT EXISTS (SELECT 1 FROM unnest(parents) p WHERE NOT (p = ANY(done)) AND p NOT IN ('_prisma_migrations'));
      IF NOT ready AND pass < 6 THEN CONTINUE; END IF;
      FOR i IN 1..r.n LOOP
        cols := ''; vals := '';
        FOR c IN
          SELECT a.attname, a.atttypmod, a.attnotnull, a.atthasdef, t.typname, t.typtype, t.typcategory, a.atttypid,
                 (SELECT kk.confrelid::regclass::text FROM pg_constraint kk WHERE kk.conrelid=a.attrelid AND kk.contype='f'
                    AND kk.conkey = ARRAY[a.attnum] LIMIT 1) AS fk,
                 (SELECT fa.attname FROM pg_constraint kk JOIN pg_attribute fa ON fa.attrelid=kk.confrelid AND fa.attnum=kk.confkey[1] WHERE kk.conrelid=a.attrelid AND kk.contype='f' AND kk.conkey = ARRAY[a.attnum] LIMIT 1) AS fkcol
          FROM pg_attribute a JOIN pg_type t ON t.oid=a.atttypid
          WHERE a.attrelid=format('public.%I',r.t)::regclass AND a.attnum>0 AND NOT a.attisdropped AND a.attgenerated=''
        LOOP
          IF c.fk IS NOT NULL THEN
            EXECUTE format('SELECT count(*) FROM %s', c.fk) INTO pn;
            IF NOT c.attnotnull AND i > pn THEN CONTINUE; END IF;
            BEGIN
              EXECUTE format('SELECT quote_literal(%I::text) FROM %s ORDER BY ctid OFFSET (%s - 1) %% GREATEST(1, (SELECT count(*) FROM %s)) LIMIT 1',
                             c.fkcol, c.fk, i, c.fk) INTO v;
            EXCEPTION WHEN OTHERS THEN v := NULL; END;
            IF v IS NULL THEN
              IF c.attnotnull THEN v := quote_literal(gen_random_uuid()::text) || '::' || c.typname; ELSE CONTINUE; END IF;
            ELSE v := v || '::' || c.typname; END IF;
          ELSIF c.atthasdef AND c.typtype <> 'e' AND c.typcategory <> 'A' THEN
            CONTINUE;
          ELSIF c.typtype = 'e' THEN
            EXECUTE format('SELECT quote_literal(enumlabel) FROM pg_enum WHERE enumtypid=%s ORDER BY enumsortorder OFFSET %s LIMIT 1', c.atttypid, (i-1) % (SELECT count(*) FROM pg_enum WHERE enumtypid=c.atttypid)) INTO v;
            v := v || '::public.' || quote_ident(c.typname);
          ELSIF c.typcategory = 'A' THEN v := '''{}''::' || format_type(c.atttypid,NULL);
          ELSIF c.typname = 'uuid' THEN v := quote_literal(gen_random_uuid()::text) || '::uuid';
          ELSIF c.typname IN ('text','varchar','bpchar') THEN v := quote_literal(CASE WHEN c.atttypmod > 4 AND c.atttypmod < 24 THEN left(i || md5(c.attname), c.atttypmod - 4) ELSE 'syn_' || c.attname || '_' || i END);
          ELSIF c.typname IN ('int2','int4','int8') THEN v := i::text;
          ELSIF c.typname = 'numeric' THEN v := ((i % 9) + 1)::text;
          ELSIF c.typname IN ('float4','float8') THEN v := i::text;
          ELSIF c.typname = 'bool' THEN v := 'false';
          ELSIF c.typname IN ('timestamptz','timestamp') THEN v := format('now() - interval ''%s minutes''', i);
          ELSIF c.typname = 'date' THEN v := 'current_date';
          ELSIF c.typname = 'time' OR c.typname = 'timetz' THEN v := '''10:00''';
          ELSIF c.typname IN ('jsonb','json') THEN v := '''{}''::' || c.typname;
          ELSIF c.typname = 'interval' THEN v := '''1 hour''::interval';
          ELSE CONTINUE; END IF;
          cols := cols || CASE WHEN cols='' THEN '' ELSE ',' END || quote_ident(c.attname);
          vals := vals || CASE WHEN vals='' THEN '' ELSE ',' END || v;
        END LOOP;
        EXECUTE format('INSERT INTO public.%I (%s) VALUES (%s)', r.t, cols, vals);
      END LOOP;
      done := done || r.t; progress := true;
    END LOOP;
    EXIT WHEN pass >= 8 OR (NOT progress AND pass >= 6);
  END LOOP;
END $$;
-- make the discoverable set non-empty: most listings active and public, with a few promotions to read
UPDATE public.listings SET status = CASE WHEN random() < 0.8 THEN 'active'::public."ListingStatus" ELSE status END, is_public = true, deleted_at = NULL;
