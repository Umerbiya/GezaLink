# `infra/` — self-hosting the database

Supporting the migration described in
[`docs/api/migration-to-rest-api.md`](../docs/api/migration-to-rest-api.md).
**Phases 0 and 1 are complete. Findings:
[`phase-0-findings.md`](../docs/api/phase-0-findings.md),
[`phase-1-findings.md`](../docs/api/phase-1-findings.md).**

Nothing here is wired into `pnpm dev`, CI, or any deploy. It is a parallel
track that becomes load-bearing at cutover.

## Two databases, and they are not duplicates

| | port | what it is |
|---|---|---|
| **dev replica** | 55432 | a faithful copy of **live** — Supabase extensions, `pg_cron`, a `pg_net` shim. What Phases 2-8 develop against, because it behaves like the database the mobile apps talk to today. |
| **selfhost** | 55433 | the **target**. Stock `postgres:17`, one extension (`plpgsql`). If the schema restores and the RPCs pass here, no hidden Supabase dependency is left. |

Run both at once. That is the point.

## Quick start — the dev replica (Phase 0)

```bash
docker compose -f infra/docker-compose.dev.yml up -d
infra/scripts/build-dev-replica.sh
set -a && . apps/portal/.env && set +a     # for DIRECT_URL
infra/scripts/verify-schema-drift.sh
```

Lands at `postgres://gezalink:devpassword@localhost:55432/gezalink` with 60
tables, 114 functions (107 `SECURITY DEFINER`), 56 RLS-enabled tables and 6
policies — matching live exactly. Exits 0.

## Quick start — the self-hosted database (Phases 1 + 2)

```bash
docker compose -f infra/docker-compose.selfhost.yml up -d
infra/scripts/provision-selfhost-db.sh
infra/scripts/verify-phase1.sh

# Phase 2 — identity. Creates the five Better Auth tables and swaps auth.users
# from a table to a VIEW over ba_user. The migration guards that DROP: it refuses
# to run on anything that is not demonstrably a Phase 1 self-hosted database.
psql "postgres://postgres:devpassword@localhost:55433/gezalink" \
  -v ON_ERROR_STOP=1 --single-transaction \
  -f packages/database/prisma/migrations/20260928120000_better_auth_identity/migration.sql
infra/scripts/verify-phase2.sh
```

Lands at `postgres://gezalink_app:devpassword@localhost:55433/gezalink` with
61 tables (the extra is `job_outbox`), the same 114 functions and 6 policies,
417 replayed grants, and **no Supabase platform at all**. Exits 0.

Data is separate, and deliberately so:

```bash
set -a && . apps/portal/.env && set +a
DATA_DUMP_DIR=~/gezalink-rehearsal infra/scripts/migrate-data.sh
```

## Layout

```
docker-compose.dev.yml      the replica of live      (Phase 0, port 55432)
docker-compose.selfhost.yml the target               (Phase 1, port 55433)
postgres/
  Dockerfile                postgres:17 + pg_cron + the pg_net shim — DEV ONLY
  pg_net_shim/              stand-in for Supabase's pg_net (dev only)
  init/                     runs once on an empty dev data directory
    00-roles.sql            anon / authenticated / service_role
    01-extensions.sql       extension parity with live
  extracted/                the live database's SQL surface — see its README
    live-schema.sql         the primary artifact; BOTH databases restore from it
    accepted-drift.sql      reviewed live-vs-schema.prisma difference; a
                            fingerprint for the gate, NEVER something to run
  selfhost/                 the self-hosted database — see its README
    00-roles.sql            + gezalink_owner and gezalink_app
    10-transform.sql        the ENTIRE delta from production
    20-grants.sql           grants for what the transform created
    90-phase2-auth-users-view.sql   the Phase 2 swap; not applied yet
scripts/
  extract-live-sql.sh       live DB  → postgres/extracted/   (re-runnable)
  build-dev-replica.sh      postgres/extracted/ → dev replica
  verify-schema-drift.sh    the Phase 0 gate
  provision-selfhost-db.sh  postgres/extracted/ + selfhost/ → the target
  migrate-data.sh           live data → the target; also the Phase 11 script
  verify-phase1.sh          the Phase 1 gate
  verify-phase2.sh          the Phase 2 gate — identity on Better Auth. Its
                            section D is the one that matters: it proves the three
                            SECURITY DEFINER functions still read auth.users after
                            it became a view over ba_user
  export-auth-users.sh      identity + password-hash export for the Phase 2 import.
                            Writes OUTSIDE the repo; run it at CUTOVER, not now
  export-auth-users.sh      identity rows, written OUTSIDE the repo
  restore-drill.sh          Phase 10 — the quarterly restore drill (§13.4)
  init-tls.sh               Phase 10 — first-time TLS bootstrap for the VPS
  verify-phase10.sh         the Phase 10 gate (local checks only — see its header)
  rehearse-cutover.sh       Phase 11 — runs §14.1's rehearsal (migrate-data.sh +
                            export-auth-users.sh + migrate-auth-users.ts dry-run +
                            verify-phase1.sh) back to back, timed against §14.2's
                            T-0 budget. Run this at least twice before cutover-runbook.sh
  cutover-runbook.sh        Phase 11 — the real T-0 sequence (§14.2), checkpointed
                            and logged; step 9 (DNS) needs a separate confirmation
                            phrase because it's the point of no return (§14.3)
  rollback-cutover.sh       Phase 11 — §14.3, split on whether cutover-runbook.sh's
                            own log shows step 9 as confirmed (reversible) or not
                            (forward-fix/replay decision only, no auto-reversal)
  verify-phase11.sh         the Phase 11 gate (local checks only — see its header)

docker-compose.prod.yml     Phase 10 — the VPS stack: postgres, pgbouncer, redis,
                            api, portal, scheduler, nginx, certbot, backup
postgres/postgresql.conf    Phase 10 — production tuning, mounted into the SAME
                            stock postgres:17 image docker-compose.selfhost.yml
                            uses. NOT the pg_cron/pg_net dev image above — see
                            that file's own header for why.
pgbouncer/                  Phase 10 — a small custom image (the alpine pgbouncer
                            package ships no dedicated non-root user or userlist
                            generation, so this provides both)
  Dockerfile, pgbouncer.ini, entrypoint.sh
nginx/conf.d/                Phase 10 — api.gezalink.com + gezalink.com/www, each
                            with an HTTP :80 ACME-challenge block and an HTTPS
                            :443 proxy block (§13.3)
backup/                      Phase 10 — nightly pg_dump + 5-minute WAL shipping to
                            R2, retention 7 daily / 4 weekly / 12 monthly (§13.4)
  Dockerfile, run.sh, backup-full.sh, sync-wal.sh
env/                          Phase 10 — per-service env templates for the VPS
                            stack; the real files are gitignored (see its README)
secrets/                      Phase 10 — Compose secrets (pg_password,
                            gezalink_app_password); gitignored (see its README)
```

