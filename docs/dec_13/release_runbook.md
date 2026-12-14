# Release runbook (dec-13)

Started by R5.1 (staging). R5.2 adds the migration rehearsal, R5.3 the exit gates, R5.4 the load test, R5.5 the recovery drill and R5.6 the production release. **Every server step is run by the owner**; the agent prepares the commands and reads the pasted output. Where a step says "paste", that output is the evidence for the phase.

| Part | Phase | State |
|---|---|---|
| A. Staging environment | R5.1 | prepared; waiting for the owner's run and output |
| B. Rehearse the migration window | R5.2 | not written |
| C. Exit gates on staging | R5.3 | not written |
| D. Load test and sizing | R5.4 | not written |
| E. Recovery drill and alerting | R5.5 | not written |
| F. The production release | R5.6 | not written |

---

## Part A. Staging environment (R5.1, AUD-001)

**Decision DEC-4: a separate host** (owner, 2026-12-14). Nothing is shared with production: not the machine, the Docker daemon, a volume, a network, a secret, an R2 bucket, a Redis or an Upstash database. The production VPS (`161.97.86.152`, project `gezalink-prod`) is never touched by any step below.

Files: `infra/docker-compose.staging.override.yml` (on top of `infra/docker-compose.prod.yml`), the `STAGING` blocks at the top of `infra/env/*.env.example`.

### A.1 What staging is, and how it differs from production

| | Production | Staging |
|---|---|---|
| Project name | `gezalink-prod` | `gezalink-staging` (always pass `-p gezalink-staging`) |
| Edge | Traefik on the shared VPS | Caddy (own certificate), in the override |
| Email | Resend | Mailpit: catches everything, delivers nothing |
| SMS | Africa's Talking | none: empty keys make a send throw, and the gateway host is also blackholed |
| Push | Expo | none: `exp.host` is blackholed in `api`, `portal` and `scheduler` |
| Postgres | not published | published on `127.0.0.1:55434` of the staging host only, for `ssh -L` |
| Backup | on | off until `--profile backup` (R5.5) |
| Database owner | `gezalink_owner` | **`postgres`** on the empty R5.1 database (the CI way). R5.2 replaces the database with a restore that carries production's ownership, so draw no ownership conclusion from R5.1. |

`sendExpoPush` has no kill switch (it calls Expo whenever `device_push_tokens` has a row), and R5.2's restore will carry real tokens, so the blackhole is the control. R5.2's anonymization step must also empty `device_push_tokens` and null every phone number and email.

### A.2 Owner checklist before the first command

Tick each one; paste nothing secret.

- [ ] A new host (Ubuntu LTS), SSH key access, Docker Engine and the Compose plugin **2.24 or newer** (`docker compose version`; the Caddyfile is an inline `configs: content:`).
- [ ] Firewall: inbound 22, 80 and 443 only. Nothing else on the host listens on 80 or 443.
- [ ] A domain for staging. **Assumed below: `staging.gezalink.et`** (portal) and `api.staging.gezalink.et` (API), both with an A record to the new host. Say if it differs. A name outside `gezalink.et` is also fine. The cookie domain is then `.staging.gezalink.et`, never `.gezalink.et`.
- [ ] R2: a **new** bucket pair `gezalink-staging-media` (public, with its own custom domain, assumed `cdn.staging.gezalink.et`) and `gezalink-staging-docs` (private), and an R2 API token scoped to those two buckets only. (A third, `gezalink-staging-backups`, for R5.5.)
- [ ] R2 CORS on the staging media and docs buckets allows `PUT` from `https://staging.gezalink.et` (photos and receipts upload straight from the browser).
- [ ] Upstash: a **new** free database (REST URL and token). Without it, suspending or removing a user fails in production mode, and R5.3 does that.
- [ ] An email for Let's Encrypt (`STAGING_ACME_EMAIL`).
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
STAGING_ACME_EMAIL=<ops email>
NEXT_PUBLIC_SITE_URL=https://staging.gezalink.et
NEXT_PUBLIC_API_BASE_URL=https://api.staging.gezalink.et
NEXT_PUBLIC_MEDIA_CDN_BASE=https://cdn.staging.gezalink.et
STORAGE_PRESIGN_ORIGIN=https://<account_id>.r2.cloudflarestorage.com
```

Note: `infra/.env.example` still shows production's CDN host (`cdn.dangts.et`). Do not copy it for staging.

### A.4 Bring-up

All commands on the staging host, in the repository checkout (`/opt/gezalink-staging`), unless it says "workstation". Define once per shell:

```bash
export DC="docker compose -p gezalink-staging -f infra/docker-compose.prod.yml -f infra/docker-compose.staging.override.yml"
export D=staging.gezalink.et
```

**1. Code.** Check out the release candidate.

```bash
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
$DC config --services | tr '\n' ' '     # expect: postgres pgbouncer redis api portal scheduler caddy mailpit walarchive-init (no nginx, certbot, backup)
```

**4. Postgres alone.**

```bash
$DC up -d postgres && sleep 20 && $DC ps postgres        # (healthy)
ss -ltn | grep -E ':(5432|55434)\b'                      # 127.0.0.1:55434 only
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
ssh -N -L 55434:127.0.0.1:55434 <user>@<staging-host>

