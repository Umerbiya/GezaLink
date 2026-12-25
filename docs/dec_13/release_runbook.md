# Release runbook (dec-13)

Started by R5.1 (staging). R5.2 adds the migration rehearsal, R5.3 the exit gates, R5.4 the load test, R5.5 the recovery drill and R5.6 the production release. **Every server step is run by the owner**; the agent prepares the commands and reads the pasted output. Where a step says "paste", that output is the evidence for the phase.

| Part | Phase | State |
|---|---|---|
| A. Staging environment | R5.1 | **done 2026-12-15**: smoke list S1 to S12 passes (A.6) |
| B. Rehearse the migration window, and the production window drafted from it | R5.2 | **done 2026-12-15**: rehearsed on the anonymized production dump (2 runs and a drain, all checks pass); the production window is B.10, version 1, approved on the owner's delegation |
| C. Exit gates on staging | R5.3 | **written 2026-12-15**; the owner runs it and reports each item, the agent records the evidence (C.9) |
| D. Load test and sizing | R5.4 | **done 2026-12-16**: run by the agent over ssh on the owner's delegation; the numbers are in `docs/nov_30/stage_7_status.md` ("R5.4"), the decision is D.9 (two `api` replicas) |
| E. Recovery drill and alerting | R5.5 | **done 2026-12-16**: run by the agent over ssh on the owner's delegation; the drill and one alert with its recovery are recorded (E.8, `docs/dec_13/dr/`); **production has no nightly backup and its WAL archive is filling the disk (E.9): decide before R5.6** |
| F. The production release | R5.6 | not written |

---

## Part A. Staging environment (R5.1, AUD-001)

