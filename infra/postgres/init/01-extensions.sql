-- ---------------------------------------------------------------------------
-- Extensions, matching the live database's list.
--
-- Live (2026-09-28) reports exactly these, from
-- infra/postgres/extracted/extensions.txt:
--
--   pg_cron            1.6.4   pg_catalog
--   pg_net             0.20.3  public
--   pg_stat_statements 1.11    extensions
--   pgcrypto           1.3     extensions
--   plpgsql            1.0     pg_catalog      (installed by default)
--   supabase_vault     0.3.1   vault
--   uuid-ossp          1.1     extensions
--
-- Worth knowing before Phase 1 treats this list as a requirement: the live
-- schema needs almost none of it. The schema dump references `extensions.`,
-- `cron.`, `net.` and `vault` zero times, and no live function calls
-- `uuid_generate_v*`, `crypt`, `gen_salt`, `digest` or `hmac`. The 50 columns
-- defaulting to `gen_random_uuid()` are served by core PostgreSQL, which has
-- had that function built in since 13 — not by pgcrypto.
--
-- So the self-hosted production database can drop pgcrypto, uuid-ossp and
-- supabase_vault outright. They are created here only so that the development
-- replica's `pg_extension` list matches live and the comparison in
-- verify-schema-drift.sh does not report a difference that does not matter.
--
-- Deliberately NOT recreated:
--   supabase_vault — Supabase-only, and its single consumer is the cron job's
--                    secret lookup, which Phase 9 replaces with an env var.
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;

CREATE EXTENSION IF NOT EXISTS pgcrypto     WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp"  WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA extensions;

-- pg_cron installs into pg_catalog and requires shared_preload_libraries plus
-- cron.database_name, both set by the compose command.
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- The pg_net SHIM, not the real extension — it records requests to
-- net.http_request_queue instead of sending them. See
-- ../pg_net_shim/pg_net--0.20.3.sql. Development only; production drops pg_net.
CREATE EXTENSION IF NOT EXISTS pg_net;
