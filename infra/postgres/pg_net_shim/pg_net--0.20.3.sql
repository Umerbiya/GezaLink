-- ---------------------------------------------------------------------------
-- pg_net shim — captures outbound HTTP requests instead of performing them.
--
-- WHY A SHIM RATHER THAN THE REAL EXTENSION
--
-- pg_net is Supabase's own C extension. It is not in the PostgreSQL apt
-- repositories, so reproducing it means compiling from source against libcurl
-- and running an extra background worker — real weight for something this
-- migration is explicitly deleting. Phase 6 replaces every `net.http_post`
-- call with an outbox table drained by the Node scheduler, and the live
-- database has exactly one caller left (the `showing-reminder-15min` cron job).
--
-- But `packages/database/prisma/migrations/20260613000003_media_pipeline`
-- runs `CREATE EXTENSION IF NOT EXISTS pg_net`, so without something answering
-- to that name `prisma migrate deploy` cannot replay the migration history at
-- all. Editing that migration would mean rewriting history that is already
-- recorded as applied against production — which Phase 0 does not do.
--
-- So: same schema, same function signatures, same return type. Calls are
-- recorded in `net.http_request_queue` and never leave the database. That is
-- the safe behaviour for a development replica — the alternative is a local
-- database firing real HTTP at production endpoints — and the queue table is
-- a working preview of the Phase 6 outbox.
--
-- THIS MUST NEVER BE INSTALLED ON THE PRODUCTION VPS. Production drops pg_net
-- entirely (Phase 6); if any caller still exists at that point it must be
-- ported, not silently swallowed. The Phase 1 build asserts this extension is
-- absent.
-- ---------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS net;

-- Mirrors pg_net's own queue table closely enough for inspection in tests.
CREATE TABLE net.http_request_queue (
  id         bigserial PRIMARY KEY,
  method     text        NOT NULL,
  url        text        NOT NULL,
  params     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  headers    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  body       jsonb,
  timeout_milliseconds integer NOT NULL DEFAULT 5000,
  created_at timestamptz NOT NULL DEFAULT now()
);

SELECT pg_catalog.pg_extension_config_dump('net.http_request_queue', '');
SELECT pg_catalog.pg_extension_config_dump('net.http_request_queue_id_seq', '');

-- Signatures copied from pg_net 0.20.3, including argument order and defaults,
-- so that existing named-argument call sites (`net.http_post(url := ...,
-- headers := ..., body := ..., timeout_milliseconds := ...)`) resolve.
CREATE FUNCTION net.http_post(
  url                  text,
  body                 jsonb   DEFAULT '{}'::jsonb,
  params               jsonb   DEFAULT '{}'::jsonb,
  headers              jsonb   DEFAULT '{"Content-Type": "application/json"}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000
) RETURNS bigint
  LANGUAGE sql VOLATILE
  AS $$
    INSERT INTO net.http_request_queue (method, url, params, headers, body, timeout_milliseconds)
    VALUES ('POST', url, params, headers, body, timeout_milliseconds)
    RETURNING id
  $$;

CREATE FUNCTION net.http_get(
  url                  text,
  params               jsonb   DEFAULT '{}'::jsonb,
  headers              jsonb   DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000
) RETURNS bigint
  LANGUAGE sql VOLATILE
  AS $$
    INSERT INTO net.http_request_queue (method, url, params, headers, body, timeout_milliseconds)
    VALUES ('GET', url, params, headers, NULL, timeout_milliseconds)
    RETURNING id
  $$;

CREATE FUNCTION net.http_delete(
  url                  text,
  params               jsonb   DEFAULT '{}'::jsonb,
  headers              jsonb   DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000
) RETURNS bigint
  LANGUAGE sql VOLATILE
  AS $$
    INSERT INTO net.http_request_queue (method, url, params, headers, body, timeout_milliseconds)
    VALUES ('DELETE', url, params, headers, NULL, timeout_milliseconds)
    RETURNING id
  $$;

GRANT USAGE ON SCHEMA net TO PUBLIC;