**Decision DEC-4: the compose project `gezalink-staging` on the VPS `161.97.86.152`** (owner, 2026-12-14; first answered "separate host", then the owner named this VPS as the only host and said production holds test data only, so the plan's fallback applies). The domain is `gezalink.et`; staging is `staging.gezalink.et` and `api.staging.gezalink.et`.

Shared with production, knowingly: the machine (CPU, RAM, disk), Docker, Traefik, and the parent domain. **Not shared:** any volume, network (except the Traefik edge), secret, R2 bucket, Redis or Upstash database. Because the machine is shared, the rule on this host is: **touch only `gezalink-staging-*`**. Never run `docker compose` without `-p gezalink-staging`, never `docker system prune` or `docker volume prune`, never edit `/opt/gezalink-deploy` (production's checkout and env files). Staging gets its own checkout, `/opt/gezalink-staging`.

Files: `infra/docker-compose.staging.override.yml` (on top of `infra/docker-compose.prod.yml`), the `STAGING` blocks at the top of `infra/env/*.env.example`.

### A.1 What staging is, and how it differs from production

| | Production | Staging |
|---|---|---|
| Project name | `gezalink-prod` | `gezalink-staging` (always pass `-p gezalink-staging`) |
| Edge | Traefik, routers `gezalink-*` | the same Traefik, routers `gezalink-staging-*`, `/internal` not routed |
| Resources | the whole machine; Postgres `shared_buffers` 4GB | memory ceilings per service; Postgres 256MB, 50 connections, WAL archiving off |
| Email | Resend | Mailpit: catches everything, delivers nothing |
| SMS | Africa's Talking | none: empty keys make a send throw, and the gateway host is also blackholed |
| Push | Expo | none: `exp.host` is blackholed in `api`, `portal` and `scheduler` |
| Postgres | not published | published on `127.0.0.1:55434` of the host only, for `ssh -L` |
| Backup | on | off until `--profile backup` (R5.5; it must also turn `archive_mode` back on) |
| Database owner | `gezalink_owner` | **`postgres`** on the empty R5.1 database (the CI way). R5.2 replaces the database with a restore that carries production's ownership, so draw no ownership conclusion from R5.1. |

**Consequences of sharing the host:** R5.4's load numbers say nothing about production's sizing while both run (and a load test can slow production), so R5.4 needs its own plan; and the production session cookie (`gezalink.session_token`, domain `.gezalink.et`) is also sent to `staging.gezalink.et`, so **sign in to staging in a private window**, or the two cookies of the same name can make the login flaky.

`sendExpoPush` has no kill switch (it calls Expo whenever `device_push_tokens` has a row), and R5.2's restore will carry real tokens, so the blackhole is the control. R5.2's anonymization step must also empty `device_push_tokens` and null every phone number and email.

### A.2 Owner checklist before the first command

Tick each one; paste nothing secret.

- [ ] SSH access to `161.97.86.152`, and room: `free -h` (about 3 GB free for staging plus the build) and `df -h` (about 15 GB free).
- [ ] DNS A records `staging.gezalink.et` and `api.staging.gezalink.et` to `161.97.86.152`. (The existing Traefik gets the certificates on its own.) The cookie domain is `.staging.gezalink.et`, never `.gezalink.et`.
- [ ] `ss -ltn | grep -E ':(55434|18025)\b'` prints nothing (the two loopback ports the override publishes are free).
- [ ] R2: a **new** bucket pair `gezalink-staging-media` (public, with its own custom domain, assumed `cdn-staging.gezalink.et`) and `gezalink-staging-docs` (private), and an R2 API token scoped to those two buckets only. (A third, `gezalink-staging-backups`, for R5.5.)
- [ ] R2 CORS on the staging media and docs buckets allows `PUT` from `https://staging.gezalink.et` (photos and receipts upload straight from the browser).
- [ ] Upstash: a **new** free database (REST URL and token). Without it, suspending or removing a user fails in production mode, and R5.3 does that.
- [ ] The release-candidate commit: the head after Stages 1 to 4 are merged, **and containing R5.1's files**. Record it: `RC = ________`.

### A.3 Env checklist

Each file is copied from its `*.env.example` and edited on the staging host. The `STAGING` block at the top of each example lists the same rules.

| Variable | Staging value | Note |
|---|---|---|
| `BETTER_AUTH_SECRET` | new, `openssl rand -hex 32` | identical in `api.env` and `portal.env` |
| `CRON_SECRET` | new, `openssl rand -hex 32` | identical in `api.env`, `portal.env`, `scheduler.env` |
| `DATABASE_ENCRYPTION_KEY` | new, `openssl rand -hex 32` | `portal.env` |
| `DATABASE_URL`, `DIRECT_URL` | staging `gezalink_app` password | `pgbouncer:6543` / `postgres:5432`, as the examples |
| `BETTER_AUTH_URL` | `api.env`: `https://api.staging.gezalink.et`; `portal.env`: `https://staging.gezalink.et` | |
| `PORTAL_ORIGIN` | `https://staging.gezalink.et` | |
| `AUTH_COOKIE_DOMAIN` | `.staging.gezalink.et` | not `.gezalink.et` |
| `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_MEDIA_CDN_BASE` | staging names | also in `infra/.env` (build args); **rebuild the portal after a change** |
| `STORAGE_PRESIGN_ORIGIN` | `https://<account>.r2.cloudflarestorage.com` | `infra/.env` |
| `REDIS_URL` | `redis://redis:6379` | the stack's own Redis |
| `UPSTASH_REDIS_REST_URL`, `_TOKEN` | the new Upstash database | `portal.env` |
| `EMAIL_ENABLED` | `true` | `false` would stop every staff sign-in |
| `EMAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT` | `smtp`, `mailpit`, `1025` | |
| `SMTP_SECURE`, `SMTP_REQUIRE_TLS` | `false`, `false` | Mailpit speaks plain SMTP; no `SMTP_USER` or `SMTP_PASSWORD` |
| `RESEND_API_KEY` | empty | |
| `EMAIL_FROM` | `Gezalink Staging <no-reply@staging.gezalink.et>` | |
| `EMAIL_DEV_RECIPIENT_OVERRIDE` | **unset** | the apps refuse to start with it in production mode |
| `SMS_PROVIDER`, `AT_API_KEY`, `AT_USERNAME`, `AT_SENDER` | keep the provider name, **empty keys** | a send throws in production mode; no SMS leaves |
| `GOOGLE_CLIENT_ID`, `_SECRET` | empty | |
| `R2_ENDPOINT`, `R2_MEDIA_BUCKET`, `R2_DOCS_BUCKET`, the key pairs | the staging buckets and token | never production's |
| `SENTRY_DSN` | empty or a separate project | |
| `ALERT_WEBHOOK_URL` | unset or a staging-only channel | |
| `MOBILE_MIN_VERSION_*` | empty | |

`infra/.env` (read by Compose itself, not by a service):

```
STAGING_DOMAIN=staging.gezalink.et
NEXT_PUBLIC_SITE_URL=https://staging.gezalink.et
NEXT_PUBLIC_API_BASE_URL=https://api.staging.gezalink.et
NEXT_PUBLIC_MEDIA_CDN_BASE=https://cdn-staging.gezalink.et
STORAGE_PRESIGN_ORIGIN=https://<account_id>.r2.cloudflarestorage.com
```

Note: `infra/.env.example` still shows production's CDN host (`cdn.dangts.et`). Do not copy it for staging.

### A.4 Bring-up

All commands on `161.97.86.152`, in the staging checkout `/opt/gezalink-staging` (a new directory; not `/opt/gezalink-deploy`), unless it says "workstation". Define once per shell:

```bash
export DC="docker compose -p gezalink-staging -f infra/docker-compose.prod.yml -f infra/docker-compose.staging.override.yml"
export D=staging.gezalink.et
```

**0. Production baseline.** The host is shared, so record that production is healthy before staging starts, and again after steps 4 and 6 (paste the three outputs):

```bash
docker ps --filter name=gezalink-prod --format '{{.Names}} {{.Status}}'
curl -fsS -o /dev/null -w 'prod portal %{http_code}\n' https://gezalink.et/api/ready; curl -fsS -o /dev/null -w 'prod api %{http_code}\n' https://api.gezalink.et/ready
free -h | head -2
```

**1. Code.** Clone and check out the release candidate into the new directory.

```bash
sudo mkdir -p /opt/gezalink-staging && sudo chown "$USER" /opt/gezalink-staging
git clone <repo-url> /opt/gezalink-staging && cd /opt/gezalink-staging   # skip the clone if it exists
git fetch origin && git checkout --detach <RC> && git rev-parse HEAD
ls infra/docker-compose.staging.override.yml      # must exist
```

**2. Secrets and env files.** Never `rsync` real env files from anywhere.

```bash
cd infra && umask 077
openssl rand -hex 24 > secrets/pg_password
openssl rand -hex 24 > secrets/gezalink_app_password
for f in api portal scheduler backup; do cp env/$f.env.example env/$f.env; done
cp .env.example .env
cd ..
# edit infra/env/*.env and infra/.env per A.3; generate the three secrets with `openssl rand -hex 32`
chmod 600 infra/env/*.env infra/.env infra/secrets/*
```

**3. Isolation check before anything starts.** Each command must print **nothing** (paste the empty result):

```bash
grep -nE 'gezalink\.et' infra/env/*.env infra/.env | grep -v 'staging\.gezalink\.et'
grep -nE 'dangts|161\.97\.86\.152|gezalink-(media|docs|backups)([^-]|$)' infra/env/*.env infra/.env
grep -n 'EMAIL_DEV_RECIPIENT_OVERRIDE=.' infra/env/*.env
grep -nE '^(AT_API_KEY|SMS_ETHIOPIA_API_KEY|SMS_GATEWAY_URL)=.' infra/env/*.env
diff <(grep '^CRON_SECRET=' infra/env/api.env) <(grep '^CRON_SECRET=' infra/env/scheduler.env) && echo "CRON_SECRET api==scheduler"
diff <(grep '^BETTER_AUTH_SECRET=' infra/env/api.env) <(grep '^BETTER_AUTH_SECRET=' infra/env/portal.env) && echo "BETTER_AUTH_SECRET api==portal"
```

(The last two print one confirming line each. Do not paste the secrets.) Then confirm the merged config:

```bash
$DC config --services | tr '\n' ' '     # expect: walarchive-init postgres pgbouncer redis api portal scheduler mailpit (no nginx, certbot, backup)
$DC config | grep -E 'container_name|gezalink-(prod|deploy)'   # must print nothing: no production name in the merged config
```

**4. Postgres alone.**

```bash
$DC up -d postgres && sleep 20 && $DC ps postgres        # (healthy)
ss -ltn | grep -E ':55434\b'                            # 127.0.0.1:55434 only
$DC exec -T postgres psql -U postgres -d gezalink -Atc "show shared_buffers; show archive_mode"   # 256MB, off
```

**5. Roles, then the schema.** Roles and the `auth` shim first (the same files production and CI use), run inside the container:

```bash
PG="docker exec -i gezalink-staging-postgres-1 psql -U postgres -d gezalink -X -q --no-psqlrc -v ON_ERROR_STOP=1"
{ printf "\\\\set app_password '%s'\n" "$(cat infra/secrets/gezalink_app_password)"; cat infra/postgres/selfhost/00-roles.sql; } | $PG -f -
$PG -f - < infra/postgres/ci/roles.sql
$PG -c "select count(*) as public_tables from information_schema.tables where table_schema='public'"   # must be 0: proves this is an empty, new database
```

The migrations run from **your workstation** over a tunnel to the staging host. `db:migrate:deploy` is unguarded by design, so the safety is that the URL names the staging tunnel port (`55434`; production's tunnel is `5432`) and the check above:

```bash
# workstation, terminal 1 (leave open; stop any other tunnel first)
ssh -N -L 55434:127.0.0.1:55434 <user>@161.97.86.152

# workstation, terminal 2, repo root
PGPW="$(ssh <user>@161.97.86.152 'cat /opt/gezalink-staging/infra/secrets/pg_password')"
export DIRECT_URL="postgres://postgres:${PGPW}@localhost:55434/gezalink"
export DATABASE_URL="$DIRECT_URL"
echo "$DIRECT_URL" | sed 's/:[^:@]*@/:***@/'                         # must say localhost:55434
pnpm --filter @Gezalink/database db:migrate:deploy
pnpm --filter @Gezalink/database exec prisma migrate status         # "Database schema is up to date!"
unset DIRECT_URL DATABASE_URL PGPW
```

**6. The rest of the stack.** The Next.js build is the heavy part and this machine also serves production, so build one image at a time, at low priority, and watch memory:

```bash
for s in api scheduler portal; do nice -n 19 $DC build $s; free -h | head -2; done   # stop and tell me if "available" drops under ~1 GB
$DC up -d
$DC ps
getent hosts api; $DC exec -T scheduler getent ahostsv4 api | awk '{print $1}' | sort -u    # (see S12) since R5.4 the scheduler resolves the stack's two api replicas, and none of production's
```

**7. The first staff account.** The empty database has no staff, and phone sign-up needs SMS (off on staging), so the first admin is created in SQL, once, as the superuser. **Unverified:** this was written from the schema and not run. Run it, paste the output, and if the password step fails, tell me and I adjust it. Use an address you can read in Mailpit's UI (any address works: Mailpit takes everything).

```bash
$PG <<'SQL'
begin;
with u as (
  insert into public.ba_user (name, email, "emailVerified", "updatedAt")
  values ('Staging Admin', 'admin@staging.gezalink.et', true, now())
  returning id
)
insert into public.profiles (id, full_name, email, role, status)
select id, 'Staging Admin', 'admin@staging.gezalink.et', 'admin', 'active' from u;
select p.id, p.email, p.role, p.status from public.profiles p;
commit;
SQL
```

Then set its password through the app: open `https://$D/en/auth/forgot-password`, request a reset for that address, open Mailpit (A.5), follow the link, choose a password. If the reset says there is no credential account, say so and I will give the `ba_account` insert with a hash made by Better Auth's own `hashPassword`.

### A.5 Reading Mailpit

Its UI is on `127.0.0.1:18025` of the host only (it shows sign-in codes: never publish it).

```bash
# workstation
ssh -N -L 8025:127.0.0.1:18025 <user>@161.97.86.152      # then open http://localhost:8025
```

### A.6 Smoke list

Run in order. Paste each command's output (or a screenshot for S8). **R5.1 is done when every row is a pass.**

| # | Check | Command or action | Pass when | Result |
|---|---|---|---|---|
| S1 | Services up | `$DC ps` | `postgres`, `pgbouncer`, `api`, `portal` are `healthy`; `redis`, `scheduler`, `mailpit` are `running`; no `nginx`, `certbot` or `backup` | pass: api, portal, pgbouncer, postgres, mailpit healthy; redis, scheduler running; no nginx/certbot/backup |
| S2 | API liveness and readiness | `curl -fsS https://api.$D/health; echo; curl -fsS https://api.$D/ready; echo` | both 200; `/ready` reports Postgres and Redis ok | pass: `/health` 200, `/ready` `{"ready":true,"checks":{"database":"ok","redis":"ok"}}` (the first probe, 13 s after start, timed out and recovered) |
| S3 | Portal readiness | `curl -fsS https://$D/api/ready; echo` | 200, Postgres and Redis ok | pass: 200 `{"ready":true,"checks":{"database":"ok","redis":"ok"}}` |
| S4 | `/v1/config` | `curl -fsS https://api.$D/v1/config` | `{"data":{"flags":{…},"min_supported_version":…,"billing_enforce":false},"error":null}` | pass: 200, nine `v2_*` flags all false, `min_supported_version` 1.0.0, `billing_enforce` false |
| S5 | Portal home, both languages, valid TLS | `curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' https://$D/en` and `…/am` | `200 0` twice | pass: `/en` 200 and `/am` 200, ssl_verify_result 0 |
| S6 | Internal routes are not public | `curl -sS -o /dev/null -w '%{http_code}\n' https://api.$D/internal/cron/health` | `404` (Traefik has no router for `/internal`) | pass: 404 |
| S7 | Scheduler reaches the API | `$DC logs --tail 40 scheduler` and `$DC exec -T api sh -c 'wget -qO- --header "x-cron-secret: $CRON_SECRET" http://127.0.0.1:4000/internal/cron/health'` | no 401s in the scheduler log; the health call returns JSON (a stale job in the first hour is expected, note it) | pass: scheduler `dispatch ok` 200 each minute (one `fetch failed` at 06:58, during the API's start); cron health `healthy: true` |
| S8 | **Staff sign-in with an emailed code** | open `https://$D/en/auth/login`, sign in as the admin of A.4 step 7; read the code in Mailpit (A.5); enter it | the code arrives in Mailpit from `no-reply@staging…`, and you land on `/en/admin` | pass: password step `needs2fa`, code mailed from `no-reply@staging.gezalink.et` to Mailpit only, `verify-2fa` 200, `/en/admin` renders `Dashboard | Gezalink Portal`; anonymous `/en/admin` redirects to `/en/auth/login` |
| S9 | Nothing leaves by SMS, push or Resend | `for s in api portal scheduler; do $DC exec -T $s getent hosts exp.host smsethiopia.et api.africastalking.com api.resend.com; done` | every name resolves to `0.0.0.0` | pass: exp.host, smsethiopia.et, api.africastalking.com, api.resend.com resolve to 0.0.0.0 in api, portal and scheduler |
| S10 | Staging is its own project, and only the edge is public | `docker ps --filter name=gezalink-staging --format '{{.Names}} {{.Ports}}'` | every staging container is `gezalink-staging-*`; the only host ports are `127.0.0.1:55434` and `127.0.0.1:18025` | pass: every container `gezalink-staging-*`; host ports only `127.0.0.1:55434` and `127.0.0.1:18025` |
| S11 | Migrations complete | the `migrate status` line of A.4 step 5 | "Database schema is up to date!" | pass: "Database schema is up to date!" (all migrations through `20261222100000_v2_outbox_dead_letters`) |
| S12 | Production untouched and no name crossover | the three step-0 commands again; `$DC exec -T scheduler getent hosts api` | the same `gezalink-prod-*` containers up, the same two 200s; the scheduler resolves **only this stack's `api` replicas** (one address before R5.4, two after: `getent ahostsv4 api`, none of production's, which shares the Traefik network) | pass: the six `gezalink-prod-*` containers up before and after, prod `/api/health` and `api /health` 200; the staging scheduler resolves `api` to one address (172.22.0.6) |

**Run record (R5.1):** 2026-12-15, RC `54689d1` (HEAD of `v2/overnight-20261130` after R5.2's commits were also in the tree), images built on the server (about 10 min each for scheduler, api and portal at `nice 19`), the portal image has a staging-only `nodemailer` overlay (see deviations, R5.1). The staging admin is `admin@staging.gezalink.et`; its password was set through the reset link and handed to the owner. Anything not run is written as **not run**.

### A.7 Teardown and rebuild

A rebuild is cheap, so prefer it to repairing: `$DC down -v` removes the volumes of the project `gezalink-staging` (the staging data only) and the next run starts at A.4 step 4. **The host is shared with production:** `$DC` must always carry `-p gezalink-staging`; run `echo "$DC"` first. Without `-p`, the name comes from `name:` in the first file, which is `gezalink-prod`.

### A.8 Hand-offs

- R5.2 restores an anonymized production dump into this database (`pg_restore` with a Postgres 17 client, then the migrations newer than the dump) and must also empty `device_push_tokens` and scrub phone numbers, emails and sessions.
- R5.3 needs a way to mark a test phone verified without SMS (`_record_phone_verification`, service role); not built here.
- R5.4 must not run k6 against staging while production serves anyone, and its sizing result is not valid on a shared host (Part D, done 2026-12-16: the numbers are recorded with that caveat).
- R5.5 adds `--profile backup` with `gezalink-staging-backups` and its own token, and sets `archive_mode=on` again for the staging Postgres.


---

## Part B. Rehearse the migration window on an anonymized production dump (R5.2, AUD-001)

**State (2026-12-15): the staging rehearsal has been run, by the agent over ssh at the owner's request, twice on the migrated copy and once for the drain. The log is `docs/dec_13/rehearsal/20261215T083943Z-60e07fbfa/` (run 2, all checks pass) and `20261215T083637Z-096e23eb5/` (run 1; its one FAIL was a check that wrongly expected photo-analysis jobs, fixed in `60e07fbfa`); the drain is `20261215T084241Z-60e07fbfa/`. B.9 holds the numbers and B.10 the production window written from them. B.10 was approved on 2026-12-15 on the owner's delegation (version 1), which closes R5.2.** What the run changed about the plan: production is **not** where this runbook assumed. It already has 23 of the 29 v2 migrations (applied 2026-12-05 and 2026-12-12), so **6** are pending, not 29, and none of them queues photo-analysis jobs.

Files:

| File | What it is |
|---|---|
| `infra/scripts/anonymize-dump.sql` | Run once, on the restored dump, **before any application container starts**. Refuses unless the database carries the staging marker. One transaction; commits only if its own sweep finds no e-mail address or Ethiopian phone number left in any text, json or text[] column of `public` and `archive_v1`. Prints counts only, never a value. |
| `infra/scripts/rehearse-release.sh` | The rehearsal driver (preflight, before, `migrate deploy`, after, checks, outbox drain, log hygiene). Also `--checks-only` and `--snapshot-only` (read only; the production before/after pair) and `--drain-only`. |
| `docs/dec_13/rehearsal/` | Where the logs go. `guard-graph-expected.tsv` is the guard graph this commit's migrations produce (10 entities, 94 edges, one fingerprint each); the script compares the migrated database with it. |

### B.1 Before you start

- [ ] R5.1's smoke list (A.6) is all pass on the **empty** staging database. R5.2 replaces that database, so the bring-up must have been proven first.
- [ ] The release-candidate commit is checked out on the staging host **and** on the workstation that will run the script, with a clean tree (`git status` empty): `RC = ________`. The script fails the run on a dirty tree: a rehearsal of anything but the release commit proves nothing.
- [ ] The workstation has `psql`, `pnpm` (`pnpm install` done), `git` and the staging tunnel (A.4).
- [ ] You accept these departures from "anonymize everything" (they are in `deviations.md`, R5.2): **`archive_v1` is truncated**, not anonymized (the v1 customers, agreements and broker applications hold names, phone numbers and ID numbers and no code reads them; the three tables the migrations read are kept, with the bank rows renamed). **A name written inside a listing description cannot be found by a pattern** and may remain (contact details in free text are redacted). **Exact listing pins (lat/lng) are kept**; the `show_map` pin of a private owner's home is the one thing a tester could look up. Say if you want them jittered and I add it.
- [ ] Production's dump contains real personal data. It travels only over ssh, is `chmod 600`, and is deleted (`shred -u`) from the staging host once restored. It is never copied to a laptop without disk encryption and never committed.

### B.2 The production dump (you; read only on production)

`pg_dump` takes a consistent snapshot and does not block writers, so no downtime. Postgres 17 client (the container's own).

```bash
# PRODUCTION VPS. Touch only gezalink-prod-* containers.
ts=$(date -u +%Y%m%dT%H%M%SZ)
docker exec gezalink-prod-postgres-1 pg_dump -U postgres -d gezalink -Fc -f /tmp/rehearsal-$ts.dump
docker exec gezalink-prod-postgres-1 sh -c "pg_restore --list /tmp/rehearsal-$ts.dump | grep -c '^[0-9]'"     # entries; paste it
docker cp gezalink-prod-postgres-1:/tmp/rehearsal-$ts.dump /opt/gezalink-backups/rehearsal-$ts.dump
docker exec gezalink-prod-postgres-1 rm /tmp/rehearsal-$ts.dump
chmod 600 /opt/gezalink-backups/rehearsal-$ts.dump && sha256sum /opt/gezalink-backups/rehearsal-$ts.dump && ls -l /opt/gezalink-backups/rehearsal-$ts.dump
# production facts the rehearsal is compared with (read only; paste the output)
docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -X -A -t -c "select 'migrations recorded: ' || count(*) || ', newest ' || max(migration_name) from _prisma_migrations where finished_at is not null"
docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -X -A -t -c "select pg_size_pretty(pg_database_size('gezalink')), version()"
nproc; free -m | sed -n 2p; df -h /var/lib/docker | tail -1
# staging is on THIS host (DEC-4 revised), so it is a local copy, no network hop; the original in /opt/gezalink-backups is shredded in B.3
cp /opt/gezalink-backups/rehearsal-$ts.dump ~/rehearsal-$ts.dump && chmod 600 ~/rehearsal-$ts.dump
```

### B.3 Restore it on staging (you; destroys the empty R5.1 database, staging only)

Still on `161.97.86.152`, in the **staging** checkout (a different directory and project from production's), at `RC`. `DC` as in A.4. `docker compose -p gezalink-staging` only; never `-p gezalink-prod` on this host or any other.

```bash
cd /opt/gezalink-staging
export DC="docker compose -p gezalink-staging -f infra/docker-compose.prod.yml -f infra/docker-compose.staging.override.yml"
export PGC=gezalink-staging-postgres-1 TS=<the ts of B.2>
export PGSU="docker exec -i $PGC psql -U postgres -X -q --no-psqlrc -v ON_ERROR_STOP=1"

$DC stop api portal scheduler pgbouncer          # nothing may be connected, as in the production window
docker cp ~/rehearsal-$TS.dump $PGC:/tmp/prod.dump
docker exec $PGC sh -c "pg_restore --list /tmp/prod.dump | grep -c '^[0-9]'"       # equals the number in B.2
docker exec $PGC postgres --version                                                  # 17.x, as production

# roles named by the dump that this cluster lacks (production has archive_reader): NOLOGIN stand-ins, as the S7.2 drill does
for r in $(docker exec $PGC pg_restore --schema-only -f - /tmp/prod.dump \
   | grep -oE '(OWNER TO|GRANT [][A-Za-z0-9_, ().\"]+ TO|REVOKE [][A-Za-z0-9_, ().\"]+ FROM|ROLE) "?[a-z_][a-z0-9_]*"?' \
   | grep -oE '"?[a-z_][a-z0-9_]*"?$' | tr -d '"' | sort -u); do
  [[ "$r" == postgres || "$r" == public ]] && continue
  $PGSU -d postgres -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$r') THEN CREATE ROLE \"$r\" NOLOGIN; END IF; END \$\$;" </dev/null
done

# replace the database, and mark it staging BEFORE anything else: the anonymizer and the rehearsal refuse without the marker
$PGSU -d postgres <<'SQL'
DROP DATABASE IF EXISTS gezalink WITH (FORCE);
CREATE DATABASE gezalink;
ALTER DATABASE gezalink SET gezalink.environment = 'staging';
GRANT CREATE, CONNECT ON DATABASE gezalink TO gezalink_owner;
GRANT CONNECT ON DATABASE gezalink TO gezalink_app;
SQL
$PGSU -d gezalink -f - < infra/postgres/ci/roles.sql >/dev/null          # the auth shim; the dump's copy of it is the 5 expected errors below

time docker exec $PGC pg_restore -U postgres -d gezalink -j 4 /tmp/prod.dump 2>&1 | grep -E '^pg_restore: (error|warning)' | sort | uniq -c
# (the first version of the role regex had no digits or dots, missed "ON SCHEMA archive_v1 TO archive_reader" and gave 259 errors; fixed on 2026-12-15)
# expected, and nothing else: 5 errors (schema "auth" and the functions uid, jwt, role, email already exist) and "errors ignored on restore: 5"
$PGSU -d gezalink -c "ANALYZE"
$PGSU -d gezalink -A -t -c "select 'owner of listings: ' || (select tableowner from pg_tables where tablename = 'listings'), 'profiles: ' || (select count(*) from profiles), 'newest migration: ' || (select max(migration_name) from _prisma_migrations where finished_at is not null)"
docker exec $PGC rm /tmp/prod.dump; shred -u ~/rehearsal-$TS.dump /opt/gezalink-backups/rehearsal-$TS.dump   # the real data is now only in the database
```

Paste: the restore `time`, the error summary, and the last line. Any other `pg_restore` error: stop and paste it. The expected owner of `listings` is `gezalink_owner`, the newest migration `20261130110000_feature_flags` (production's state on 2026-12-02; if it differs, the pending list in B.5 will say so).

### B.4 Anonymize (before any app container starts)

```bash
time $PGSU -d gezalink -f - < infra/scripts/anonymize-dump.sql | tee ~/anonymize-report.txt
```

- Success ends with `ANONYMIZATION COMPLETE`. The report is counts only; it is safe to paste and commit as `docs/dec_13/rehearsal/<stamp>-<RC>/anonymize-report.txt`.
- **If the sweep aborts**, nothing was changed (one transaction), the database still holds real data, and the message names `table.column: n rows` for each column it does not cover. Paste that (it holds no value). I add a step; then repeat B.3 from `DROP DATABASE`. **Start no container in between.**
- The REVIEW list at the end names columns that look personal and have no step. Paste it; each is a decision, not a failure.
- Staff sign-in on this copy: staff keep their ids and roles, their e-mails became `u+<id>@staging.invalid`, their password hashes are gone. Find them with `$PGSU -d gezalink -c "select id, role from profiles where role in ('admin','moderator','finance') and status = 'active'"`, then use `/en/auth/forgot-password` with `u+<id>@staging.invalid` and read the link in Mailpit (A.5). **Unverified:** that the reset works on a credential account whose password is NULL; R5.3 finds out first thing.
- Keep a pristine copy so a second run costs seconds: `$PGSU -d postgres -c "CREATE DATABASE gezalink_anon TEMPLATE gezalink"` (no one may be connected to `gezalink`). The marker is not copied by a template; B.7 sets it again.

### B.5 Run the rehearsal (workstation, repository at `RC`, clean tree)

Two runs of the script: the migrations first with nothing connected, then the drain once the new API is up on the migrated schema.

```bash
# terminal 1 (leave open): ssh -N -L 55434:127.0.0.1:55434 <user>@161.97.86.152
# terminal 2, repo root
export REHEARSE_DIRECT_URL="postgres://postgres:$(ssh <user>@161.97.86.152 'cat /opt/gezalink-staging/infra/secrets/pg_password')@localhost:55434/gezalink"
export REHEARSE_TARGET=localhost:55434/gezalink
infra/scripts/rehearse-release.sh --skip-drain          # prints its output directory; exit 0 means every check passed
```

It prints the start time of the deploy; collect the server's own record for that window on the staging host (slow statements over 500 ms, lock waits over `deadlock_timeout`):

```bash
docker logs --since <deploy start UTC> gezalink-staging-postgres-1 2>&1 | grep -E 'duration:|still waiting|acquired|deadlock' > ~/server-log-window.txt; wc -l ~/server-log-window.txt
```

Then bring the **new** API up on the migrated copy and drain (the scheduler stays stopped, so only the loop drains):

```bash
# staging host
$DC up -d pgbouncer api && $DC ps api            # healthy
# workstation
export REHEARSE_DRAIN_EXEC='ssh <user>@161.97.86.152 docker compose -p gezalink-staging -f /opt/gezalink-staging/infra/docker-compose.prod.yml -f /opt/gezalink-staging/infra/docker-compose.staging.override.yml exec -T api'
infra/scripts/rehearse-release.sh --drain-only
```

**What the drain number means on staging:** the production photos are not in staging's media bucket, so every `listing_media.analyze` job fails to fetch its photo and is parked after 5 attempts. The loop's time is then the queue's, not the image work's. For the image work see B.6.

### B.6 Optional: real photo analysis time (reads production's public media bucket)

Only the public prefix `listings/` of the media bucket is copied (public content, already on the CDN). **Never** the docs bucket. A read of production R2 and a write to staging R2, so it is yours to run, and only if you want the number:

```bash
rclone copy r2prod:<media-bucket>/listings r2staging:gezalink-staging-media/listings --transfers 16 --checksum -P
```

Then rerun B.7 and `--drain-only`: the jobs now fetch and analyse real images. Record jobs per second; the production backlog is `expected_analyze_jobs` in `summary.tsv`, and at the scheduler's own pace (50 jobs per 5 minutes) it takes `ceil(N / 50) x 5` minutes, which is why B.10 drains by hand.

### B.7 Run it a second time (repeatability)

```bash
# staging host: stop api, portal, scheduler, pgbouncer first
$PGSU -d postgres <<'SQL'
DROP DATABASE gezalink WITH (FORCE);
CREATE DATABASE gezalink TEMPLATE gezalink_anon;
ALTER DATABASE gezalink SET gezalink.environment = 'staging';
SQL
```

then B.5 again. The two timing sets show the variance; the committed logs are both.

### B.8 What to paste back, and what gets committed

Paste: the B.2 facts (entries, size, nproc, memory), the B.3 restore `time` and error summary, the B.4 report, and the **whole** terminal output of both script runs. Copy the script's two output directories (and `server-log-window.txt`, after reading it: it is slow-statement text, not data) to `docs/dec_13/rehearsal/<stamp>-<RC>/` and commit. The script has already searched them for e-mail addresses and phone numbers; read `rehearsal.log` once more before the commit. Then I fill in B.9 and B.10 from the log, and you approve.

### B.9 Evidence from the staging run (2026-12-15)

Staging holds the anonymized copy of production's own data (23 profiles, 54 listings, 114 photos, 3,517 rows, 17 MB after restore), so row counts and sizes are production's. The host is the shared VPS (4 vCPU, 7.9 GB). **The per-migration times of the script include the network**: Prisma ran on the workstation through an `ssh -L` tunnel with a 117 ms round trip, and each migration costs about eight round trips, which is why every migration reads about 1 s whatever it does. The database's own time is the server-side column.

| Fact | Run 1 | Run 2 | Note |
|---|---|---|---|
| Production dump | 1,266,983 bytes, 2011 entries, taken with the apps running | | database 23 MB |
| `pg_restore -j 4` on staging | 8 s, 5 expected errors | | |
| Anonymizer | 0.7 s, sweep clean (437 columns) | | `anonymize-report.txt` |
| Pending migrations | 6 | 6 | every one of the 23 applied ones matches its recorded checksum |
| `migrate deploy`, wall clock from the workstation | 15.7 s | 19.2 s | includes Prisma start-up and the tunnel |
| Sum of the 6 migrations as Prisma timed them | 6.5 s | 8.7 s | tunnel-bound |
| **Pure database time of the 6** (server side, psql, `SET ROLE gezalink_owner`, includes about 0.2 s of `docker exec` each) | see `server-side-timings.txt`: 2.2 s, 2.0 s, 1.7 s for the whole set (three runs) | | the number that matters |
| Strong locks sampled on public tables | none held across a 0.2 s sample | none | |
| Writer probe (100 ms lock timeout every 0.35 s) | 0 of 55 blocked | 1 of 60 blocked: `listing_media` writes for about 0.3 s | |
| Postgres server log, statements 500 ms or more, lock waits | none | none | `server-log-window.txt` |
| Rows changed by the deploy | `notification_templates` 124 to 126, `_prisma_migrations` 135 to 141 | same | nothing else |
| Core tables and id sets (profiles, ba_user, listings, listing_media, sub_cities) | identical | identical | counts and md5 |
| Objects not owned by `gezalink_owner` | 0 of 454 | 0 of 454 | before and after |
| Guard graph | equals expected: 10 entities, 94 edges | same | |
| Structural checks | 1 FAIL (the bad analyze-jobs check) | **all pass, exit 0** | |
| Outbox queued by the deploy | 0 | 0 | |
| Drain (`--drain-only`, new API on the migrated copy) | | 1 call, 3.4 s (ssh included), 0 claimed | `20261215T084241Z-60e07fbfa/` |
| Whole script | 93 s | 100 s | |

The 6 migrations, in the order Prisma applies them (run 1 / run 2 as Prisma timed them; the file checksums are `pending-checksums.txt`):

| # | Migration | ms (run 1 / run 2) |
|---|---|---|
| 1 | `20261217100000_v2_contact_preferences` | 1005 / 1431 |
| 2 | `20261218100000_v2_account_deletion` | 1101 / 1038 |
| 3 | `20261219100000_v2_removal_archives_listings` | 1377 / 1290 |
| 4 | `20261220100000_v2_live_edit_spot_check` | 1002 / 1026 |
| 5 | `20261221100000_v2_media_pending_revision` | 1001 / 2800 |
| 6 | `20261222100000_v2_outbox_dead_letters` | 1031 / 1121 |

Not run: B.6 (no photo backlog, so no real analysis to time; see B.10 item 3) and a staff sign-in on the copy (R5.3's first step). The synthetic-data local run of 2026-12-14 (`local-scratch/`) was written for 29 migrations and a 20,000-job backlog; it proved the scripts and is superseded by these numbers.

### B.10 The production window (version 1, written from the 2026-12-15 staging log; the numbers are staging's, on production's own data; **approved 2026-12-15: the owner delegated the open choices to the agent and asked to treat this as version 1**)

**What is fixed by what the rehearsal has shown (the 2026-12-15 staging run, except where it says local):**

1. **One window, apps down, the dump taken after they are down.** The code and the schema must not run together (S2.6: `ba_session."assignmentStatus"` is renamed), so there is no rolling variant. The dump is taken with every `gezalink-prod` application container stopped, so that restoring it loses nothing.
2. **The migrations run as `gezalink_owner`.** (Measured locally on 2026-12-14 and confirmed on staging: 0 of 454 objects owned by another role, before and after.) `gezalink_owner` is `NOLOGIN`; the connection takes it with `?options=-c%20role%3Dgezalink_owner` on `DIRECT_URL`, which `prisma migrate deploy` honours (the script adds it). **Measured on the scratch copy: with it, all 454 objects in `public` are owned by `gezalink_owner`; without it, 260 of 330 functions and 43 of 73 tables end up owned by the superuser `postgres`**, and every `SECURITY DEFINER` function among them then runs with a superuser's rights, which the S7.1 security model (owner `NOSUPERUSER BYPASSRLS`) does not allow. The script fails the run if any object is owned by another role.
3. **The window is short: 6 migrations on a 23 MB database, and no outbox backlog.** Measured on production's own data: 2 s of database time for all six (server side), 16 to 19 s wall clock from a workstation over a tunnel (Prisma start-up and round trips). The 29-migration, 20,000-job picture of the first draft was wrong: production has had the S3.2 migration since 2026-12-05, so none of the six queues photo-analysis jobs (`outbox queued by the deploy: 0`, twice). `--drain-only` passes with nothing to do. **The drain is therefore not a gate**; W8 stays as a check that the outbox is empty after start-up, not as a long wait.
4. **No strong lock was seen for long.** The sampler (every 0.2 s) caught none held on a public table in either run; the probe, asking for a writer's lock with a 100 ms timeout every 0.35 s, was blocked once in 115 tries (`listing_media`, about 0.3 s, during the media migration of run 2). The server logged no statement of 500 ms or more and no lock wait. With the apps down nobody waits for any of it, and the six would also run under a live site; the window stays apps-down only because the code and the schema must not run together (item 1).
5. **The migration set is the set that is NOT recorded**, compared by name (`comm`), not "the newest". The S2.6 lesson: two migrations were missing and "the newest matches" hid it. The script does this and prints the pending list and the checksum of each pending file; production's list must equal staging's.
6. **`verify-v2-migration.sh` has one usable mode here, `plan`** (no database). Its `snapshot`, `verify` and `restored` modes need the v1 tables, which production no longer has. The script runs `plan`, and replaces the rest with its own before/after counts, id fingerprints, ownership and guard-graph checks.

**The 6 pending migrations at `RC`** (`pending.txt` of the staging run is authoritative, and P1 compares production's own list with it; for the seven, the run of 2026-12-17 below): `20261217100000_v2_contact_preferences`, `20261218100000_v2_account_deletion`, `20261219100000_v2_removal_archives_listings`, `20261220100000_v2_live_edit_spot_check`, `20261221100000_v2_media_pending_revision`, `20261222100000_v2_outbox_dead_letters`. Production at 2026-12-15T08:34Z: 135 migrations recorded, newest `20261216100000_v2_flag_cleanup`; the 23 v2 migrations it holds (`20261201160000` to `20261216100000`) match this checkout's files byte for byte (sha256 of each `migration.sql` equals the recorded checksum), and the three of 2026-12-02 and `feature_flags` are in `migrations_archive/`. (`CLAUDE.md` still says the Stage 3 and 4 migrations are not on production: that sentence is stale, and R7.1 corrects it.) The `00000000000000_baseline` row production holds has another checksum than the new baseline, which `migrate deploy` does not compare.

**Amendment 1 (2026-12-16, after R5.3's findings): the set is 7, not 6.** The R5.3 gate found that `_cfg(text)` is not executable by a member on production's ACL (finding F2). The fix is one more migration, `20261223100000_v2_cfg_member_execute` (a `GRANT EXECUTE`, no table touched, well under a second), so the pending list at the new `RC` is the six above **plus** it, and every "6" in this section (W4's `limit 6`, the pending list that P1 compares, the table of timings) reads 7. The portal image must also be rebuilt from the new `RC` (F3's CSP change is baked at build time through `NEXT_PUBLIC_API_BASE_URL`), **and so must the api image** (F3's second layer, `43ce0cf`: `GET /v1/events` lost its CORS headers; staging proved it with a signed-in browser). P2 builds both on the server, so the disk is part of the plan: staging's host was at 93% (11 GB free) on 2026-12-17. **Rehearsal of the seven (2026-12-17, the real script, not a hand edit):** `infra/scripts/rehearse-release.sh --skip-drain` at `43ce0cf` on a separate staging database `gezalink_rehearse` (a copy of the pristine `gezalink_anon`, so `gezalink` and its test accounts were not touched), PASS in 138 s; its output is `docs/dec_13/rehearsal/20261217T052704Z-43ce0cfca/` and **its `pending.txt` and `pending-checksums.txt` are now the authoritative list for P1** (they list the seven; the seventh's checksum `e53b2ced0b55` equals the file and the row staging recorded when `migrate deploy` applied it there on 2026-12-16). The seventh took **1.3 s** (`migration-timings.tsv`), not "well under a second" as this paragraph first said. The drain was not run (the seventh queues nothing; `outbox_pending_after_deploy` 0). The 2026-12-15 run's files are back to what they were. **Original note, now partly done:** the new `RC` was not yet rehearsed: before the window, apply it to staging (`migrate deploy`, then the three re-checks of R5.3: a member's submit plan, a message arriving in about a second, a take-down answering 410 within about 15 s) and refresh `pending.txt` and `pending-checksums.txt` from that run. B.10's measured timings stay valid for the other six.

**Amendment 2 (2026-12-17, owner decision "R5.3 Decisions: F3, F5, WAL Recovery and Android", section 3): the rollback images and the disk gate are part of P2.** The old text tagged `:pre-release`; the owner's name is **`:pre-R5.6`**, and the tag now covers api, portal and scheduler (the owner named api and portal; the scheduler is built from the same tree, so a rollback that leaves it on new code would be a mixed state). A locally built image has no registry digest, so the **immutable reference is the image ID** (the SHA-256 of its config; a tag can move, the ID cannot): P2 records it, and the rollback checks that the running containers report exactly those IDs. On 2026-12-17 production's `latest` images were portal `9313b6113137`, api `1f1ce895f183`, scheduler `ddabbb16bb3f` (read only; P2 re-reads them on the day, because a build or a restart before the window changes them). **Rollback verified on staging (not production), 2026-12-17:** `gezalink-staging-portal` tagged `pre-R5.6` (`b10728595b52`), `latest` pointed at a different build (`2c1c68d78be3`, the earlier `:overlay` image) and recreated with `up -d --no-build --no-deps --force-recreate portal` (running `2c1c68d78be3`, HTTP 200), then `latest` retagged to `pre-R5.6` and recreated the same way: the container ran `b10728595b52` again, HTTP 200, no other staging container touched. What this does not prove is the production compose project (`gezalink-prod`, `docker-compose.traefik.override.yml`) or a database restore in the same sequence: the first run of those is the window, which is why R1/R2 order the database first. The disk gate: at the decision's date the host had 25 GB free (84% used) and the production WAL archive grows about 4.6 GB a day (`docs/dec_13/r5_3_disk_cleanup_plan.md`, `r5_3_wal_pruning_proposal.md`), so **the free space must be read again immediately before building, not taken from this paragraph**; the owner is freeing space.

**P2 commands** (production host, read the real names first with `docker images | grep gezalink-prod`; nothing here builds or restarts anything):

```bash
UTC=$(date -u +%Y%m%dT%H%M%SZ)
df -h / | tee /opt/gezalink-backups/df-before-build-$UTC.txt            # >= 15 GB free, preferably >= 20%; stop if not
for s in api portal scheduler; do docker tag gezalink-prod-$s:latest gezalink-prod-$s:pre-R5.6; done
docker image inspect gezalink-prod-{api,portal,scheduler}:pre-R5.6 --format '{{.RepoTags}} {{.Id}} {{.Created}}' | tee /opt/gezalink-backups/images-pre-R5.6-$UTC.txt
for s in api portal scheduler; do docker inspect -f '{{.Name}} {{.Image}}' gezalink-prod-$s-1; done   # each ID equals the file's: the tag is the image that is running
# only now: docker compose -p gezalink-prod -f docker-compose.prod.yml -f docker-compose.traefik.override.yml build api portal   (the RC build; scheduler too if its tree changed)
```


**Before the window (days earlier, no downtime)**

| # | Step | Evidence |
|---|---|---|
| P1 | `RC` pinned. Every pending checksum in the production dry-run equals the staging run's `pending-checksums.txt`. | `comm -13 <(psql ... -At -c "select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null order by 1") <(ls packages/database/prisma/migrations \| grep '^[0-9]' \| sort)` prints exactly the staging `pending.txt` |
| P2 | **Disk, then tag, then build (Amendment 2).** (a) `df -h /` **immediately before the first build**, written in the log: at least **15 GB free as an absolute minimum**, preferably **20% free**, and room for the builds (api about 2.2 GB, portal about 0.4 GB, plus cache) and normal database growth; below that, stop and tell the owner. (b) Tag the running images **before** any build, because a build re-points `latest`: the commands are in "P2 commands" below, and the immutable IDs go to `/opt/gezalink-backups/images-pre-R5.6-<UTC>.txt`. (c) Then build the RC images in `/opt/gezalink-deploy`, not started. Never `rsync` over `infra/env`, `infra/.env*`, `infra/secrets`. (d) **No Docker pruning of any kind** (no `docker system`, `image`, `builder` or `volume prune`) and no removal of another project's images (dtfms and the rest of the shared host). | `df` before the build; the two tag lines and the ID file; build time recorded; `docker images \| grep gezalink-prod` shows `latest` and `pre-R5.6` for api, portal and scheduler |
| P3 | R5.3, R5.4 and R5.5 done; one alert proven end to end. | their logs |
| P4 | A read-only picture of production through the tunnel of "Reaching production's Postgres" below: `infra/scripts/rehearse-release.sh --snapshot-only` (its session is `default_transaction_read_only`). **Run once on 2026-12-15 and it works**: exit 0, and the id-set fingerprints of profiles, ba_user, listings, listing_media and sub_cities equalled the staging copy's. | `counts-now.tsv`, `fingerprints-now.tsv`, `owners-now.tsv` |
| P5 | Window announced; the maintenance page or the stopped-site message ready. | |

**Reaching production's Postgres (decision Q2, settled and proven read-only on 2026-12-15).** The container publishes no port and `pg_hba` already has `host all all all scram-sha-256`, so the host reaches it at its address on the compose network. Nothing on production is changed: no published port, no new container, no `pg_hba` edit. It is the same method the rehearsal used (Prisma on the workstation, through an `ssh -L`), so the rehearsal's behaviour carries over.

```bash
# workstation, RC checkout. Close it with the last line when the window is over.
H=161.97.86.152; SOCK=/tmp/gezalink-prod-pg.sock
IP=$(ssh $H "docker inspect gezalink-prod-postgres-1 --format '{{(index .NetworkSettings.Networks \"gezalink-prod_default\").IPAddress}}'")   # 172.19.0.3 on 2026-12-15; read it again, it can change if the container is recreated
ssh -f -N -M -S $SOCK -o ExitOnForwardFailure=yes -L 55435:$IP:5432 $H
PW="$(ssh $H 'cat /opt/gezalink-deploy/infra/secrets/pg_password')"            # a shell variable only; never echo it
export REHEARSE_DIRECT_URL="postgres://postgres:${PW}@localhost:55435/gezalink" REHEARSE_TARGET=localhost:55435/gezalink
infra/scripts/rehearse-release.sh --snapshot-only --out <dir>                  # or --checks-only; both are read only
ssh -S $SOCK -O exit $H                                                         # closes exactly this tunnel
```

Do not run the full `rehearse-release.sh` (no `--snapshot-only` / `--checks-only`) against production: it refuses a database without the staging marker, which is the point. The release uses `pnpm ... db:migrate:deploy` in W4. Rejected: a one-off Prisma container (a new image to build and keep), publishing a port (a change on a shared production host), and applying the files with `psql` (it would bypass `migrate deploy`, the very thing the rehearsal proves).

**The window** (`T0` = the first container stopped). Every step has a gate; a failed gate before W6 is **R1** below, with no data lost.

| # | Step | Gate (go if) | If not |
|---|---|---|---|
| W1 | Stop `portal`, `api`, `scheduler`, `pgbouncer` of `gezalink-prod` (nothing else on the shared host). | `select count(*) from pg_stat_activity where datname = 'gezalink' and pid <> pg_backend_pid()` is 0 | start them again; nothing changed |
| W2 | The pre-deploy dump: `pg_dump -Fc`, copied out of the container to `/opt/gezalink-backups/pre-release-<UTC>.dump`, `sha256sum`, `pg_restore --list` entry count (it is the S2.6 method), and a copy off the host. | the list reads, entries within a few of the B.2 dump, size within 10% of it | start the apps; nothing changed |
| W3 | `--snapshot-only` again, now with the apps down (the "before" of the diff). | files written | |
| W4 | With the tunnel up: `DIRECT_URL="postgres://postgres:${PW}@localhost:55435/gezalink?options=-c%20role%3Dgezalink_owner" pnpm --filter @Gezalink/database db:migrate:deploy` from the RC checkout (`PW` as below, never typed or logged). | exit 0; "All migrations have been successfully applied"; `select migration_name from _prisma_migrations order by finished_at desc limit 7` lists the seven (Amendment 1) | **R1** |
| W5 | `infra/scripts/rehearse-release.sh --checks-only` (read only). | exit 0 (no failed migration, set comparison, 10 guard entities in `enforce` with the expected edges, row security, the S7.1 revokes, partitions); `--snapshot-only` again and `diff` it with W3: the only changed tables are the ones in the staging log's `counts-changed.tsv`, and the fingerprints of `profiles`, `ba_user`, `listings`, `listing_media`, `sub_cities` are identical; 0 objects with another owner | **R1** |
| W6 | Start `pgbouncer`, `api` (wait healthy), `portal`. **Do not start the scheduler yet.** | `/health`, `/ready` (Postgres and Redis ok), `/v1/config`, portal `/en` and `/am` 200; `/internal/cron/health` 403 from outside | **R1** (still no data lost: nobody has written) |
| W7 | Post-deploy checks from the runbook: a staff sign-in with the emailed code; `/admin`; one listing submit in the free window; one search and one listing page. | all pass | after the first accepted write: R2 or fix forward (see below) |
| W8 | Drain by hand until the outbox is empty, then start the `scheduler`: `until [ "$(psql ... -At -c "select count(*) from job_outbox where done_at is null and deferred_at is null")" = 0 ]; do docker compose -p gezalink-prod ... exec -T api sh -c 'wget -qO- --header "content-type: application/json" --header "x-cron-secret: $CRON_SECRET" --post-data "{\"limit\":500}" http://127.0.0.1:4000/internal/jobs/drain'; done` (single quotes: the container, not the host, expands `$CRON_SECRET`) | pending 0 (parked rows are read, not ignored) | not a gate; keep draining after the window |
| W9 | Within the hour: the cron health report all `ok`; revoke staff sessions (the `todo_v2.md` item); confirm `REDIS_URL` and email on the hosts. | as R5.6 | |

**The point of no return** is the first request the API accepts after W6. Until then the dump is a lossless rollback. After it, a rollback loses every write since W6, so the rule is: fix forward with a new migration unless you decide to lose them.

**R1 and R2, the rollback: restore the pre-deploy dump (the migrations are not reversible).** Restore beside, verify, then swap, so the failed database is kept for the post-mortem and nothing is dropped before the copy has been proven:

```bash
# production host, apps and pgbouncer stopped, $PGC = gezalink-prod-postgres-1, DUMP = the W2 file
docker cp $DUMP $PGC:/tmp/pre.dump
docker exec -i $PGC psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE gezalink_rollback" -c "GRANT CREATE, CONNECT ON DATABASE gezalink_rollback TO gezalink_owner" -c "GRANT CONNECT ON DATABASE gezalink_rollback TO gezalink_app"
docker exec -i $PGC psql -U postgres -d gezalink_rollback -X -q -f - < infra/postgres/ci/roles.sql     # the auth shim; the 5 "already exists" errors in the restore are expected
time docker exec $PGC pg_restore -U postgres -d gezalink_rollback -j 4 /tmp/pre.dump
docker exec -i $PGC psql -U postgres -d gezalink_rollback -X -q -c "ANALYZE"
# prove it is the W3 state: infra/scripts/rehearse-release.sh --snapshot-only against gezalink_rollback, then diff counts and fingerprints with W3
docker exec -i $PGC psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 -c "ALTER DATABASE gezalink RENAME TO gezalink_failed" -c "ALTER DATABASE gezalink_rollback RENAME TO gezalink"
# old images (AFTER the database is restored: old code and the new schema must never run together): a retag, then a recreate WITHOUT a build
for s in api portal scheduler; do docker tag gezalink-prod-$s:pre-R5.6 gezalink-prod-$s:latest; done
docker compose -p gezalink-prod -f docker-compose.prod.yml -f docker-compose.traefik.override.yml up -d --no-build --force-recreate api portal scheduler
for s in api portal scheduler; do docker inspect -f '{{.Name}} {{.Image}}' gezalink-prod-$s-1; done   # each must equal the ID recorded in P2
# then the same smoke as W6
```

R1 (before the point of no return) loses nothing; R2 (after) loses the writes since W6. The restore time is the RTO measured by R5.5's drill. Things a rollback cannot undo: e-mails and notifications already sent, objects written to R2 (invoice PDFs, receipts; orphans, harmless).

**Downtime estimate (staging-measured parts, human steps estimated).** The site is down from W1 to W6, and writes are held until W6.

| Part | Estimate | Basis |
|---|---|---|
| W1 stop, check idle | 2 min | |
| W2 dump, verify, copy | 3 min | the production dump of 1.3 MB took seconds; the time is the checks and the copy off the host |
| W3 snapshot | 1 min | script +9 s (section 1) over the tunnel |
| W4 `migrate deploy` | **under 1 minute**: 16 to 19 s from a workstation | measured twice; 2 s of it is the database |
| W5 checks and diff | 2 min | script sections 3 and 4: 40 s |
| W6 start and smoke | 5 to 10 min | R5.1's smoke list |
| **Downtime to W6** | **about 15 minutes** (15 to 20 with margin) | |
| W7 to W9 (site up) | 20 to 30 min of checks | the drain has nothing to do |
| Rollback, restore of the pre-deploy dump (R1/R2) | **about 2 minutes** for the restore (8 s measured for this size) plus the swap and the smoke, 10 minutes in all | staging restore of the same data |
| **Window to announce** | **1 hour** (a proposal; the measured parts are minutes, the rest is margin for one rollback) | |

**Go/no-go summary.** Go to W4 only if W2's dump is verified; go to W6 only if W5 is exit 0; go to "open to users" only if W7 passes. **Anything else is R1.** Flags stay off except what the launch plan turns on (R6.1 owns billing).

**Decisions** (the owner delegated them to the agent on 2026-12-15: "choose the correct and better way for me, treat this as version 1")

- **Q1 (pins): keep exact listing pins.** Staging holds 54 anonymized listings and is not public; jitter would only make staging's maps differ from production's, which R5.3 compares.
- **Q2 (how Prisma reaches production): the tunnel to the container's address on the compose network**, above. Proven read-only against production on 2026-12-15.
- **Q3 (photos): closed.** B.6 is not needed; no pending migration queues analysis work.
- **Q4 (window): 1 hour, one window, apps down, no rolling variant (version 1).** The "maintenance page" is the containers being stopped (Traefik answers for a stopped service); a styled static page is a later improvement, not a launch need. Proposed time: **23:00 to 24:00 UTC (02:00 to 03:00 in Addis Ababa), on a weekday night**; the date is the owner's and is fixed in R5.6, after R5.3, R5.4 and R5.5.
- **Q5 (R2 key on staging): still open, and not this phase's to close.** Staging uses the account-wide key from R5.1. The Cloudflare connection lost its token scope during R5.2, so I could not create the two-bucket token. It is a gate of **R5.3** (before any flag-on test writes to R2) and of **R5.6** (production must not carry a broad key). To close it: re-authenticate the Cloudflare connection (`/mcp`, with "Account API Tokens: Edit"), or create the token in the dashboard.


---

## Part C. The v2 exit gates on staging (R5.3, AUD-001, AUD-019)

One checklist for the open exit-gate boxes of v2 Stage 4, 5 and 6 (`docs/nov_30/implementation_plan/stage-{4,5,6}-*.md`). **You run each item on staging and tell me pass, fail or not run, with the output or a screenshot.** I record it in the gate section of `docs/nov_30/stage_<n>_status.md` and the files under `docs/nov_30/stage_<n>_gate/`. When every item of a stage passes I commit `Gate-Passed: <n>` and run `pnpm v2:status`; a failed item is recorded as a `Phase-Reopen: <v2 phase>` with its evidence. **Nothing here switches anything on in production.** Items marked **[R5.6]** or **[R6.5]** belong to a later phase and are listed so the gate does not pass by omission (C.8).

**What staging is for this part.** The anonymized production copy of R5.2 (23 profiles, 54 listings) with all 24 migrations, every `v2_*` flag off, `billing_enforce` false, catalog prices not set (Q1), mail to Mailpit only, SMS and push blocked (S9). Use a private window (A.1: the production cookie is also sent to `staging.gezalink.et`). `$DC`, `$PG` and `$D` are as in A.4; Mailpit is A.5.

**The tree half runs first, on your workstation, and I run it** (it needs no server): `infra/scripts/verify-v2-stage.sh 4`, `5`, `6` (the hooks alone: `--hooks-only`). Its result opens each stage's section in C.9.

### C.0 Setup (once)

| # | Step | Pass when |
|---|---|---|
| C0.1 | **Flags on, staging only.** `https://$D/en/admin/flags` as the staging admin (A.4 step 7): switch on `v2_billing`, `v2_boosts`, `v2_subscriptions`, `v2_messaging`, `v2_offers`, `v2_viewings`, `v2_phone_reveal`, `v2_verification`, `v2_listing_wizard` (everyone). Then `curl -fsS https://api.$D/v1/config` | the nine flags read `true` in `/v1/config` |
| C0.2 | **Prices (decision Q1 is open, so these are test prices, staging only).** `/en/admin/catalog`: give a price to a posting fee (rent), Premium 7 days, Featured 7 days (one city), Refresh, and switch them on; `/en/admin/plans`: the Pro plan needs its terms and price (a plan with a TBD term cannot be active); `/en/admin/bank-accounts`: one active account. | each product shows a price in force and "active"; `/en/pricing` lists the plan |
| C0.3 | **Settings.** `/en/admin/settings`, group billing: `billing_enforce` **on** (it asks for a reason and a confirmation: write "R5.3 staging gate"), `reveal_daily_limit` 20 (default). | `/v1/config` shows `"billing_enforce":true` |
| C0.4 | **Four member accounts and the staff roles.** In a private window, sign up `lister@`, `seeker@`, `agency@` and `seeker2@staging.gezalink.et` (email code in Mailpit). In `/en/admin/staff` invite `moderator@` and `finance@staging.gezalink.et` (the invite mail is in Mailpit; set each password through the link). | six people can sign in; staff sign-in asks for the emailed code (S8) |
| C0.5 | **Mark the members' phones verified without SMS** (A.8; SMS is off on staging). One line per member, as the superuser: `$PG -c "select public._record_phone_verification((select id from public.profiles where email='lister@staging.gezalink.et'), '+251911000001');"` and the same for `seeker@` (`+251911000002`), `agency@` (`+251911000003`), `seeker2@` (`+251911000004`). **Unverified: written from the function's signature.** | each returns `t`; the member's account page shows "Phone verified" |
| C0.6 | **Two devices.** A phone build whose `EXPO_PUBLIC_API_BASE_URL` is `https://api.$D` and whose media CDN is `https://cdn-staging.gezalink.et` (a development build or `npx expo start` with those two variables, from `marketplace-app/`). Sign in on the phone as `seeker@` and on the laptop's private window as `lister@`. | both are signed in, the phone shows the staging listings |
| C0.7 | **A listing to work with.** As `lister@`, in the wizard (`/en/dashboard/listings/new`), create a rent listing with photos (it exercises C4.1) and keep its id as `$L`. | a draft exists |

### C.4 Stage 4: monetization (`stage-4-monetization.md`, "Stage 4 exit gate")

Evidence directory: `docs/nov_30/stage_4_gate/` (it already holds the fixture PDFs of 2026-12-04; the staging ones are added beside them as `staging-*`).

| # | Box and step | Pass when | Paste |
|---|---|---|---|
| C4.1 | **Fee flow, enforce on.** As `lister@` submit `$L`. The wizard's last step shows the fee; confirm. Upload a receipt on `/en/dashboard/orders/<id>` (a photo of any bank slip). As `finance@` open `/en/admin/payments`, open the order (receipt zoom, SLA pill), **Confirm**. | the listing was `pending_payment`, is `pending_review` after the confirm, and an invoice row exists; the receipt photo is in the **private** staging bucket (`gezalink-staging-docs`), not the CDN one | the order page before and after; `$PG -c "select o.status, l.status from orders o join order_items i on i.order_id=o.id join listings l on l.id=i.listing_id order by o.created_at desc limit 1;"` |
| C4.2 | **Review and live.** Wait for the `listing.review` job (the outbox is drained every minute) or run `$DC exec -T api sh -c 'wget -qO- --post-data='{}' --header 'content-type: application/json' --header "x-cron-secret: $CRON_SECRET" http://127.0.0.1:4000/internal/jobs/drain'`. As `moderator@` open `/en/admin/moderation/listings`, see the six checks, **Approve**. | the listing is `active` with `expires_at` = approval + the paid duration; the lister got the notice in Mailpit | the moderation detail screenshot; the Mailpit message |
| C4.3 | **Reject, then resubmit.** Submit a second listing, pay, confirm; as `moderator@` **Reject** with a reason. As `lister@` fix and resubmit. Separately, as `lister@` upload a receipt for a third listing and as `finance@` **Reject** the receipt, then upload a clearer one and confirm. | the rejected listing hands its slot back (a `credit` entitlement, visible on the user page's EntitlementsCard) and the resubmit uses it with no new payment; the rejected receipt leaves the order waiting and the second receipt carries on | the user page before and after; `select source, status from entitlements where user_id = ...` |
| C4.4 | **Expiry.** Submit a fourth listing, do **not** pay. Move its order's expiry back: `$PG -c "update orders set expires_at = now() - interval '1 minute' where id = '<order id>';"` then run the cron: `$DC exec -T api sh -c 'wget -qO- --post-data='{}' --header 'content-type: application/json' --header "x-cron-secret: $CRON_SECRET" http://127.0.0.1:4000/internal/cron/order-expiry'`. | the order is `expired` and the listing is back to `draft` (the plan says "cancelled"; the code's cron gives `expired`, the lister's own cancel gives `cancelled`: stage_4_status.md deviation) | the two `select`s and the cron's JSON |
| C4.5 | **Double confirm.** As `finance@` open a paid order in two tabs and press Confirm in both within a second. | the second is refused (`illegal_transition`), one set of entitlements: `select count(*) from entitlements where order_id='<id>'` equals the count of the first tab's result, and one invoice | the count and the second tab's message |
| C4.6 | **Boosts, all three.** Make `$L` live. As `lister@` buy **Premium**, **Featured** and **Refresh** from the listing's Boost dialog (each is an order: receipt, then Finance confirms); then spend a second **Refresh** from stock if the pack gave one. | each boost is `active` (`select kind, status from listing_boosts where listing_id='$L'`), a credit or order unit was spent, and Refresh moved `ranked_at` and not `published_at` | the three confirmations; the `select` |
| C4.7 | **Placement.** (a) `https://$D/en/listings` with a filter `$L` matches: `$L` is in the labelled Premium strip on page 1 and not repeated below. (b) `https://$D/en` shows `$L` in Featured. (c) The phone's Home and search show the same. Sort by Newest and by price: the boost does not move `$L`. | all of (a), (b), (c) | screenshots, web and phone |
| C4.8 | **Subscription, clock shifted.** As `agency@` subscribe to Pro on `/en/pricing` (monthly), pay, as `finance@` confirm. Check the plan page (`/en/dashboard/plan`): slots and this month's boost credits. Then move the clock (below) and run `subscription-cycle` after each step: **(1)** period end in 6.9 days: the T-7 renewal order and its notice (Mailpit); **(2)** pay that renewal, Finance confirms: the end moves from the old end; **(3)** shift 31 days: the next month's credits arrive, none carried; **(4)** do not pay the next renewal, shift to 0.5 days past the end: `past_due`, listings dated to `grace_until`; **(5)** shift 8 more days: `lapsed`, overflow listings **paused newest-ranked first**. | each step's state as written, and the member badge disappears at `past_due` | per step: `select status, current_period_end, grace_until from subscriptions where user_id=...`, the cron JSON, the plan page |
| C4.9 | **Invoices.** `/en/admin/invoices` lists the invoices of C4.1 to C4.8 with consecutive numbers `GZ-INV-2026-NNNNNN` and no hole: `$PG -c "select number from invoices order by number;"`. As the buyer download the English and Amharic PDFs from `/en/dashboard/invoices` (a presigned URL on `gezalink-staging-docs`). Open both in a PDF reader. | numbers consecutive; both PDFs open, show the number, buyer, lines, VAT line and total, and the Amharic one shows the Ethiopic script (the word for "invoice" is still the draft in `amharic_review.md`) | the two PDFs, saved as `docs/nov_30/stage_4_gate/staging-invoice-en.pdf` and `-am.pdf`, and the number list |
| C4.10 | **Finance console flow.** As `finance@`: `/en/admin/payments` (queue, duplicate warning: upload the same receipt photo on two orders), `/en/admin/orders`, `/en/admin/revenue` (today and this month, **Export CSV**: open it in a spreadsheet, check the quoting), one **Refund** of a confirmed order (the invoice keeps its number and shows refunded; the unused stock is taken back (a slot already spent on a listing stays)). | each screen loads and works with no SQL; the CSV opens cleanly | screenshots, the CSV |
| C4.11 | **Flags off in production, enforce false [read only, no change].** `docker exec gezalink-prod-postgres-1 psql -U postgres -d gezalink -At -c "select key, enabled from feature_flags order by 1;"` and `... -c "select billing_enforce from system_configuration order by created_at desc limit 1;"` | every `v2_*` flag `f` and `billing_enforce` `f` (or the column absent, if the S4 migration is not on production yet; say which) | the two outputs |

**Moving the clock for C4.8** (staging only; it is the `shift()` of `subscriptions.db.test.ts` as SQL; **unverified on staging**). Replace `<uid>` and `<days>` (positive: that many days into the future; the T-7 window is "period end in 6.9 days", so shift by `(days left - 6.9)`):

```bash
$PG <<'SQL'
\set uid '<uid>'
\set secs '<days>*86400'
begin;
update subscriptions set current_period_start = current_period_start - make_interval(secs => :secs),
  current_period_end = current_period_end - make_interval(secs => :secs),
  credits_window_end = credits_window_end - make_interval(secs => :secs),
  grace_until = grace_until - make_interval(secs => :secs),
  pending_plan_at = pending_plan_at - make_interval(secs => :secs),
  renewal_notified_7d_for = renewal_notified_7d_for - make_interval(secs => :secs),
  renewal_notified_1d_for = renewal_notified_1d_for - make_interval(secs => :secs)
 where user_id = :'uid'::uuid;
update entitlements set valid_until = valid_until - make_interval(secs => :secs) where user_id = :'uid'::uuid and valid_until is not null;
update listings set expires_at = expires_at - make_interval(secs => :secs) where owner_id = :'uid'::uuid and expires_at is not null;
update orders set expires_at = expires_at - make_interval(secs => :secs) where user_id = :'uid'::uuid;
commit;
SQL
$DC exec -T api sh -c 'wget -qO- --post-data='{}' --header 'content-type: application/json' --header "x-cron-secret: $CRON_SECRET" http://127.0.0.1:4000/internal/cron/subscription-cycle'
```

If `:secs` does not expand inside `make_interval`, write the number of seconds as a literal. **The cron is hourly and takes an advisory lock; a call that answers "skipped" means another run holds it, call again.**

### C.5 Stage 5: engagement (`stage-5-engagement.md`, "Stage 5 exit gate")

Evidence directory: `docs/nov_30/stage_5_gate/`.

| # | Box and step | Pass when | Paste |
|---|---|---|---|
| C5.1 | **Chat in real time, web and phone.** `seeker@` on the phone opens `$L` and taps **Message** (phone is verified from C0.5); send a line. `lister@` in the laptop browser has `/en/inbox` open. Reply from the laptop; watch the phone. Send a photo from the phone. Put the phone in airplane mode, send, switch it back on. | the laptop gets the phone's message without a reload (the header badge and the thread; `InboxLink`'s EventSource); the phone shows the reply within its 5 s poll; the photo arrives; the offline message is delivered once, in order, on reconnect | a short screen recording or screenshots of both; time from send to display |
| C5.2 | **Offer, counter, accept, Under offer, Rented.** `seeker@`: **Make an offer** (inside -50% to +20%; try one outside it, expect `offer_amount_out_of_range`). `lister@`: **Counter**. `seeker@`: accept the counter. | the listing is `under_offer`; a second seeker's (`seeker2@`) open offer was declined with `another_offer_accepted`; a new offer on it says `listing_under_offer`; `lister@` marks it **Rented** and it leaves search after the page cache (a landing page or the listing shows "No longer available") | the cards in the thread, `select status from listings where id='$L'` at each step |
| C5.3 | **Viewing.** `seeker@` requests a viewing with two slots (starting 2 hours or more ahead). `lister@` confirms one. Check the seeker's card now shows the **exact** pin and the lister's note, and the listing page's public pin is still obfuscated. Download the `.ics`. For the reminders, confirm a second viewing, then set its slot to start in 23 hours: `$PG -c "update viewings set confirmed_slot = tstzrange(now() + interval '23 hours', now() + interval '24 hours') where id = '<id>';"` (**unverified**; the CHECKs need a bounded, non-empty range) and run `viewing-reminder` (`/internal/cron/viewing-reminder`, same call as C4.4). For the outcome, set a third viewing's slot to `tstzrange(now() - interval '2 hours', now() - interval '1 hour')`, run the cron, and as `lister@` record **Completed**. | confirm gives the pin and the note to the seeker only while `confirmed` or `completed`; the `.ics` imports into a calendar; `reminded_24h_at` is set and both people have the notice (Mailpit); the outcome is refused before the slot ends | cards, Mailpit, the `.ics` |
| C5.4 | **Phone reveal.** `seeker2@` (verified) taps **Show phone** on a listing that is not theirs. Do it for 21 different listings, or lower `reveal_daily_limit` to 2 in settings for the check and restore it. | the number shows and the row is logged; the limit stops the next with `reveal_limit_reached`; the lister's analytics shows a count, never who | the sheet, the refusal |
| C5.5 | **Block, report, rate limits, staff read.** `seeker2@` blocks `lister@` in a thread: the thread is read-only for both and `lister@` cannot open a new one. `seeker@` reports a message. As `moderator@` open `/en/admin/moderation/reports` and read **only** that thread; try the thread of another pair (expect `conversation_not_found`). Send 31 messages in a minute from a script or by holding Enter in a thread (the limit is 30). | the moderator reads only the reported thread; `select action from audit_log where action='conversation_read_by_staff'` has the row; the 31st message is refused with the rate-limit copy | the audit row, the refusal |
| C5.6 | **Email digest and preferences.** The digest is for chat unread for 12 hours. Leave one message from `seeker@` unread by `lister@`, move it back 13 hours: `$PG -c "update messages set created_at = created_at - interval '13 hours' where id = '<id>';"`, then call `/internal/cron/message-digest`. | one digest email in Mailpit, in the member's language (set `lister@` to Amharic once and repeat); `/en/account/notifications` has `messages` email **off**: no digest the second time; `billing` and `security` cannot be switched off (`notification_locked`) | Mailpit messages, the preferences page |
| C5.7 | **Push (staging cannot send it, by design: S9).** Check what is checkable: `select kind, status from job_outbox where kind='message.push' order by created_at desc limit 5;` shows the job queued and claimed; the Expo call is blocked at the network (`exp.host` resolves to `0.0.0.0`). **State plainly in the evidence that push delivery to a device was not tested.** If you want it tested, it needs a staging-only exception to S9 and a device token, which I will not set up without your say-so. | the job exists and fails at the transport, not before | the `select`, the scheduler log line |
| C5.8 | **Saved-search alert and listing events (spot).** `seeker@` saves a search with frequency Instant; publish a matching listing; run `notify-saved-searches`. | one alert email in Mailpit | the message |

### C.6 Stage 6: admin console and product polish (`stage-6-admin-and-experience.md`, "Stage 6 exit gate")

Evidence directory: `docs/nov_30/stage_6_gate/`.

| # | Box and step | Pass when | Paste |
|---|---|---|---|
| C6.1 | **Moderator, without SQL** (`docs/ops/moderation.md`): approve and reject a listing; resolve a report; decide a verification (the member uploads an ID through the wizard of `/en/verification`; the moderator approves in `/en/admin/verifications`, and the Verified Owner badge shows on the listing, then **revoke** it and the badge goes in the same minute); suspend `seeker2@` (a reason is required) and reinstate; confirm the suspended member keeps reads and cannot write (`account_suspended`). | every task finishes in the console, no psql, no error | one screenshot per task |
| C6.2 | **Finance, without SQL** (`docs/ops/payments.md`): the daily routine, a short transfer, a refund, an invoice PDF pending then ready, revenue and the CSV, the seller form on `/en/admin/invoices`, bank accounts (read only for Finance: the edit controls are absent). | as C4.10 plus the runbook's two special cases | screenshots |
| C6.3 | **Admin, without SQL** (`docs/ops/admin-console.md`): the dashboard (each tile; the moderator and finance dashboards show only their sections), flags (`/admin/flags`), settings (`billing_enforce` needs a reason), **staff** (`/en/admin/staff`: invite, change a role, **revoke** it: the revoked staff member is out at the next request, the last Admin cannot be revoked), `/en/admin/system/jobs` (outbox backlog and dead letters), `/en/admin/audit`. | each works; the role's own sidebar shows only its sections (compare with spec roles §4) | screenshots, the sidebar of each role |
| C6.4 | **en/am parity.** `pnpm --filter @Gezalink/portal test -- am-parity` and `cd marketplace-app && npm test -- messages` (the tree half, I run them). In the browser walk the home, a listing, the inbox, the plan page and an invoice in `/am`: no English leaks, no overflow, no tofu boxes. | tests pass; the walk finds nothing | the test output, screenshots |
| C6.5 | **Amharic sign-off [R6.5].** A native speaker fills the sign-off block of `docs/nov_30/amharic_review.md`. | the block is filled | **not part of this phase**: while it is empty this box is open and I will say so in the gate section |
| C6.6 | **Lighthouse and accessibility.** From the workstation: run the nine pages of `lighthouserc.cjs` against staging with `LHCI_ORIGIN=https://$D LHCI_LISTING_ID=<a live listing id> LHCI_SUB_CITY_ID=<a sub-city id> npx lhci autorun --config=lighthouserc.cjs` from the repository root (the config reads those three variables; **unverified against a remote origin**, and it needs Chrome on the workstation); then an axe pass (the browser extension is enough) of: sign-in, search, listing, wizard, inbox, checkout (order page), plan page. | the four budgets and the named accessibility audits pass; no axe violation of serious or critical impact | the reports |
| C6.7 | **Parity checklist.** `docs/nov_30/stage_6_status.md`, "Web <-> mobile parity checklist": go through the rows on the phone. There are 3 open rows (3 Recently reduced shelf, 18 bulk actions, 23 Billed to). | each ✅ and 🔧 row works on the phone; the three ⚠ rows are decided: accepted as web-only, or reopened as `Phase-Reopen: S6.4` | one line per row |
| C6.8 | **Crawl and the 410.** `curl -sI https://$D/en/listings/<uuid of a removed listing>` is `410`; a rented listing inside 30 days is `200` with `noindex`; `https://$D/sitemap.xml` and a landing page `/en/addis-ababa/apartments-for-rent` load; paste the JSON-LD of a listing into the Rich Results test (S6.6's open item). | as written | the headers, the test result |

### C.7 How a failure is recorded

A failed or unrunnable item is not repaired here. I add its row to the stage's gate section with the evidence, commit `Phase-Reopen: <v2 phase>` (C4.1 to C4.4 S4.4, C4.5 S4.3, C4.6/C4.7 S4.5, C4.8 S4.6, C4.9/C4.10 S4.7, C5.1 S5.1 or S5.6, C5.2 S5.2, C5.3 S5.3, C5.4 S5.4, C5.6/C5.7/C5.8 S5.5, C6.x the S6 phase that built the screen) and leave the stage without `Gate-Passed`. Then R5.3 is `Dec13-Blocked` with the list. A **not run** item blocks the gate the same way; only you may waive one, in writing, and the waiver is recorded with its reason.

### C.8 Boxes that are not staging checks

| Box | Why not here | Where it is done |
|---|---|---|
| Stage 5, "flags `v2_messaging`, `v2_offers`, `v2_viewings`, `v2_phone_reveal` on in production" | switching anything on in production is out of scope for R5.3 | R5.6 (release) and the launch plan; until then it stays unchecked |
| Stage 5, "v1 offer, showing, appointment and inquiry RPCs removed after the compatibility window; the 410 stubs remain for one release" | removal is S7.3 and waits for the installed-build window (R6.4) | S7.3, R6.4 |
| Stage 4, "flags off in production, enforce false" | it is a read (C4.11), not a change | here |
| Stage 6, the Amharic sign-off (C6.5) | needs a native speaker | R6.5 |

**Decision for you, at the end:** may `Gate-Passed: 5` be recorded when C.8's first two rows are open? I will not decide that for you; the plan's own wording of the box needs production. The options are to record the gate with those two rows named as deferred to R5.6 and S7.3, or to hold the gate until then.

### C.9 Evidence and results

Filled in as you report. Anything not run is written as **not run**.

| Item | Result | Evidence |
|---|---|---|
| (tree, hooks only) `verify-v2-stage.sh N --hooks-only` | 4: 52 passed. 5: 51 passed (the hook is new in R5.3; it was a placeholder). 6: 39 passed, 1 warning (the Amharic sign-off block is empty), the hook is new in R5.3. 2026-12-15 | local |
| (tree, full) `verify-v2-stage.sh 4`, `5`, `6` (type-check, lint, tests, the database suites) | **not run** (needs the scratch database; to run before the verdicts) | |

| **R5.3 re-run (2026-12-16 and 2026-12-17)** | F2, F4 verified on staging; F3's CSP and CORS layers fixed and the push reaches a signed-in page, **latency not met**; stage hooks 4, 5, 6 pass on the tree; migrations and the real rehearsal of the seven pass; axe 0 violations on ten member pages. **No `Gate-Passed`.** Outstanding and deferred checks, with owners and completion criteria: `docs/dec_13/r5_3_rerun.md` §4 and §5 | `docs/dec_13/r5_3_rerun.md`, `docs/dec_13/r5_3_rerun/` |
| C0–C4 (staging run, 2026-12-15) | Stage 4: every box passes only with the `_cfg` grant workaround; as shipped C4.1 fails (F2). Phone placement and two-device not run | `docs/nov_30/stage_4_status.md`, "Stage 4 gate on staging"; `stage_4_gate/` |
| C5 (staging run, 2026-12-15) | Stage 5: offers, viewings, reveal, safety, digest, saved-search alert pass; real-time chat fails on the CSP (F3); push and two devices not run | `stage_5_status.md`; `stage_5_gate/` |
| C6 (staging run, 2026-12-15) | Stage 6: the three consoles work; axe clean on public pages; Lighthouse, member-page axe, phone parity, Amharic sign-off not run; suspension propagation not testable (no Upstash on staging); 410 delay and soft 404 found (F4) | `stage_6_status.md`; `stage_6_gate/` |

---

## Part D. Load test and replica sizing (R5.4, AUD-015)

Files: `infra/load/*` (the S7.2 scripts; R5.4 added `API_BASE` as a comma list, one origin per replica, and the free-text scenario `FREE_TEXT=1`), `infra/docker-compose.prod.yml` (the replica count, changed only after the decision in D.9), `docs/nov_30/stage_7_status.md` (the numbers).

### D.0 What this measures, and what it cannot

- **What `apps/api` does per replica.** One Node process is CPU-bound at about 40 sends a second (S7.2 finding 5). The question is how much two replicas add, and whether the S7.2 targets hold: **p95 search < 400 ms, p95 send < 250 ms, the app feed at 50/s with p95 < 200 ms and no failures (dec-8 M9), 2,000 SSE connections held.**
- **It runs on the shared VPS** (A.1), so the absolute numbers are a lower bound for a quiet machine and a rough match for production's machine only if the cores are free. Record `nproc`, the load average and each container's CPU next to every result; D.3's helper does. Postgres here is staging's (256 MB `shared_buffers`, 50 connections), far smaller than production's, so **a database-bound number is pessimistic and an API-CPU number is the useful one.**
- **It bypasses Traefik.** k6 and the SSE soak run in containers on the staging network and call each replica by name (`gezalink-staging-api-1:4000`, `-2`). Through Traefik every simulated person would arrive from one address and the per-IP backstop (300 a minute) would answer 429 (`infra/load/README.md`). Traefik's round robin between two containers of one service is what production gets; it is not under test.
- **It needs a fixture, not the rehearsal data.** `infra/load/seed-load.sql` writes 50,000 listings, 7,000 fake people and 1,000,000 events. It must never touch the R5.2 database (the anonymized production copy: its dump was shredded in B.3, so it cannot be rebuilt, and R5.3's evidence is on it). pgBouncer serves only the database named `gezalink`, so D.2 **renames the rehearsal database aside, builds the load database under the name `gezalink`, and D.7 swaps them back.** Both renames are instant and need no copy; D.2 still takes a dump first.
- **Quiet host.** Production holds test data only (owner, 2026-12-14) but the load test can still slow it. Run when nobody uses production, and record its health before and after (D.1).

### D.1 Before you start

- [ ] Nobody is using production or staging; the portal, the scheduler and `api` of staging may be stopped for an hour (D.2 stops them).
- [ ] On the VPS: `nproc; free -h | head -2; df -h /var/lib/docker | tail -1` (about 6 GB memory free, 10 GB disk free). Paste the three lines.
- [ ] The staging checkout is at the release candidate **plus the commit that carries R5.4's `infra/load` changes** (the scripts below read `API_BASE` as a list). `git -C /opt/gezalink-staging log -1 --oneline` and `git status --short` (empty).
- [ ] Production baseline (the three commands of A.4 step 0). Paste the output; D.7 repeats it.
- [ ] Images: `docker pull grafana/k6:latest && docker pull node:22-alpine && docker run --rm grafana/k6:latest version` (paste the k6 version).

### D.2 Swap in the load database (staging only)

On the VPS, in `/opt/gezalink-staging`. `DC` as in A.4; check `echo "$DC"` says `-p gezalink-staging`.

```bash
cd /opt/gezalink-staging
export DC="docker compose -p gezalink-staging -f infra/docker-compose.prod.yml -f infra/docker-compose.staging.override.yml"
export NET=gezalink-staging_default
PGS="docker exec -i gezalink-staging-postgres-1 psql -U postgres -X -q --no-psqlrc -v ON_ERROR_STOP=1"

# 1. stop everything that holds a connection to the database (postgres, redis and mailpit stay up)
$DC stop portal scheduler api pgbouncer
$PGS -d postgres -Atc "select datname || ' backends=' || numbackends from pg_stat_database where datname like 'gezalink%'"   # gezalink backends=0

# 2. a safety copy of the rehearsal database (anonymized data; 600; shredded in D.7)
docker exec gezalink-staging-postgres-1 pg_dump -U postgres -d gezalink -Fc -f /tmp/before-load.dump
docker cp gezalink-staging-postgres-1:/tmp/before-load.dump ~/before-load.dump && docker exec gezalink-staging-postgres-1 rm /tmp/before-load.dump
chmod 600 ~/before-load.dump && ls -l ~/before-load.dump && sha256sum ~/before-load.dump

# 3. rename it aside and make an empty `gezalink`
$PGS -d postgres -c "ALTER DATABASE gezalink RENAME TO gezalink_rehearsal" -c "CREATE DATABASE gezalink"
$PGS -d postgres -Atc "select datname from pg_database where datname like 'gezalink%' order by 1"    # gezalink, gezalink_rehearsal

# 4. roles and the auth shim, as A.4 step 5 (both files are idempotent)
PG="docker exec -i gezalink-staging-postgres-1 psql -U postgres -d gezalink -X -q --no-psqlrc -v ON_ERROR_STOP=1"
{ printf "\\\\set app_password '%s'\n" "$(cat infra/secrets/gezalink_app_password)"; cat infra/postgres/selfhost/00-roles.sql; } | $PG -f -
$PG -f - < infra/postgres/ci/roles.sql
$PG -Atc "select count(*) from information_schema.tables where table_schema='public'"      # 0
```

The migrations run from your workstation over the tunnel, as A.4 step 5 (the database name is `gezalink` again; port 55434 is staging):

```bash
# workstation, terminal 1 (leave open)
ssh -N -L 55434:127.0.0.1:55434 <user>@161.97.86.152
# workstation, terminal 2, repo root at the same commit
PGPW="$(ssh <user>@161.97.86.152 'cat /opt/gezalink-staging/infra/secrets/pg_password')"
export DIRECT_URL="postgres://postgres:${PGPW}@localhost:55434/gezalink"; export DATABASE_URL="$DIRECT_URL"
echo "$DIRECT_URL" | sed 's/:[^:@]*@/:***@/'                       # must say localhost:55434
pnpm --filter @Gezalink/database db:migrate:deploy && pnpm --filter @Gezalink/database exec prisma migrate status
unset DIRECT_URL DATABASE_URL PGPW
```

Back on the VPS, the fixture (about 2 minutes) and the first start with **one** replica:

```bash
time $PG -f - < infra/load/seed-load.sql
$PG -Atc "select (select count(*) from listings) || ' listings, ' || (select count(*) from conversations) || ' threads, ' || (select count(*) from ba_session) || ' sessions'"   # 50000, 2000, 7000
$PG -c "ANALYZE"
$DC up -d pgbouncer
$DC up -d --no-deps --force-recreate --scale api=1 api
sleep 40; docker ps --filter name=gezalink-staging-api --format '{{.Names}} {{.Status}}'      # gezalink-staging-api-1 ... (healthy)
docker exec gezalink-staging-api-1 wget -qO- --header 'Authorization: Bearer load-seeker-1' http://127.0.0.1:4000/v1/conversations | head -c 200; echo   # JSON, not 401
```

If the last line is a 401 or an error, stop and paste it: the fixture's bearer sessions and `NODE_ENV=production` are untested together (S7.2 ran in development mode).

### D.3 The helpers, then the matrix

Paste this block once into the VPS shell (it only defines functions; it runs nothing):

```bash
export OUT=~/r54-$(date -u +%Y%m%dT%H%M%SZ); mkdir -p "$OUT" && chmod 777 "$OUT"; echo "$OUT"
sample_start() {   # sample_start <label>: CPU and memory of staging's api/postgres/pgbouncer/redis every few seconds, and vmstat
  ( while :; do date -u +%T; docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' | grep -E 'gezalink-staging-(api|postgres|pgbouncer|redis)'; sleep 3; done ) > "$OUT/$1.stats" 2>&1 & echo $! > "$OUT/$1.pid1"
  vmstat 5 > "$OUT/$1.vmstat" 2>&1 & echo $! > "$OUT/$1.pid2"
}
sample_stop() {    # sample_stop <label>: stop them and print the busiest 5 s of every api replica
  kill "$(cat "$OUT/$1.pid1")" "$(cat "$OUT/$1.pid2")" 2>/dev/null
  for n in $(seq 1 "$REPLICAS"); do printf 'peak cpu gezalink-staging-api-%s: ' "$n"; grep "^gezalink-staging-api-$n " "$OUT/$1.stats" | sed 's/.*cpu=\([0-9.]*\)%.*/\1/' | sort -n | tail -1; done
  echo "load average: $(cut -d' ' -f1-3 /proc/loadavg)   (cores: $(nproc))"
}
k6run() {          # k6run <label> <script> [-e KEY=VAL ...]
  local label=$1 script=$2; shift 2
  sample_start "$label"
  docker run --rm --network "$NET" -v "$PWD/infra/load:/load:ro" -v "$OUT:/out" grafana/k6:latest run \
    --summary-export="/out/$label.json" -e API_BASE="$API_BASE" "$@" "/load/$script" > "$OUT/$label.txt" 2>&1
  sample_stop "$label"; echo "=== $label"; sed -n '/THRESHOLDS/,$p' "$OUT/$label.txt" | grep -vE '^\s*$'; sleep 30
}
sse() {            # sse <label> [-e KEY=VAL ...]   (2,000 connections held 90 s, a probe every 3 s from 20 people)
  local label=$1; shift
  sample_start "$label"
  docker run --rm --network "$NET" -v "$PWD/infra/load:/load:ro" -e API_BASE="$API_BASE" -e CONNECTIONS=2000 -e HOLD_S=90 "$@" node:22-alpine node /load/sse-soak.mjs | tee "$OUT/$label.json"
  sample_stop "$label"; sleep 30
}
```

**The matrix.** Run it once with `REPLICAS=1`, then (D.4) once with `REPLICAS=2`. Wait for the prompt between lines; the whole matrix takes about 25 minutes. Each run prints its thresholds, the p95 lines, the failure rate and the peak CPU of every replica; **paste the whole output of the block.**

First, for one replica (D.4 gives the two-replica line to use instead):

```bash
export REPLICAS=1 API_BASE=http://gezalink-staging-api-1:4000
```

Then the matrix itself, identical for both:

```bash
LBL=r$REPLICAS
k6run $LBL-warm            search.js         -e RATE=20 -e DURATION=20s                      # warm-up, ignore
k6run $LBL-feed-paged      search.js         -e RATE=50 -e DURATION=60s                      # the app's feed, 50 rows, target p95 < 200 ms at 50/s, 0 failed
k6run $LBL-feed-legacy-10  search.js         -e FEED_LEGACY=1 -e RATE=10 -e DURATION=45s     # installed builds: 1,000 rows
k6run $LBL-feed-legacy-20  search.js         -e FEED_LEGACY=1 -e RATE=20 -e DURATION=45s
k6run $LBL-detail          listing-detail.js -e RATE=50 -e DURATION=60s                      # 100 requests a second
k6run $LBL-send-20         message-send.js   -e RATE=20 -e DURATION=60s                      # 20 sends + 10 inbox reads a second, target send p95 < 250 ms
k6run $LBL-send-40         message-send.js   -e RATE=40 -e DURATION=60s                      # the load a single process could not carry
k6run $LBL-freetext-5      search.js         -e FREE_TEXT=1 -e RATE=2 -e RATE_Q=5  -e DURATION=60s   # R8.1: free-text `q`, reported, not a gate
k6run $LBL-freetext-15     search.js         -e FREE_TEXT=1 -e RATE=2 -e RATE_Q=15 -e DURATION=45s
sse $LBL-sse                                                                                  # 2,000 held, delivery latency, probes lost
( k6run $LBL-sse-send message-send.js -e RATE=20 -e DURATION=150s > "$OUT/$LBL-sse-send.out" 2>&1 & ); sleep 25; sse $LBL-sse-under-send; sleep 45; cat "$OUT/$LBL-sse-send.out"
```

(In the last line the sends start first and the soak ramps in underneath them; it reproduces S7.2's "2,000 SSE connections held, with send load". The sampler of the send run and of the soak share the host, so read the CPU of that pair as one.)

Optional, if you want the portal's own search page too (a web search of the same fixture; the portal does not use `api`, so run it once, with either replica count): `$DC up -d --no-deps portal`, wait for healthy, then `k6run web search.js -e RATE=20 -e DURATION=60s -e FREE_TEXT=1 -e RATE_Q=5 -e PORTAL_BASE=http://gezalink-staging-portal-1:3000` (and the same `PORTAL_BASE` on `listing-detail.js` for the cached listing page). Stop it again (`$DC stop portal`) before the 2-replica runs.

### D.4 Between the runs, one replica to two

```bash
$DC up -d --no-deps --force-recreate --scale api=2 api
sleep 45; docker ps --filter name=gezalink-staging-api --format '{{.Names}} {{.Status}}'      # -1 and -2, both (healthy)
getent hosts gezalink-staging-api-1 gezalink-staging-api-2 2>/dev/null || true
export REPLICAS=2 API_BASE=http://gezalink-staging-api-1:4000,http://gezalink-staging-api-2:4000
```

Then run the **matrix block of D.3 again** (`LBL=r$REPLICAS` makes the labels `r2-...`). The scripts walk the two origins per call; `sse-soak.mjs` streams from one replica and sends through the other, so **every SSE probe in the 2-replica run crosses replicas** (`cross_replica_probes: true` in its output). `delivery_ms`, `probe_lost: 0` and `held_at_end: 2000` are the delivery check.

### D.4b The capacity ladder (added after the first matrix)

The first matrix put both replica counts far past the point where this host can serve at target (the host's 4 vCPUs are shared by `api`, Postgres and k6, and Postgres alone took up to 1.5 cores). So the matrix says "missed" but not "how much can be carried". The ladder runs lower rates, one at a time, for the same `REPLICAS` as the matrix, and reads off the highest rate whose p95 meets the target with under 1 % failures:

```bash
LBL=l$REPLICAS
k6run $LBL-feed-10   search.js         -e RATE=10 -e DURATION=45s
k6run $LBL-feed-20   search.js         -e RATE=20 -e DURATION=45s
k6run $LBL-feed-30   search.js         -e RATE=30 -e DURATION=45s
k6run $LBL-detail-10 listing-detail.js -e RATE=10 -e DURATION=45s    # 20 requests a second
k6run $LBL-detail-20 listing-detail.js -e RATE=20 -e DURATION=45s
k6run $LBL-send-5    message-send.js   -e RATE=5  -e DURATION=45s
k6run $LBL-send-10   message-send.js   -e RATE=10 -e DURATION=45s
```

### D.5 With two replicas: SSE delivery and push suppression (R5.4 step 2)

Presence (`realtime/presence.ts`) is in memory, per replica, by design: a person with the thread open on replica 1 is "present" only to jobs that run on replica 1. The `message.push` job runs on whichever replica the scheduler's `POST /internal/jobs/drain` reaches. This check proves both outcomes. Staging cannot send a push (no tokens, Expo blackholed), so the evidence is the claim column `conversation_participants.last_push_at`: the job sets it only when it decides to push (`present` returns first), and it stays NULL when the push is suppressed.

```bash
# the thread of seeker 1, and its lister (the recipient whose presence matters)
PG="docker exec -i gezalink-staging-postgres-1 psql -U postgres -d gezalink -X -q --no-psqlrc -v ON_ERROR_STOP=1"
T=00000000-0000-4000-b000-000000000001
LID=$($PG -Atc "select lister_id from conversations where id='$T'"); LTOK=load-lister-$((10#${LID##*-})); echo "$LID $LTOK"
$PG -c "delete from public.job_outbox"          # the load runs queued thousands of pushes; start from an empty outbox (the load database only)
send()  { docker exec "gezalink-staging-api-$1" wget -qO- --header 'Authorization: Bearer load-seeker-1' --header 'Content-Type: application/json' \
            --post-data "{\"body\":\"presence check $(date +%s)\",\"client_id\":\"$(cat /proc/sys/kernel/random/uuid)\"}" "http://127.0.0.1:4000/v1/conversations/$T/messages" | head -c 120; echo; }
drain() { docker exec "gezalink-staging-api-$1" sh -c 'wget -qO- --header "x-cron-secret: $CRON_SECRET" --header "Content-Type: application/json" --post-data "{}" "http://127.0.0.1:4000/internal/jobs/drain?kinds=message.push"'; echo; }
claim() { $PG -Atc "select case when last_push_at is null then 'last_push_at IS NULL (push suppressed)' else 'last_push_at SET (push would be sent)' end from conversation_participants where conversation_id='$T' and profile_id='$LID'"; }
reset() { $PG -c "update conversation_participants set last_push_at = null where conversation_id='$T' and profile_id='$LID'"; }

# the lister opens the thread on replica 1 (a held SSE stream, 150 s)
docker exec -d gezalink-staging-api-1 sh -c "timeout 150 wget -qO- --header 'Authorization: Bearer $LTOK' 'http://127.0.0.1:4000/v1/events?topics=conversation:$T' > /tmp/lister-sse.log 2>&1"
sleep 5

echo "--- A. seeker sends through replica 2; the job runs on replica 1 (where the lister is present)"
reset; send 2; sleep 2; docker exec gezalink-staging-api-1 cat /tmp/lister-sse.log | grep -c '^event: conversation'     # >= 1: delivered across replicas
drain 1; claim                                                                                                        # expect: suppressed

echo "--- B. the same, but the job runs on replica 2 (the lister is not present there)"
reset; send 2; sleep 2; drain 2; claim                                                                                # expect: SET, the documented extra push

echo "--- C. control: replica 1 again"
reset; send 1; sleep 2; drain 1; claim                                                                                # expect: suppressed
docker exec gezalink-staging-api-1 pkill wget 2>/dev/null; true
```

Paste the whole output. A is the delivery proof (the event written through replica 2 arrives on replica 1's stream) and the suppression proof; B is the by-design miss; the scheduler's real drain alternates, so with two replicas about half of the "present" cases still push.

### D.6 What to paste back

1. D.1's four outputs, and D.2's last lines (counts, `migrate status`, the first health line).
2. The full output of the matrix with `REPLICAS=1`, then with `REPLICAS=2`, and D.5's output. If a run stops or a number looks wrong, paste what you have and say so; do not rerun to improve a number without saying it was rerun.
3. `ls -l "$OUT"`. The raw files (`*.txt` k6 output, `*.json` summaries, `*.stats`, `*.vmstat`) hold no personal data (container names, fixture ids and CPU samples only); if the agent asks for them, copy them to your workstation with `scp -r` and put them in `docs/dec_13/load/` for the commit.
4. `docker ps --filter name=gezalink-prod --format '{{.Names}} {{.Status}}'` and the two production `curl`s from A.4 step 0, after the last run.

### D.7 Put staging back (the same session)

```bash
$DC stop api pgbouncer portal; $DC rm -f api                    # the replicas of the load test (staging's only)
$PGS -d postgres -Atc "select datname || ' backends=' || numbackends from pg_stat_database where datname like 'gezalink%'"   # gezalink backends=0
$PGS -d postgres -c "ALTER DATABASE gezalink RENAME TO gezalink_load" -c "ALTER DATABASE gezalink_rehearsal RENAME TO gezalink"
$DC up -d
sleep 45; $DC ps
docker exec gezalink-staging-postgres-1 psql -U postgres -d gezalink -Atc "select count(*) from public.listings; select count(*) from public.ba_session where \"userId\" in (select id from public.ba_user where email like 'load-%')"   # the rehearsal's listing count (not 50,000); 0
curl -fsS -o /dev/null -w 'staging api %{http_code}\n' https://api.staging.gezalink.et/ready
shred -u ~/before-load.dump                                       # only after the two checks above
```

`gezalink_load` stays (a rerun is `ALTER DATABASE` twice, D.2 steps 1 and 3 only); drop it with `DROP DATABASE gezalink_load` when the numbers are accepted. Then paste the production check once more (D.1's baseline commands).

### D.8 Evidence and results

Run on 2026-12-15 (matrix, ladder, D.5) and restored the same session (D.7). The agent ran it over ssh on the owner's delegation. Raw files: `docs/dec_13/load/20261215/{1-replica,2-replicas}/` (k6 text and JSON summaries, `*.stats` CPU samples, the SSE soak JSON, `d5-push-suppression.txt`). The numbers and their reading: `docs/nov_30/stage_7_status.md`, "R5.4 (dec-13)".

| Item | Result | Evidence |
|---|---|---|
| (tree) the scripts accept `API_BASE` lists, free-text scenario | worked as written on k6 v2.4.0 and Node 22 | `infra/load/` |
| D.1 host | 4 vCPU, 7.8 GB, load average about 5 and CPU 88 % idle before; production and staging healthy; nothing else of ours running | `stage_7_status.md` |
| D.2 swap | rehearsal dump taken (2,038 entries, restored-checkable, shredded after D.7), `gezalink` renamed to `gezalink_rehearsal`, 30 migrations applied, fixture loaded in 68 s (50,000 listings, 2,000 threads, 7,000 sessions), smoke 200 | |
| 1 replica matrix and ladder | every S7.2 send and detail target missed; feed met at 10/s | `1-replica/` |
| 2 replica matrix and ladder | same targets missed; feed met up to 20/s; overload failures 2x to 7x lower; SSE holds 2,000 under send load | `2-replicas/` |
| SSE across replicas, push suppression (D.5) | A: event written through replica 2 arrived on replica 1's stream, drain on 1: `last_push_at IS NULL` (suppressed). B: drain on 2: SET (push would be sent). C: control: suppressed. As designed. | `2-replicas/d5-push-suppression.txt` |
| D.7 restore | `gezalink` is the rehearsal database again (63 listings, 0 load users); `gezalink_load` kept for a rerun; the first `up -d` started two replicas from the committed compose file (both healthy, Traefik 31 / 30, scheduler resolves the two); production unchanged | |

Two things the first version of this runbook got wrong, fixed here: the compose project's replica numbering (scaling down with `--force-recreate` can leave `-2` and remove `-1`; use `$DC rm -sf api` then `up -d --scale api=1`), and D.4b's ladder, added after the matrix showed both counts past the point of meeting any target.

### D.9 Sizing and the decision

**Production runs two `api` replicas** (`infra/docker-compose.prod.yml`: `deploy: replicas: ${API_REPLICAS:-2}`). Taken by the agent on the owner's delegation (2026-12-16, "choose the correct and better options"). The reasons, and why it is an availability decision and not a throughput promise, are in `stage_7_status.md`: the 4-vCPU host is the limit, the S7.2 send and detail targets are missed on it at one and at two replicas, and the launch goes ahead with the measured numbers (feed about 20 a second, SSE 2,000, single-digit sends a second at target).

**R5.6 hand-offs.**
- The production `up -d` creates the second replica from the file; no extra flag. Check afterwards: `docker ps --filter name=gezalink-prod-api` shows `-1` and `-2` healthy, and `docker exec gezalink-prod-scheduler-1 getent ahostsv4 api` lists the two.
- Memory: about 300 MB more; the host had 2.7 GB available at the time of the run.
- `API_REPLICAS=1` in `infra/.env` is the one-line rollback.
- The standalone nginx edge (not used on this host) must be reloaded after `api` is recreated.
- Run the Part D scripts against production's own read endpoints only, off-peak, after the release; never the fixture.

---

## Part E. Recovery drill and alerting (R5.5, AUD-018)

Files: `infra/scripts/restore-drill.sh` (R5.5 changed it: `--port`, the dump's age, the fetch time, and it no longer leaves a data volume behind), `docs/ops/backups.md` (the drill log, RTO, RPO), `infra/env/scheduler.env` (`ALERT_WEBHOOK_URL`, gitignored, **you set it on each server and never paste it**).

### E.0 What this proves, and one thing it cannot

- **The restore.** The newest nightly dump of production, taken from R2, is restored on the staging host into a throwaway `postgres:17` container (removed on exit) and checked the way the apps use the database (the v2 security model: owners and grants kept, row security, the doors, the S7.1 revokes, a read as `anon` and as `authenticated`). **The staging database is not touched**: it holds the R5.2 and R5.3 evidence and cannot be rebuilt (B.3). "Into staging" means on the staging host, in a disposable database.
- **The alert path.** A stale job reaches a human through `ALERT_WEBHOOK_URL`, and its recovery follows.
- **What the plan's wording cannot do: "stop the staging scheduler past `maxGapMinutes`, receive the alert".** The scheduler is the process that runs the jobs **and** the one that polls `/internal/cron/health` and posts the alert (`apps/scheduler/src/index.ts`). With it stopped, the job really goes stale but nobody looks, so **no alert is sent while it is down.** E.5 therefore stops it, lets the jobs go stale, and starts it at a chosen minute so that its first health poll sees them stale (the alert), and its next poll sees them run again (the recovery). That proves delivery and the recovery message. It does **not** prove that a dead scheduler is noticed while it is dead: that is not covered by anything today (recorded as a finding in `deviations.md`, R5.5). E.6 (optional, ten minutes) covers the case that is covered: the API being down.
- **The alert text carries no environment name** (`[gezalink cron] boost-expiry stale: ...`). Use a **different webhook (channel) for staging and for production**, or a staging alert will read as a production one.

### E.1 Before you start

- [ ] R5.1 is done (staging is up) and nobody is using staging for R5.3 or R5.4 at the moment: E.5 stops its scheduler for half an hour, and E.6 stops its API for ten minutes.
- [ ] Two incoming webhooks that accept `POST {"text": "..."}` (Slack, Mattermost or Discord-style, S7.2): one channel for staging, one for production. You will paste neither URL anywhere.
- [ ] On the staging host: `rclone` (`command -v rclone || sudo apt-get install -y rclone`), `df -h /var/lib/docker | tail -1` shows at least 2 GB free (the dump is small, 1.3 MB on 2026-12-15, but the image and scratch space are not), and `ss -ltn | grep -E ':55436\b'` prints nothing (the drill's port; staging's own Postgres holds 55434).
- [ ] The staging checkout carries this phase's `restore-drill.sh` (the commit of R5.5's runbook): `git -C /opt/gezalink-staging fetch origin && git -C /opt/gezalink-staging checkout --detach <that commit>`, or copy the one file over. `bash -n infra/scripts/restore-drill.sh && echo ok`.
- [ ] The production baseline (the three commands of A.4 step 0). Paste the output now and again at the end (E.7).

### E.2 What production's backup is, before drilling it (read only; you run it on the VPS)

The drill is only as good as what it restores, and two facts decide that: that the nightly really lands in R2 and is the whole-database dump of S7.2 (`archive_v1` included), not the older two-schema one. Paste all of it.

```bash
# the service is up, and which script it runs (the S7.2 one dumps the whole database: a plain `pg_dump -Fc "$BACKUP_DATABASE_URL"`)
docker ps --filter name=gezalink-prod-backup --format '{{.Names}} {{.Status}}'
docker exec gezalink-prod-backup-1 grep -n 'pg_dump' /usr/local/bin/backup-full.sh
docker logs --since 72h gezalink-prod-backup-1 2>&1 | grep -E 'backup-full|failed' | tail -12

# does production have archive_v1 (the S2.6 archive)?
docker exec gezalink-prod-postgres-1 psql -U postgres -d gezalink -At -c "select to_regnamespace('archive_v1') is not null"

# R2: what is there. The values go into this shell only (never echoed, never written); unset at the end of E.4.
set -a; . <(grep -E '^(RCLONE_CONFIG_R2_|R2_BACKUP_BUCKET)' /opt/gezalink-deploy/infra/env/backup.env); set +a
rclone lsl "r2:$R2_BACKUP_BUCKET/daily/"
rclone lsl "r2:$R2_BACKUP_BUCKET/weekly/" 2>&1 | tail -3
rclone lsl "r2:$R2_BACKUP_BUCKET/wal/" | sort -k2,3 | tail -3        # the newest WAL segments and their times
date -u +'now (UTC): %F %T'
```

A `pg_dump` line that names `-n public -n auth` (or any schema list) means production still runs the old backup and `archive_v1` is **not** in the nightly: say so, it becomes a finding and R5.6's pre-deploy dump (W2, a full `pg_dump -Fc`) is the only complete copy until the new image is deployed.

### E.3 The drill (staging host, the shell of E.2 still open)

```bash
cd /opt/gezalink-staging
docker volume ls -q | wc -l                  # take the number before the drill
time infra/scripts/restore-drill.sh --port 55436 2>&1 | tee ~/restore-drill-$(date -u +%Y%m%dT%H%MZ).log
echo "exit=${PIPESTATUS[0]}"
```

**If E.2 shows there is no nightly (as on 2026-12-16), drill an on-demand dump instead** (read only on production): `docker exec gezalink-prod-postgres-1 pg_dump -U postgres -Fc gezalink > /root/r55/prod.dump` (directory mode 700), then `infra/scripts/restore-drill.sh --dump /root/r55/prod.dump --port 55436`, and `shred -u` the dump afterwards. That proves the restore, not the backup job.

It fetches the newest `daily/` object (its R2 time is printed), restores with `pg_restore -j 4`, runs the structural checks, prints the table and row totals, then the **measured RTO** (fetch, `pg_restore`, total) and the **dump's age**. Exit 0 and no `FAIL` is a pass. Only the five expected `auth`-shim errors are tolerated (B.3 lists them); any other `pg_restore` error stops the script, paste it.

Then, in the same shell:

```bash
# the totals the restored copy should be near (the difference is what was written after the dump; production holds test data only)
docker exec -i gezalink-prod-postgres-1 psql -U postgres -d gezalink -X -q -t -A -c "SELECT count(*) || ' tables, ' || sum((xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint) || ' rows' FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND n.nspname IN ('public', 'archive_v1')"
# nothing left behind
docker ps -a --filter name=gezalink-restore-drill --format '{{.Names}}'     # prints nothing
docker volume ls -q | wc -l                                                  # the same number as before the drill 
```

### E.4 Close the R2 shell

```bash
unset RCLONE_CONFIG_R2_TYPE RCLONE_CONFIG_R2_PROVIDER RCLONE_CONFIG_R2_ACCESS_KEY_ID RCLONE_CONFIG_R2_SECRET_ACCESS_KEY RCLONE_CONFIG_R2_ENDPOINT RCLONE_CONFIG_R2_ACL R2_BACKUP_BUCKET
env | grep -c -E 'RCLONE_CONFIG_R2|R2_BACKUP' || true       # 0
```

If the drill must be repeated, open the E.2 shell block again. If you would rather not use production's R2 credentials from the staging host, make a read-only R2 token for the backup bucket in the Cloudflare dashboard, use it for E.3 and delete it afterwards; say which you did.

**What goes into the RTO and the RPO** (written into `docs/ops/backups.md` when you report):

- **RTO observed** = the drill's total (fetch + `pg_restore` + checks) **plus** the steps of "A real restore, in order" that the drill does not run: stopping the apps and starting them again with a health check. The second part is not measured here; I take it from B.10's W6 (5 to 10 minutes to start and smoke) and label it **estimate**. Human time to reach the host and decide is not counted.
- **RPO observed** = the dump's age at the moment you would have restored it (the drill prints it: the nightly runs at 02:00 UTC, so up to about 24 hours), and for the WAL the age of the newest object in `wal/` (E.2). **Replaying the WAL for a point-in-time restore is not scripted and was not tested**, so the RPO claimed is the dump's, not the WAL's.

### E.5 The alert test on staging

`$DC` as in A.4 (`echo "$DC"` must say `-p gezalink-staging`). Everything runs on the staging host.

**1. The webhook accepts the message** (no secret printed):

```bash
cd /opt/gezalink-staging
WH="$(grep -E '^ALERT_WEBHOOK_URL=' infra/env/scheduler.env | cut -d= -f2-)"; test -n "$WH" && echo "webhook is set" || echo "SET IT FIRST: edit infra/env/scheduler.env by hand"
curl -fsS -o /dev/null -w 'webhook http %{http_code}\n' -X POST -H 'content-type: application/json' -d '{"text":"[gezalink STAGING] R5.5 webhook test"}' "$WH"; unset WH
```

A 2xx and the test message in the **staging** channel. Edit the file first if the variable is not there (`ALERT_WEBHOOK_URL=<staging webhook>`, mode 600, never committed).

**2. Make the scheduler read it.** `docker compose restart` does not re-read `env_file`; recreate the container:

```bash
$DC up -d --force-recreate scheduler
sleep 5; $DC logs --tail 5 scheduler | grep 'scheduler started'      # must contain "alertWebhook":"set"
$DC exec -T api sh -c 'wget -qO- --header "x-cron-secret: $CRON_SECRET" http://127.0.0.1:4000/internal/cron/health' | head -c 400; echo   # "healthy":true
```

If the report is not `healthy:true`, wait for the jobs to run (an hour at most) or paste it and say which job; do not start the test from an unhealthy state. Note the time: `date -u`.

**3. Stop the scheduler and wait 30 minutes.** The shortest `maxGapMinutes` is 20 (`boost-expiry`, `viewing-reminder`; `offer-expiry` and `notifications` 45), counted from each job's last success.

```bash
date -u +'stopped (UTC): %F %T'; $DC stop scheduler
```

At about minute 25, read the verdict by hand (this is the API side of the alert, and nobody is polling it):

```bash
$DC exec -T api sh -c 'wget -qO- --header "x-cron-secret: $CRON_SECRET" http://127.0.0.1:4000/internal/cron/health' | head -c 1500; echo
```

Expect `"healthy":false` with `boost-expiry` and `viewing-reminder` `stale` (`last_ok_at` more than 20 minutes ago). **No message has reached the channel yet: that is the gap of E.0.**

**4. Start it at the right minute.** The scheduler polls health at minutes ending in 0 (`*/10`), and `boost-expiry` runs at minutes ending in 2 and 7. If it starts in the minute ending in **8 or 9**, no `boost-expiry` run happens before the first poll, so the first poll finds it stale. Wait for the clock, then:

```bash
until [[ "$(date -u +%M)" =~ [89]$ ]]; do sleep 5; done; date -u +'started (UTC): %F %T'; $DC up -d scheduler
```

**5. The alert.** At the next minute ending in 0, within a minute or so:

```bash
sleep 120; $DC logs --since 5m scheduler | grep -E 'cron health|scheduler started'
```

Expect `"msg":"cron health alert"` lines with `"delivered":true` and the text `[gezalink cron] boost-expiry stale: no successful run since ...` (others may join: say so), and the same text **in the staging channel**. `"delivered":false` means the webhook refused or timed out: paste the line.

**6. The recovery.** `boost-expiry` runs at the minute ending in 2, and the poll at the next minute ending in 0 sees it:

```bash
sleep 600; $DC logs --since 20m scheduler | grep -E 'cron health'
```

Expect `"msg":"cron health recovered"` and `[gezalink cron] RECOVERED boost-expiry (was stale: ...)` in the channel, and for every job that alerted. If a job is still stale after its next run, paste its log.

Evidence for the phase: a screenshot of the channel showing the alert and its recovery (**crop out the webhook URL and any workspace name you do not want in the repository**), or the webhook provider's delivery log, and the five log lines above.

### E.6 Optional, ten minutes: an alert that does not need the gap (the API is down)

This is the path that works while something is dead: the scheduler stays up and cannot read the report.

```bash
date -u; $DC stop api
sleep 660          # one health poll falls inside this, then:
$DC logs --since 12m scheduler | grep -E 'cron health'      # "cron-health unreachable: ..." with "delivered":true
$DC up -d api; sleep 660
$DC logs --since 12m scheduler | grep -E 'cron health'      # RECOVERED cron-health
```

### E.7 Production

- [ ] `ALERT_WEBHOOK_URL=<production webhook>` in `/opt/gezalink-deploy/infra/env/scheduler.env` (by hand, mode 600).
- [ ] Is production's scheduler already the S7.2 code? `docker logs gezalink-prod-scheduler-1 2>&1 | grep 'scheduler started' | tail -1`: a line with an `alertWebhook` field means yes. **If yes**, make it read the variable at a moment you choose (it runs the crons; a few seconds without it is harmless): `docker compose -p gezalink-prod -f docker-compose.prod.yml -f docker-compose.traefik.override.yml up -d --force-recreate scheduler` from `/opt/gezalink-deploy/infra`, and the line then says `"alertWebhook":"set"`. **If no**, the variable waits for R5.6's deploy (W8 starts the scheduler); R5.6's post-deploy checks then read the same line.
- [ ] From the production host, the one test post (E.5 step 1, with the production file and the text `[gezalink PRODUCTION] R5.5 webhook test`): a 2xx and the message in the **production** channel.
- [ ] The production baseline again (E.1), after the drill.

### E.8 What to paste back, and the evidence

1. E.2's output, whole (no secret is in it), and E.1's two baselines.
2. E.3's whole output (the `.log` file's content), `exit=`, the production totals, and the three "nothing left behind" lines.
3. E.5: the timestamps of the stop and the start, the by-hand health read at minute 25, the log lines of steps 5 and 6, and the screenshot or delivery log. E.6 if you ran it. E.7's ticks.

| Item | Result | Evidence |
|---|---|---|
| (tree) `restore-drill.sh`: `--port`, dump age, fetch time, no leftover volume, role regex | the first three tested locally with a stub `rclone` and a junk dump (newest name chosen, port refusal, no container or volume left); **the role regex was found broken by the first real run** (it missed `archive_reader`, as B.3 had found by hand) and fixed; the second run passes | `infra/scripts/restore-drill.sh`, `dr/restore-drill.log` |
| E.2 production backup facts | **no backup service on production**, no `backup.env`, no R2 bucket `gezalink-backups` (created empty on 2026-12-16), WAL archive 49.2 GB and growing 4.6 GB a day, 20 GB free | E.9, `docs/ops/backups.md` |
| E.3 restore drill | PASS on a fresh `pg_dump` of production (not the nightly: there is none). 27 s total, `pg_restore` 11 s, 14 checks ok, 130 tables and 4,775 rows equal to production's, nothing left behind | `dr/restore-drill.log` |
| E.5 one alert and its recovery | stop 06:03:39, by-hand read at 06:28:40 (`boost-expiry` and `viewing-reminder` stale), start 06:38:03; alerts for `boost-expiry`, `offer-expiry` and `viewing-reminder` delivered 06:40:00; **recoveries delivered 07:40:02** for those three and for `cron-health`, after four polls had failed on the `held_since` bug (E.9) | `dr/alert-test.out`, `dr/webhook-deliveries.log` (the stand-in receiver's log, `dr/webhook-receiver.js`) |
| E.6 API-down alert | run, **not proven**: the API was stopped 06:50:43 to 07:03:47, but `cron-health` was already in the `unreachable` state from the HTTP 500 of 06:50:01, so no new alert was due (the same state repeats once every 6 hours) | `dr/alert-test.out` |
| E.7 production webhook | **not done**: no real webhook exists (`ALERT_WEBHOOK_URL` is unset on both servers). Production's scheduler already runs the S7.2 code (`scheduler started` carries `alertWebhook`, value `unset`), so the variable takes effect when it is set and the container recreated | |
| RTO and RPO written into `docs/ops/backups.md` | done | `docs/ops/backups.md`, "Recovery objectives" |

### E.9 Run record, and what must be decided before R5.6

**What was done differently from E.1 to E.7.** The agent ran the steps. Nobody had set a webhook, so staging's `ALERT_WEBHOOK_URL` points at `http://webhook:8080/hook`, a 20-line receiver in the container `gezalink-staging-webhook` (staging network only, 64 MB; `dr/webhook-receiver.js`) that appends every POST to a file: the delivery log stands in for the channel, so **delivery to a human is not proven**; when the owner has a real webhook, put it in `infra/env/scheduler.env` on each server and recreate the scheduler (`up -d --force-recreate scheduler`), then remove the receiver. The drill used `--dump` on a `pg_dump` taken from `gezalink-prod-postgres-1` (read only, apps running) because there is no nightly in R2; the dump was shredded afterwards, and no production credential was read or used. The check in E.5 step 3 (a 30-minute stop) and the start in the minute ending in 8 or 9 worked as designed.

**Open before R5.6 (owner decisions; none of them was changed by R5.5):**

1. **Production has no nightly backup**, so R5.6's rollback rests on the W2 pre-deploy dump alone. To turn the service on, someone with Cloudflare token rights makes an R2 API token scoped to `gezalink-backups` (object read and write); then `infra/env/backup.env` on production (copy of the example, `BACKUP_DATABASE_URL` with the Postgres password from `infra/secrets/pg_password`), `docker compose -p gezalink-prod ... up -d backup`, and a first `docker exec gezalink-prod-backup-1 backup-full.sh`. (The agent was not allowed to reuse production's application R2 key for this, and the Cloudflare connection cannot create tokens.) Then repeat E.3 against the R2 object: that is the drill the plan asked for.
2. **The WAL archive will fill the disk in about four days** (E.9 numbers in `docs/ops/backups.md`). It is useless without a base backup. Prune it (the segments are copies; Postgres does not read them again) and either set `archive_mode = off` in the R5.6 window or make the backup service prune what it ships; starting the backup service first would upload 49 GB.
3. **`GET /internal/cron/health` returns 500 while a job holds its lock** (production runs it): false "unreachable" alerts at about four polls in five and a late recovery. A small `apps/api` fix with a test; not in R5.5's files.
4. **A real webhook**, one per environment (E.0), and nothing yet watches a dead scheduler (E.0).


---

## Part F. R5.6 execution log (production window)

**Authorisation.** 2026-12-17, in chat: "I accept the open gates, authorize R5.6", after `docs/dec_13/r5_3_consolidated_report.md`. The gates the owner accepted as open are the ones that report lists as NOT PASSED, NOT RUN, OPEN or NOT MET (F3 web latency, push on a device, Amharic sign-off, the Upstash checks, the production `_cfg` read-only query, disk below the 20% preference) plus the deferred items. R5.3 stays `Dec13-Blocked`. Release commit `RC` = `40c74f8dde4f21246370fc13624068603993471a` (the code equals `4f34bbb`; `40c74f8` is the empty start commit).

**P1 (2026-12-17 ~17:36 UTC, read only).** Production records 135 migrations. The pending set, by `comm` against the repo, is exactly the seven of Amendment 1 (`20261217100000_v2_contact_preferences` ... `20261223100000_v2_cfg_member_execute`). The checksums of the first six equal `rehearsal/20261215T083943Z-60e07fbfa/pending-checksums.txt`; the seventh is `e53b2ced0b55a86e829dee6d1bb94f25633f3363da88869e8c543b37ec9c8521` (rehearsed on staging, Amendment 1). The 135 recorded names that are not in the repo are the archived early migrations, as documented. PASS.

**P2 (2026-12-17, 17:39 to 17:52 UTC).**
- (a) Disk before the first build: **23 GB free, 85% used (15% free)**: above the 15 GB absolute minimum, below the 20% preference (accepted by the owner). Written to `/opt/gezalink-backups/df-before-build-20261217T173943Z.txt`. Disk **after** the three builds: **15.3 GB free, 90% used**. That is 0.3 GB above the minimum, so there is no further room for builds; the WAL archive adds about 4.6 GB a day.
- (b) Tags: `gezalink-prod-{api,portal,scheduler}:pre-R5.6`, recorded in `/opt/gezalink-backups/images-pre-R5.6-20261217T173943Z.txt`. Immutable IDs: api `sha256:1f1ce895f183968bff9b5226609491216b55fe05db512cf8da19ad06a3861a58`, portal `sha256:9313b6113137f712056ba60691bc9aec14a13a5f548abf7d2e12081c1c60aa5e`, scheduler `sha256:ddabbb16bb3fe6074ad06f0f7b5086f0157578c8866bbf7851fce45848705dea`. The running containers reported exactly these IDs.
- (c) Code: `git archive 40c74f8` of `apps packages infra` and the root manifests, copied into `/opt/gezalink-deploy` with `rsync -rc --backup`, excluding `infra/env`, `infra/.env*`, `infra/secrets`, no `--delete`. The 161 files it replaced are kept in `/opt/gezalink-backups/deploy-tree-pre-R5.6-20261217T173943Z/`. A second dry run showed 0 differences. The one operational change in the compose file is intended: R4.3 readiness health checks and R5.4 `replicas: ${API_REPLICAS:-2}` for api (diff read before copying).
- Build: `docker compose -p gezalink-prod -f docker-compose.prod.yml -f docker-compose.traefik.override.yml build api portal scheduler` (the scheduler's tree changed), log `/opt/gezalink-backups/r56-build-20261217.log`, about 10 minutes. New image IDs (not yet running): api `b9c58f2d6e97`, portal `4fe17ffebbac`, scheduler `163b957b4baf`. No pruning of any kind; other projects' images untouched.
- Nothing was stopped or restarted. Production still runs the `pre-R5.6` images.

**Go.** 2026-12-17, in chat, in answer to "go now, 23:00 UTC tonight, or another time?": "go now". The window ran the same evening.

**P3/P4 (19:40 to 19:41 UTC).** P3: R5.3 is `Dec13-Blocked` with the owner's accepted open gates, R5.4 and R5.5 done. Disk 15 GB free (90% used), the three running containers reported exactly the recorded `pre-R5.6` IDs, `REDIS_URL`, `EMAIL_PROVIDER`, `EMAIL_FROM` and `RESEND_API_KEY` are set in `api.env` and `portal.env` (names read, values not), and the new compose file passes `docker compose config` (its only complaint, a missing `env/backup.env`, is the `backup` service that was already in the old file and is not started). P4: `--snapshot-only` through the tunnel, exit 0; the Postgres container's address on the compose network was 172.19.0.3. Evidence: `rehearsal/production-20261217-window/p4/`. P5 (announcement): none was made; the owner chose "now".

**The window (UTC, 2026-12-17).** `T0` = 19:42:07.

| Step | Time | Result |
|---|---|---|
| W1 | 19:42:07 | stopped `scheduler`, `portal`, `api`, `pgbouncer` of `gezalink-prod` (`docker stop` by name; `redis` and `postgres` untouched). Gate: 0 other connections to `gezalink`. PASS |
| W2 | 19:42:28 | `pg_dump -Fc` inside the container, copied to `/opt/gezalink-backups/pre-release-20261217T194228Z.dump`: **1,299,203 bytes, SHA-256 `a63539f37857d845e2b627b07a36776b6c71f0f2cc4739291f32ea90ffee4a9c`, 2011 `pg_restore --list` entries** (B.2 dump: 1,266,983 bytes, 2011 entries; +2.5%). A copy off the host (the workstation, mode 600, outside the repository) has the same SHA-256. PASS |
| W3 | 19:43 | `--snapshot-only` with the apps down, `rehearsal/production-20261217-window/w3/`. PASS |
| W4 | 19:43:35 | `db:migrate:deploy` as `gezalink_owner` through the tunnel, `DIRECT_URL` inline (the root `.env` not loaded), exit 0, "All migrations have been successfully applied", the seven applied in order, about 25 s wall clock including Prisma start-up. `_prisma_migrations` 135 to 142. PASS |
| W5 | 19:45 | `--checks-only` exit 0 (no failed or half-applied migration, set comparison, 10 guard entities in `enforce`, guard graph equal to the expected one, row security, 330 `SECURITY DEFINER`-capable functions counted, S7.1 revokes, partitions, no `is_verified` column, `verify-v2-migration.sh plan` PASS). Diff W3 to W5: **only** `notification_templates` 124 to 126 and `_prisma_migrations` 135 to 142, which equals staging's `counts-changed.tsv` exactly; the fingerprints of `profiles`, `ba_user`, `listings`, `listing_media`, `sub_cities` are identical; 0 objects owned by a role other than `gezalink_owner` (330 functions, 73 tables, 42 types, 5 views, 4 sequences). Evidence `w5/` and `w5-checks/`. PASS |
| W6 | 19:45:50 to 19:46:40 | `docker compose ... up -d --no-build --no-deps` for `pgbouncer` (healthy), `api` (**two replicas**, `gezalink-prod-api-1` and `-2`, both healthy, image `b9c58f2d6e97...`), `portal` (healthy, image `4fe17ffebbac...`). `--no-deps` so that Postgres and Redis could not be recreated by the new compose file. The scheduler was not started. **Downtime W1 to W6: about 4.5 minutes** (the estimate was 15). |

**W6 smoke from outside (19:47).** `api.gezalink.et/health` 200, `/ready` 200 with `{"ready":true,"checks":{"database":"ok","redis":"ok"}}`, `/v1/config` 200 (every `v2_*` flag false, `billing_enforce` false), `gezalink.et/en` 200, `/am` 200, `/en/listings` 200, a listing page 200, an unknown listing id 404, `/en/admin` unauthenticated 307 to `/en/auth/login`, `robots.txt` 200. **Deviation (wording only):** `/internal/cron/health` without the secret answers **401**, not the 403 the runbook wrote; the code returns 401 for every `/internal` call without the cron secret (`apps/api/src/routes/internal/index.ts`), so the requirement (closed without the secret) is met. Worth a hardening note: staging's edge answers 404 for this path and production's does not block it.

**Logs.** No warn, error or fatal line in `api-1`, `api-2` or `portal` in the first six minutes except Better Auth's "Social provider google is missing clientId or clientSecret": production's `api.env` and `portal.env` have no `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` at all, so Google sign-in was never configured there (not a regression; an owner item).

**Outbox (W8's read).** 0 pending, 8 parked. The 8 are `listing_media.analyze` jobs created 2026-12-05 and parked on 2026-12-12 with "lease expired about 10,000 times": they predate this window and nothing in it queued work (the seven migrations queue none). Recorded, not acted on.

**W9, staff sessions.** Production has 3 staff accounts (1 admin, 1 moderator, 1 finance, all active). The admin has 2 sessions, **both already expired**; the other two have none; there are 6 sessions in all and 1 unexpired, which belongs to a non-staff account. So no valid pre-change staff session exists and the `todo_v2.md` item needs no revocation; nothing was deleted. `REDIS_URL` is set on both hosts and `/ready` reports Redis ok. Email: `EMAIL_PROVIDER` / `EMAIL_FROM` / `RESEND_API_KEY` are set; delivery is proven only by the staff sign-in's emailed code (W7, the owner's).

**Post-deploy extraction (R4.4, `--selfhost`).** `infra/scripts/extract-live-sql.sh --selfhost` against production through the tunnel (read only), `USER=release-r5.6` so the record carries a neutral label instead of the operator's login name; output scanned for secrets and personal data (none; only identifiers). 15 files replaced in `infra/postgres/extracted/`; `storage-*`, `auth-inventory.txt`, `accepted-drift.sql` and the README are not written by this mode and stay. `pnpm generate:api` produced no change in any generated file (deterministic). `apps/api` tests 525 passed (53 skipped, they need a database), `packages/api` tests 2698 passed (1178 skipped).


### F.7 Post-window fixes, 2026-12-18 (public-web inspection; owner-approved)

- **Finding 1 (fixed, live).** The map never loaded in the production build: Turbopack rewrote `import.meta.url`, MapLibre computed an empty worker URL and started a worker from the page itself, which the CSP `worker-src blob:` refused. The map's `load` event never fired, so `/en/map` stayed on skeleton cards and a listing's Location map was blank. Fix `5abe467`: the worker files are copied to `public/maplibre/` at build time (`apps/portal/scripts/copy-maplibre-worker.mjs`), `ListingMap` calls `setWorkerUrl`, and the CSP is `worker-src 'self' blob:`.
- **Finding 2 (fixed, live).** "Continue with Google" was shown although no Google credentials exist on production. Hidden unless both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set (the public layout, `revalidate = 600`).
- **Finding 3 (not a defect).** Contact options (Call, WhatsApp, Telegram) and the Message button are behind `v2_phone_reveal` and `v2_messaging`; all `v2_*` flags are off on production. Enabling them is the owner's decision (`/admin/flags`, staff session).
- **Disk, owner-approved.** Approval A: base backup `base-20261218T045619Z` (start segment `000000010000000E00000011`). Small cleanup: the three `gezalink-prod-*:pre-v2` tags, `gezalink-staging-portal:overlay` and one unused untagged staging image. Free space 15 GB to 19 GB; 19 GB immediately before the portal build (88% used), 16 GB after (90%).
- **WAL recovery checks (B).** Base plus archive restored with `--network none`: counts equal production. Point-in-time recovery to 05:02:10 UTC on data written after the base (two timestamped public listing views at 05:01:57 and 05:02:25): the restored copy held only the 05:01:57 row and stopped "before commit of transaction ... 05:02:25"; `listings` 54, `profiles` 23, `orders` 0, `listing_media` 114 equal production. **Pruning (C) and growth control (D) remain unapproved and undone**; the 57 GB archive is untouched.
- **Deploy.** Eight files synced to `/opt/gezalink-deploy` (never `infra/env`, `infra/.env*` or `infra/secrets`); portal image only, built on the host (log `/opt/gezalink-backups/r56-portal-fix-build-20261218.log`), new image `997b03e683c8`; `up -d --no-build --no-deps portal`. Rollback image: `gezalink-prod-portal:pre-R5.6` (the window's own portal image was replaced and is not separately tagged). A `522` for about a minute while the new container started; healthy afterwards.
- **Verified live.** `/en/map` 200, "3 results in this area", worker and shared module served from `/maplibre/` (200), CSP header `worker-src 'self' blob:`, the listing page's Location map renders, the sign-in dialog shows no Google button and the no-Google subtitle. The only console error left is Cloudflare's analytics beacon blocked by the CSP (cosmetic).

### F.8 Staff sign-in, email, flags and scheduler, 2026-12-18

Owner at the keyboard for the sign-in; everything below was done on the owner's instruction.

- **Staff access.** The three staff accounts (`superadmin@kiraylink.test`, `cityadmin@kiraylink.test`, `amar@gezalink.et`) could not receive the emailed code. At the owner's request the owner's own existing account (profile `41bdca95-…`, role `user`, no listings) was made `admin` by a direct, transactional database write mirroring `_staff_assign` (role set, `account_type` cleared) plus an `audit_logs` row `staff_role_granted` whose note says it was set directly in the database. Staff 2FA was **not** weakened.
- **Finding: production sent no email at all.** `RESEND_API_KEY` was empty in `infra/env/portal.env` and `api.env` (the portal log said "Email is not configured"), so the password-reset link and every staff sign-in code were never sent. The owner supplied a send-only Resend key; it was copied over SSH (never printed) into both env files (backups `*.bak-r56-mail` beside them) and only `portal` and `api` were recreated (`up -d --no-build --no-deps`). Both came back healthy; `gezalink.et/en` and `api.gezalink.et/v1/config` answered 200. The owner then reset the password from their mailbox and signed in with the emailed code: **W7 sign-in and `/admin` pass**. The sending domain could not be checked through the API (send-only key); the successful delivery is the evidence. W7's "one listing submit" was not done.
- **Admin sweep.** All 20 admin pages (`/admin`, moderation listings and reports, verifications, listings, payments, orders, invoices, revenue, catalog, plans, bank accounts, users, staff, geography, settings, flags, audit, jobs, notifications) answered 200 for the Admin session. The search box still says "requirements" (a retired term).
- **Flags.** In `/admin/flags`, `v2_phone_reveal` and `v2_messaging` were switched on for everyone (audit rows by the Admin). `v2_billing`, `v2_boosts`, `v2_listing_wizard`, `v2_offers`, `v2_subscriptions`, `v2_verification` and `v2_viewings` stay off. `GET /v1/config` shows the two on; a listing page now shows **Show phone** and **Message**.
- **W8.** Scheduler started 06:29 UTC on the window's api image: 15 entries, `alertWebhook` **unset** (alerts are log lines only; the W9 expectation of "set" is not met: `ALERT_WEBHOOK_URL` is missing from the scheduler env). Outbox: nothing pending, `jobs/drain` claimed 0.
- **W9.** First cron round all `ok` (boost-expiry, viewing-reminder, notifications, notify-saved-searches). `notifications` and `notify-saved-searches` ran about 42 s on the first call after the restart, past the scheduler's 30 s timeout (the jobs finished); not repeated in the following minutes.
- **Bug found: `GET /internal/cron/health` answered 500** when a job held its advisory lock during the call (`pg_stat_activity` start times come back NULL for a session the calling role may not see, and `minutesBetween` threw). Fixed in `0194222` (null counts as just taken, plus a test); **not yet deployed**. Until then the scheduler's own health poll can log "cron-health unreachable: HTTP 500".
- **WAL pruning (C) dry run** (`pg_archivecleanup -n`, volume mounted read-only, nothing deleted): would remove 3,600 segments (about 57 GB, everything before `000000010000000E00000011`), keeps 7. C and D are still not approved and not done.
- **Open:** the public footer still shows `support@gezalink.com` (`apps/portal/lib/site-config.ts`, an owner TODO; the owner's own settings use `support@gezalink.et`). Disk 16 GB free (90%).

### F.9 Pruning, api and portal rebuilds, session bug, 2026-12-18

- **WAL pruning (C), approved by the owner after the dry run.** Base `base-20261218T045619Z` re-checked (SHA-256 ok, `START WAL LOCATION E/11000028`), then `pg_archivecleanup /a 000000010000000E00000011` in a throwaway `postgres:17` (`--network none`) removed the 3,600 older segments. The archive volume went 57 GB to 129 MB; `/` went 90% to 51% (73 GB free). Afterwards: `pg_stat_archiver` 0 failures (newest `E/19`), and a fresh restore from the base plus the remaining archive gave `listings` 54, `profiles` 23, `_prisma_migrations` 142 (equal to production). The 38 MB copy of segments 1 to `D/9B` stays in `/opt/gezalink-backups`; segments `D/9C` to `E/10` were removed and exist nowhere (nothing recoverable starts before `E/11`). **D (stopping the growth, about 4.6 GB a day) is not done and not approved.**
- **api rebuilt** for the cron-health fix (`0194222`): free 73 GB before; old image tagged `gezalink-prod-api:pre-healthfix`; both replicas healthy; `/internal/cron/health` answers 200 again.
- **portal rebuilt twice.** (1) Support address `support@gezalink.et` and the dead admin search box removed (`0ce65af`, `18d7d00`); rollback tag `pre-mapfix-r56b`. (2) The session fix below; rollback tag `pre-sessionfix`. Both builds had 71 GB or more free.
- **Bug found while signed in: staff were sent to login every five minutes.** After the signed cookie cache expired, `fetchAccessFromApi` asked `request.nextUrl.origin` (unreachable behind the edge proxy) for `/api/auth/session-context`, failed, and redirected to login although the session row was valid to 25 Dec. Fixed in `ab6ef52` (loopback via `lookupOrigin`, regression test `middleware-session-lookup.test.ts`). Verified live: the pre-fix session, long past its cache, opened `/en/admin` with no new sign-in.
- **W9 at 07:17 UTC.** Scheduler error lines in the last 30 minutes: 0. Jobs `ok` on schedule: order-expiry, boost-expiry, subscription-cycle, message-digest, offer-expiry, viewing-reminder, stats-rollup, notifications, notify-saved-searches. **Still `stale`:** listing-lifecycle (02:00), verification-expiry (03:00), badge-refresh (04:00), media-reconcile (05:00): daily jobs whose slot passed while the scheduler was stopped; they run at their next slot (the report is `healthy: false` until then). The 8 parked `listing_media.analyze` rows (since 2026-12-12) also keep it false. `alertWebhook` is still unset.

### F.10 Google sign-in, stale jobs, private bucket, R2 account, 2026-12-18

- **Google sign-in, live.** The owner put the Google client id and secret in `apps/api/.env`; they were copied over SSH (never printed) into `infra/env/portal.env` and `api.env` (backups `*.bak-r56-google`), and `portal` and `api` were recreated (`up -d --no-build --no-deps`). Verified: the sign-in page shows "Continue with Google", and `POST /api/auth/sign-in/social` answers with an `accounts.google.com` URL whose `redirect_uri` is `https://gezalink.et/api/auth/callback/google`. No account was signed in. **The owner must have registered that exact redirect URI with Google** (and `https://api.gezalink.et/api/auth/callback/google` for the app's `/v1/auth/*` flow); I cannot check it.
- **Stale daily jobs run once by hand** (`POST /internal/cron/<job>` inside the api container, as the scheduler does): listing-lifecycle, verification-expiry, badge-refresh and media-reconcile all answered ok (nothing to expire; 2 badge rows refreshed).
- **Bug found: the private bucket looked unconfigured on production.** The env examples ship `R2_DOCS_ACCESS_KEY_ID=` and `R2_DOCS_SECRET_ACCESS_KEY=` blank, and `readDocsConfig` used `??`, so an empty string beat the fallback to the media token; `verification-expiry` said "private bucket not configured". Fail-closed, so nothing leaked, but invoice PDFs, verification documents and message photos could not be stored. Production: the two blank lines were removed from both env files (backups `*.bak-r56-docs`), api and portal recreated, and `verification-expiry` now reports `purgeSkipped: null`. Code: `||` instead of `??` plus `storage-docs-credentials.test.ts` (3 tests). **That code change is not deployed** (it has no effect on production now that the env is fixed; it ships with the next image build).
- **OPEN, found on the way: production's R2 endpoint is the wrong Cloudflare account.** `media-reconcile` logs "Please enable R2 through the Cloudflare Dashboard." for every bucket. The `gezalink-media` and `gezalink-docs` buckets (and staging's) are all in account `724c…`; production's `R2_ENDPOINT` names account `1ae5…`, and its key id starts `d29…`. Reads work (the CDN `cdn.gezalink.et` serves the seeded photos, HTTP 200), but anything the app does against R2 itself (listing photo and document uploads, invoice PDFs, message photos, the reconcile sweep, the `listing_media.analyze` job) cannot work until production has the `724c…` endpoint **and** an R2 API token for `gezalink-media` and `gezalink-docs` in that account. The 8 parked `listing_media.analyze` jobs (since 2026-12-12) are probably the same cause. Needs the owner to create or approve that token; not done.
- **Not done, by decision.** Growth control D (compress the WAL archive; the command was tested on a copy: 16 MB to 28 KB, round trip identical) was blocked and needs the owner's explicit approval. Offers and viewings flags stay off (untested end to end with a member session). `ALERT_WEBHOOK_URL` needs a URL from the owner. The leftover R5.3 files in `/tmp` and `/opt/gezalink-backups` were not removed.
- Housekeeping: the stray `flags.yml` (a browser snapshot swept into an earlier commit) was removed from the tree.
- **D done (owner-approved for that one command), 2026-12-18 07:35 UTC.** Production `archive_command` is now `test ! -f /walarchive/%f.gz && gzip -c %p > /walarchive/%f.gz.tmp && mv /walarchive/%f.gz.tmp /walarchive/%f.gz` (`ALTER SYSTEM` + `pg_reload_conf()`; tested first on a copy). After `pg_switch_wal()`: segment `E/23` archived as a 24 KB `.gz`, `failed_count` 0. Expected growth falls from about 4.6 GB a day to tens of MB. **Rollback:** `ALTER SYSTEM SET archive_command = 'test ! -f /walarchive/%f && cp %p /walarchive/%f'` then `pg_reload_conf()`. **Restore:** segments before `E/23` are plain, later ones `.gz`, so a restore needs `restore_command = 'if [ -f /walarchive/%f.gz ]; then gunzip -c /walarchive/%f.gz > %p; else cp /walarchive/%f %p; fi'`, and `pg_archivecleanup` needs `-x .gz`. A restore drill with this mixed archive has not been run yet.
- **R2 account fixed, 2026-12-18.** The owner put an R2 token for account `724c…` in the root `.env`. Production `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` were replaced in `api.env` and `portal.env` from it over an SSH pipe (nothing printed; backups `*.bak-r56-r2`), then api and portal were recreated (healthy; a 522 for about a minute while the portal warms up is normal). `media-reconcile` now reports `errors: 0` (was 5), `brokenDocuments: 0`. It also reports `brokenMedia: 14`: listing photo keys that no longer exist in `gezalink-media` (test data from the old setup); they were not touched. The 8 `listing_media.analyze` jobs parked since 2026-12-12 stay parked: their listing photos are among the missing ones, so a retry would only fail again. The docs bucket uses the media token (the `R2_DOCS_*` lines are absent), so that token must cover `gezalink-docs` too; the reconcile read it without error. **Still open:** an upload, an invoice PDF and a message photo have not been exercised end to end (they need a signed-in member). The owner may want to rotate the token, as its value sits in a local `.env`.

### F.11 Smart search and the hero search hints, 2026-12-18 (owner: "commit and deploy uptodate")

- **Code.** Release commit `86ce746` (smart search behind `v2_smart_search`, the rotating hero search hints, regenerated artefacts). Checked before the window: workspace type-check clean; portal 799, core-sdk 388, api-client 285, auth 37, scheduler 15, apps/api 527 (+ the freshness test once committed), marketplace-app 545 tests pass; `packages/api` against the local database 4,029 of 4,031 (the two failures are `system_configuration` default checks in `cron.db.test.ts` and `checks-sql.db.test.ts`, local-database drift, untouched by this release). The three pending migrations were applied to the local database first, and the extension step was probed as a NOSUPERUSER owner in a scratch database (pg_trgm, unaccent, a gist trigram index: ok).
- **P1 (read only).** Production recorded 142 migrations; pending exactly `20261224100000_v2_order_items_price_guard`, `20261225100000_v2_notification_templates_admin_list`, `20261226100000_v2_smart_search`. Prerequisites: both extensions available (pg_trgm 1.6, unaccent 1.1), no `extensions` schema yet, `gezalink_owner` has CREATE on the database.
- **P2.** Disk 68 GB free (54%). Rollback tags `gezalink-prod-{api,portal,scheduler}:pre-smartsearch` = api `2d7d3a94f330`, portal `e5c741277f31`, scheduler `163b957b4baf` (equal to the running containers; `/opt/gezalink-backups/images-pre-smartsearch-*.txt`). `git archive 86ce746` of `apps packages infra` and the root manifests synced with `rsync -rc --backup` (backup dir `/opt/gezalink-backups/deploy-tree-pre-smartsearch-*`), never `infra/env`, `infra/.env*`, `infra/secrets`; a second dry run showed 0 differences. `apps/scheduler` did not change, so only api and portal were built (log `/opt/gezalink-backups/smartsearch-build-20261218T190733Z.log`): api `3de12d934c61`, portal `bacd2f8eaebc`. No pruning.
- **Window (UTC).** W1 19:30:33 (scheduler, portal, api-1, api-2, pgbouncer stopped; 0 connections). W2 dump `/opt/gezalink-backups/pre-smartsearch-20261218T193102Z.dump`: 1,347,021 bytes, SHA-256 `b50dd5c45d0703c12bebd998ff1cd851674ae724858fe1659ae3b8c3b9c7d8f2`, 2,038 list entries; an off-host copy (workstation, mode 600, outside the repository) has the same SHA-256. W3 snapshot (the first attempt hung on a tunnel left dead by a dropped SSH session; the tunnel was reopened with keepalives, which cost about 5 minutes). W4 `db:migrate:deploy` as `gezalink_owner`, `DIRECT_URL` inline: the three applied, 142 to 145. W5 `--checks-only` PASS; diff W3 to W5 only `_prisma_migrations` 142 to 145, `feature_flags` 9 to 10 (`v2_smart_search`, off), `audit_logs` +1 (that flag row's audit trigger), new `listing_search_documents` 54 (one per listing) and `search_vocabulary` 43; fingerprints of `profiles`, `ba_user`, `listings`, `listing_media`, `sub_cities` identical; every object owned by `gezalink_owner` (functions 330 to 347, tables 73 to 75); `pg_trgm` and `unaccent` in `extensions`. W6 pgbouncer, api (two replicas, healthy), portal (healthy) up at 19:41:38 with `--no-build --no-deps`. **Downtime about 11 minutes.** Evidence `rehearsal/production-20261218-smartsearch/`.
- **Smoke.** `api.gezalink.et/health`, `/ready` (database and redis ok), `/v1/config` (flags as before plus `v2_smart_search: false`), `gezalink.et/en`, `/am`, `/en/listings`, `/en/map`, a listing page, `robots.txt` 200; `/v1/search` 403 (`feature_disabled`, the flag is off); `/internal/cron/health` 401 without the secret; `/en/admin` 307 to login. The home page serves the new hints in both languages. Outbox 0 pending (the 8 parked jobs of 2026-12-12 as before); scheduler started on its unchanged image, first dispatches ok; no error lines in api-1, api-2, portal or scheduler.
- **Rollback.** Restore the W2 dump as in R1/R2, then retag `:pre-smartsearch` to `latest` for api and portal and recreate them without a build. The smart-search migration is additive (two tables, functions, triggers on listings, property_metadata, cities and sub_cities), so a fix forward is also possible.
- **Not done.** `v2_smart_search` stays off (the owner turns it on in `/admin/flags`). The marketplace app is not released by this (EAS). The Amharic of the hints and of the place names is a draft for review (`docs/nov_30/amharic_review.md`). Two stale `pgrep` wait loops from 2026-12-12 (`/tmp/email-build.log`) are still running on the host; they match their own command line and never end; not started here, not touched.

### F.12 Video review, imports and R7 cleanup, 2026-12-20 (retroactive note; the window itself was not logged here)

Reconstructed from what the host still holds, in a later session: release commit `948b217` ("video review and replacement, imports, smart search cleanup, and R7 cleanup"). Disk before the build: 68 GB free (54% used; `df-before-build-20261218T190627Z.txt`'s own name is stale, it is the smart-search entry reused, not re-taken for this window). Rollback tags `gezalink-prod-{api,portal,scheduler}:pre-videoreview` = api `3de12d934c61`, portal `bacd2f8eaebc`, scheduler `163b957b4baf` (`images-pre-videoreview-20261220T190307Z.txt`). Build log `videoreview-build-20261220T190307Z.log`; the new images that ended up running (confirmed live as of this entry) are api `09373d9a4f76`, portal `26ccfaaf3c99`, scheduler `7a54e03814e3` (all three rebuilt, unlike the smart-search window). Pre-deploy dump `pre-videoreview-20261220T190307Z.dump`, 1,453,916 bytes, taken 20:18 UTC. **What is not reconstructable after the fact**: the exact pending-migration list P1 compared against, the W3/W5 diff, and the smoke-check transcript — none were written down. Production's `_prisma_migrations` shows this window's migrations landing between `20261229100000_v2_imports` and a further one applied the same session under the name `20261230100000_v2_reveal_email_verified`, which is **not present anywhere in the git history of this repository** (not in any commit, not in `migrations_archive/`): it was applied straight from an uncommitted local migration folder of that name, which was later reworked locally into a different folder (`20261230100000_v2_contact_email_verified`, F.13) and never committed under its original name. The lesson, for next time: **the window log is not optional**, even for a one-off follow-up fix, precisely because the git history otherwise does not know a migration was applied at all.

### F.13 A verified email reaches a lister too; mobile tab bar and FAB redesign, 2026-12-22 (owner: "commit all and deploy tye update")

- **Code.** Release commit `9e16a8972cec582844fd1378c7c710cf2f3375cf` (the contact gate: a verified phone OR a verified email now satisfies `phone_not_verified` for reveal, chat, offers and viewings, migration `20261230100000_v2_contact_email_verified`; the mobile tab bar and FAB redesign). Checked before the window: workspace `pnpm type-check` clean (9 packages); `pnpm lint` clean for auth, core-sdk and api (portal's lint could not run in this sandbox — `eslint-plugin-import` missing from `node_modules`, an install gap unrelated to this change, since no portal file is in the diff); `marketplace-app` 596 tests and `eslint` (0 errors) pass; the new migration applied cleanly with `prisma migrate deploy` to the local self-hosted replica (`gezalink-selfhost-postgres`, port 55433) on top of its existing `20261227100000_v2_video_review`; `packages/api` 4,272 of 4,274 applicable tests pass against it (the 2 failures are the same pre-existing `system_configuration` default drift in `cron.db.test.ts` and `checks-sql.db.test.ts` noted in F.11, untouched by this change); `pnpm --filter @Gezalink/database test` (guard-target, migration-folder-order) passes, confirming no name collision and strictly increasing folder names; `pnpm generate:api` produced no drift in the committed generated artefacts.
- **The orphan migration (see F.12).** This migration's own SQL comments that it supersedes an earlier, never-committed draft applied to production as `20261230100000_v2_reveal_email_verified` (same behaviour, reveal only), and drops that draft's now-unused helper `_can_reveal_contact`. Deploying this folder did not collide with it (Prisma keys on folder name, and this folder never existed under the old name), confirmed directly: `_can_reveal_contact` is gone post-deploy, `_can_reach_lister` and `_my_contact_verified` exist, owned by `gezalink_owner`, `_can_reach_lister` executable only by `service_role`.
- **P1 (read only).** Production recorded 151 migrations; pending exactly `20261230100000_v2_contact_email_verified` (one migration; `_reveal_email_verified` was already applied under its own name, see above).
- **P2.** Disk 54 GB free (64% used, i.e. 36% free). Rollback tags `gezalink-prod-{api,portal,scheduler}:pre-contactemail` = api `09373d9a4f76`, portal `26ccfaaf3c99`, scheduler `7a54e03814e3` (equal to the running containers; `images-pre-contactemail-20261222T070418Z.txt`). `git archive 9e16a897` of `apps packages infra docs marketplace-app scripts` and the root manifests synced with `rsync -rc --backup` (backup dir `deploy-tree-pre-contactemail-20261222T070418Z`), never `infra/env`, `infra/.env*`, `infra/secrets`; a second dry run showed 0 differences. `apps/scheduler`'s tree did not change, so only api and portal were built (4m30s); new images api `5988315b4cdc`, portal `b28975f25efd`. No pruning.
- **P3/P4.** `docker compose config` validates (8 services, `backup` listed but not started, as before); `REDIS_URL`/`EMAIL_PROVIDER`/`EMAIL_FROM`/`RESEND_API_KEY` set (names only) in both env files; outbox 0 pending; 6 live connections to `gezalink` (the running pool) just before the stop. `--snapshot-only` through the tunnel, exit 0: `profiles` 33, `ba_user` 24, `listings` 91, `listing_media` 221, `sub_cities` 10 (real growth since the last logged count, F.10's 2026-12-18 figures — the site has live traffic).
- **Window (UTC).** W1 07:11:33 (scheduler, portal, api-1, api-2, pgbouncer stopped; 0 connections). W2 dump `/opt/gezalink-backups/pre-contactemail-20261222T071133Z.dump`: 1,591,997 bytes, SHA-256 `90c967373e665ece8938b0b1de95b633f6795a3ab5a01929a5d93bea4c2e7d42`, 2,240 `pg_restore --list` entries; an off-host copy (workstation, mode 600, outside the repository, shredded after the window closed clean) had the same SHA-256. W3 snapshot, same fingerprints as P4 (no writes in between). W4 `db:migrate:deploy` as `gezalink_owner`, `DIRECT_URL` inline: the one migration applied, `_prisma_migrations` 151 to 152, exit 0, "All migrations have been successfully applied". W5 `--checks-only`: diff W3 to W5 is **only** `_prisma_migrations` 151 to 152 (the function-owner count goes 381 to 382, net of the two new functions minus the one dropped helper, all `gezalink_owner`); fingerprints of `profiles`, `ba_user`, `listings`, `listing_media`, `sub_cities` identical. **4 checks reported FAIL, traced and found to be a pre-existing tooling gap, not a defect of this release or its database**: the script and `docs/dec_13/rehearsal/guard-graph-expected.tsv` hardcode 10 guard entities and 10 guard-trigger tables, a figure that predates the **previous** release (F.12's `v2_imports`, 2026-12-20), which added three more (`import_batch`, `import_media`, `import_row`) and was never followed up with an update to this check. Verified directly in SQL: all 13 entities are `mode = 'enforce'`, all 13 corresponding guard triggers are attached and enabled (`tgenabled = 'O'`); this migration touches no guard entity. `guard-graph-expected.tsv` and the two hardcoded `= 10` checks in `rehearse-release.sh` should be updated to 13 in a follow-up commit. W6 pgbouncer, api (two replicas), portal up at 07:17ish with `--no-build --no-deps`; all three reported healthy within half a minute. **Downtime about 6 minutes.**
- **Smoke (W7).** `api.gezalink.et/health` 200, `/ready` 200 (database and redis ok), `/v1/config` 200 (flags unchanged: `v2_messaging` and `v2_phone_reveal` on, the rest off; `billing_enforce` false); `gezalink.et/am` 200 immediately, `/en` one transient 522 (portal's first-page cold-start compile, as in every prior rebuild) then 200 on retry; `/en/listings`, `/en/map` 200; an unknown listing id 404; `robots.txt` 200; `/en/admin` unauthenticated 307 to login; `/internal/cron/health` 401 without the secret. One `readiness lost` line each in api-1 and api-2 and one `[redis] error (rate limits failing open)` line in portal, all timestamped at the moment of container start (pgbouncer/Redis not yet warm) and not repeated afterwards; `/ready` has read `ok` on every check since.
- **W8/W9.** Outbox 0 pending; scheduler started on its unchanged image (`7a54e03814e3`), first round's `jobs/drain`, `boost-expiry`, `viewing-reminder`, `offer-expiry` all `ok`. `GET /internal/cron/health`: all 13 jobs `status: ok`, 0 consecutive failures; overall `healthy: false` only because of the same 8 parked `listing_media.analyze` jobs recorded since 2026-12-12 (unrelated; `alertWebhook` still unset, so this is a log line, not a sent alert).
- **Rollback.** Restore the W2 dump as in R1/R2, then retag `:pre-contactemail` to `latest` for api and portal and recreate them without a build (scheduler's image did not change). The migration is additive at the function level only (no table, column or guard change), so a fix forward is also the simpler option if ever needed.
- **Not done.** The marketplace-app tab bar and FAB changes are not released by this (EAS; mobile code is not served from these containers). `guard-graph-expected.tsv` and `rehearse-release.sh`'s hardcoded guard-entity/table counts need a follow-up commit to read 13, so the next release's `--checks-only` does not repeat this same false FAIL. The push to `origin` was not done (this release, like F.7 to F.12, was deployed by `git archive` + `rsync` straight to the host; nothing in the documented process needs the commit on GitHub).

### F.14 Property reference numbers, 2026-12-24 (owner: "commit all up to date and deploy")

- **Code.** Release commit `addcc79` (the property reference `GZ-YYYY-NNNNNN`, migration `20261231140000_v2_listing_reference`, plus the dec23 QA fixes and the inbox and listing UI work). Checked before the window: workspace `pnpm type-check` clean (9 tasks). The api and portal images built on the host from the synced tree (`listingref-build-20261224T150847Z.log`, exit 0). The scheduler's source did not change, so its image was kept.
- **P1 (read only).** Production recorded 156 migrations; pending exactly `20261231140000_v2_listing_reference`.
- **P2.** Disk 43 GB free (71% used) before the build, 37 GB after. Rollback tags `gezalink-prod-{api,portal,scheduler}:pre-listingref` = api `f4b3f1e55673`, portal `f4824737ec93`, scheduler `7a54e03814e3` (the running containers). Tree synced with `rsync -rc --backup` from `git archive` of `addcc79` into `/opt/gezalink-deploy` (backup dir `/opt/gezalink-backups/deploy-tree-pre-listingref-20261224T150731Z`), no `--delete`, `infra/env`, `infra/.env*`, `infra/secrets` excluded; a second dry run showed 0 differences. New images: api `56a597b3dd3f`, portal `38b16dae6e89`.
- **Window (UTC).** W1 16:52:11 (scheduler, portal, api-1, api-2, pgbouncer stopped; 0 other connections). W2 dump `/opt/gezalink-backups/pre-listingref-20261224T150847Z.dump`: 1,627,684 bytes, SHA-256 `f64c1f3143fb3d9ac981c394bade4290579e957cd2e52ddb73a40edff65c128b`, 2,242 `pg_restore --list` entries. W4 `db:migrate:deploy` as `gezalink_owner`, `DIRECT_URL` inline through an SSH tunnel to the database container: the one migration applied, `_prisma_migrations` 156 to 157, exit 0. Checks: 91 of 91 listings have a reference, all distinct (`GZ-2026-000001` to `GZ-2026-000091`); `trg_listings_assign_reference` and `trg_listings_reference_immutable` enabled (`A`); `listing_reference_seq` owned by `gezalink_owner`. W6 pgbouncer, api (two replicas), portal up with `--no-build --no-deps` at 16:53:47; scheduler started on its unchanged image. **Downtime about 2 minutes.**
- **Smoke.** `api.gezalink.et/health`, `/ready` (database and redis ok), `/v1/config` (flags as before: `v2_imports`, `v2_listing_wizard`, `v2_messaging`, `v2_phone_reveal`, `v2_verification` on; the rest off; `billing_enforce` false), `gezalink.et/en`, `/am`, `/en/listings`, `/en/map` all 200; `/en/admin` 307 to login; `robots.txt` 200; `/internal/cron/health` 401 without the secret. One `readiness lost` (Redis timed out after 2 s) on api-2 at container start, recovered 17 s later and not repeated; the scheduler's `jobs/drain` dispatch returned `ok`.
- **Rollback.** Restore `/opt/gezalink-backups/pre-listingref-20261224T150847Z.dump` as in R1/R2, then retag `:pre-listingref` to `latest` and recreate api and portal without a build. The migration is additive (a column, a sequence, two triggers, one unique constraint, and a backfill), so a fix forward is the simpler option.
- **Not done.** The commit was not pushed to `origin`. The marketplace app is not released by this (EAS). Local-only files (`marketplace-app/qa-artifacts`, `image.png`, `sink.pid`, `.claude`, `.agents`, `skills-lock.json`) were not committed or copied.
- **Follow-up, 2026-12-25 (post-window checks).** The reference number shows on a live listing page in English and Amharic (`GZ-2026-000090`). Cron health is `healthy: false` for two reasons that predate this release: (1) `media-reconcile` has had no successful run since 2026-12-22 05:00 UTC. The scheduler's 05:00 dispatch is missing on 23 and 24 December with no failure line, and the cron-health alert repeats every few hours (`delivered: false`, no webhook set). A manual run of that job was refused by the operator's permission check, so it is still open: run `POST /internal/cron/media-reconcile` once and read the result, then find why the 05:00 tick is skipped. (2) The 8 `listing_media.analyze` outbox jobs from 2026-12-05 are still parked (known since 2026-12-12). The outbox itself is healthy. The Prisma and API cron logs show `This operation was aborted` timeouts on the scheduler's calls to the API, which is the same cause to look at.
