# PostgreSQL 17 + pg_cron.
#
# 17 because the live Supabase database is PostgreSQL 17.6, and a migration
# that also crossed a major version would be a downgrade pg_dump cannot do.
#
# pg_cron because it is NOT optional for the dev replica, even though the live
# database has only one cron job and Phase 9 folds that job into the Node
# scheduler. `packages/database/prisma/migrations/20260613000002_listing_lifecycle_triggers`
# runs `CREATE EXTENSION pg_cron`, so `prisma migrate deploy` cannot replay the
# migration history on a stock postgres image at all — it fails with
# `0A000: extension "pg_cron" is not available`. Removing that dependency means
# editing applied migration history, which Phase 0 deliberately does not do.
#
# pg_cron additionally requires shared_preload_libraries and a target database;
# both are set by the compose command, not here, so the image stays reusable.

FROM postgres:17

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        "postgresql-${PG_MAJOR}-cron"; \
    rm -rf /var/lib/apt/lists/*

# pg_net is Supabase's own C extension and is not packaged for Debian.
# Migration 20260613000003_media_pipeline runs `CREATE EXTENSION pg_net`, so
# the name has to resolve to something or the replay stops there too. The shim
# records requests to an outbox table instead of performing them — see
# pg_net_shim/pg_net--0.20.3.sql for the full rationale and the warning that it
# must never reach production.
COPY pg_net_shim/pg_net.control pg_net_shim/pg_net--0.20.3.sql \
     /usr/share/postgresql/17/extension/