# workstation, terminal 2, repo root
PGPW="$(ssh <user>@<staging-host> 'cat /opt/gezalink-staging/infra/secrets/pg_password')"
export DIRECT_URL="postgres://postgres:${PGPW}@localhost:55434/gezalink"
export DATABASE_URL="$DIRECT_URL"
echo "$DIRECT_URL" | sed 's/:[^:@]*@/:***@/'                         # must say localhost:55434
pnpm --filter @Gezalink/database db:migrate:deploy
pnpm --filter @Gezalink/database exec prisma migrate status         # "Database schema is up to date!"
unset DIRECT_URL DATABASE_URL PGPW
```

**6. The rest of the stack** (builds the three images from the checkout; the first build is slow):

```bash
$DC up -d --build
$DC ps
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

Its UI is on `127.0.0.1:8025` of the staging host only (it shows sign-in codes: never publish it).

```bash
# workstation
ssh -N -L 8025:127.0.0.1:8025 <user>@<staging-host>      # then open http://localhost:8025
```

### A.6 Smoke list

Run in order. Paste each command's output (or a screenshot for S8). **R5.1 is done when every row is a pass.**

| # | Check | Command or action | Pass when | Result |
|---|---|---|---|---|
| S1 | Services up | `$DC ps` | `postgres`, `pgbouncer`, `api`, `portal` are `healthy`; `redis`, `scheduler`, `caddy`, `mailpit` are `running`; no `nginx`, `certbot` or `backup` | |
| S2 | API liveness and readiness | `curl -fsS https://api.$D/health; echo; curl -fsS https://api.$D/ready; echo` | both 200; `/ready` reports Postgres and Redis ok | |
| S3 | Portal readiness | `curl -fsS https://$D/api/ready; echo` | 200, Postgres and Redis ok | |
| S4 | `/v1/config` | `curl -fsS https://api.$D/v1/config` | `{"data":{"flags":{…},"min_supported_version":…,"billing_enforce":false},"error":null}` | |
| S5 | Portal home, both languages, valid TLS | `curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n' https://$D/en` and `…/am` | `200 0` twice | |
| S6 | Internal routes are not public | `curl -sS -o /dev/null -w '%{http_code}\n' https://api.$D/internal/cron/health` | `403` | |
| S7 | Scheduler reaches the API | `$DC logs --tail 40 scheduler` and `$DC exec -T api sh -c 'wget -qO- --header "x-cron-secret: $CRON_SECRET" http://127.0.0.1:4000/internal/cron/health'` | no 401s in the scheduler log; the health call returns JSON (a stale job in the first hour is expected, note it) | |
| S8 | **Staff sign-in with an emailed code** | open `https://$D/en/auth/login`, sign in as the admin of A.4 step 7; read the code in Mailpit (A.5); enter it | the code arrives in Mailpit from `no-reply@staging…`, and you land on `/en/admin` | |
| S9 | Nothing leaves by SMS, push or Resend | `for s in api portal scheduler; do $DC exec -T $s getent hosts exp.host smsethiopia.et api.africastalking.com api.resend.com; done` | every name resolves to `0.0.0.0` | |
| S10 | Only staging runs here, and only the edge is public | `docker ps --format '{{.Names}}' \| sort`; `ss -ltnp \| grep -vE '127\.0\.0\.1\|::1'` | every container is `gezalink-staging-*`; public listeners are 22, 80 and 443 | |
| S11 | Migrations complete | the `migrate status` line of A.4 step 5 | "Database schema is up to date!" | |

Record in this file, under the table, the RC commit, the date, and the image build time. Anything not run is written as **not run**.

### A.7 Teardown and rebuild

A rebuild is cheap, so prefer it to repairing: `$DC down -v` removes the staging volumes (the staging data only) and the next run starts at A.4 step 4. `down -v` on the staging host cannot reach production, which is on another machine; do not run it with `-p gezalink-prod` on any host.

### A.8 Hand-offs

- R5.2 restores an anonymized production dump into this database (`pg_restore` with a Postgres 17 client, then the migrations newer than the dump) and must also empty `device_push_tokens` and scrub phone numbers, emails and sessions.
- R5.3 needs a way to mark a test phone verified without SMS (`_record_phone_verification`, service role); not built here.
- R5.5 adds `--profile backup` with `gezalink-staging-backups` and its own token.