## Six things to know before changing anything here

**The replica is built from a dump, not from migrations.** `prisma migrate
deploy` cannot rebuild this database — it fails 9 migrations into 54, and 18
production tables have no `CREATE TABLE` in the repository at all. The live
database is the only complete source of truth. Full evidence in the findings
document; the reasoning is repeated in the header of `build-dev-replica.sh`.

**`service_role` must keep `BYPASSRLS`, and the `SECURITY DEFINER` functions
must keep their owner.** 56 tables have RLS enabled and only 6 have a policy,
so the other 50 are default-deny. Authorization lives in the functions, not in
RLS. Get this wrong and the database returns empty results instead of errors —
which is the failure mode that reaches production unnoticed.

**And the owner needs an RLS exemption of its own.** On Supabase the owner is
`postgres`, a superuser, which bypasses row security unconditionally.
`contact_attempts` has `FORCE ROW LEVEL SECURITY` and no policies, so even its
own owner is denied without one. The self-hosted database owns everything with
`gezalink_owner` — `NOLOGIN NOSUPERUSER BYPASSRLS`. Measured without the
`BYPASSRLS`: 0 rows, no error. `BYPASSRLS` rather than `SUPERUSER` because it
is the only property that is load-bearing, and the other one would hand 107
`SECURITY DEFINER` functions rather more than they need.

**`gezalink_app` starts a connection with no privileges.** It is `NOINHERIT`,
deliberately — the analogue of Supabase's `authenticator`. Privileges are
reached with `SET LOCAL ROLE anon|authenticated|service_role`, issued in the
same transaction as `SET LOCAL request.jwt.claims`. A connection that sets the
claims but not the role gets an `auth.uid()` that matches and a `current_user`
that cannot read the table. Phases 3 and 7 inherit this.

**Section B of `verify-schema-drift.sh` compares against a baseline, not
against zero.** The
29 statements in `extracted/accepted-drift.sql` were reviewed and accepted
(findings §2.2–2.3); the gate fails only when the drift *changes*. If it does,
review the delta and either fix it or re-baseline deliberately — do not silence
it by regenerating the file without reading the diff.

**The `pg_net` shim must never reach production.** It swallows HTTP requests
into a queue table instead of sending them, which is correct for a development
replica and silently wrong anywhere else. Phase 6 removes `pg_net` entirely.

## Phase 10 — the VPS stack

`docker-compose.prod.yml`, `pgbouncer/`, `nginx/`, `backup/`, `env/` and
`secrets/` are built. Bringing a fresh VPS up:

```bash
# 1. Secrets + env (never committed — see env/README.md, secrets/README.md)
# -hex, not -base64: both passwords land raw in a postgres:// URL, and
# -base64's alphabet (/, +, =) breaks that URL's parsing (secrets/README.md).
openssl rand -hex 24 > infra/secrets/pg_password
openssl rand -hex 24 > infra/secrets/gezalink_app_password
chmod 600 infra/secrets/*
for f in api portal scheduler backup; do cp infra/env/$f.env.example infra/env/$f.env; done
# fill each infra/env/*.env in, chmod 600

# 2. Postgres first, alone, then provision it — same script Phase 1 uses
#    locally, same reason (provision-selfhost-db.sh's header): a stock
#    postgres:17, not the dev image above with pg_cron + the pg_net shim.
docker compose -f infra/docker-compose.prod.yml up -d postgres
SELFHOST_SUPERUSER_URL=postgres://postgres@localhost:5432/gezalink \
SELFHOST_APP_PASSWORD="$(cat infra/secrets/gezalink_app_password)" \
  infra/scripts/provision-selfhost-db.sh
# then infra/scripts/migrate-data.sh with production's dump, once at cutover

# 3. TLS — chicken-and-egg bootstrap (see that script's header for why)
infra/scripts/init-tls.sh you@example.com

# 4. Everything else
docker compose -f infra/docker-compose.prod.yml up -d
infra/scripts/verify-phase10.sh    # local checks only — no substitute for §14's rehearsal
```

Quarterly after that: `infra/scripts/restore-drill.sh` against the live R2
backup bucket, and record the measured RTO (§13.4).

Phase 1 left two things open on purpose, both recorded in
[`phase-1-findings.md`](../docs/api/phase-1-findings.md) §6: the data load has
not been run (it takes a full dump of production onto local disk — a
deliberate decision, not a build-script side effect), and `schema.prisma` is
still not aligned to production. Until the latter happens, **do not run
`prisma migrate dev`** against either database: it would silently drop six
foreign keys production has and Prisma does not model.
