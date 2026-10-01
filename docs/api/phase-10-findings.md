# Phase 10 findings — VPS infrastructure

**Status:** Phase 10 scaffolding complete, including building and running
all three application images end to end AND standing the full stack up live
— provisioned database, authenticated pgBouncer, nginx proxying both
vhosts, the real scheduler dispatching all 13 jobs successfully (§9). **Gate
OPEN for what a sandbox can check; the VPS-side steps (§13's runbook, Phase
11's rehearsal) are still outstanding** — nothing here has run against a
real VPS, a real public domain, or a real R2 bucket (§11).
**Run:** 2026-09-30 through 2026-10-01, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md)
§13.

Reproduce with:

```bash
infra/scripts/verify-phase10.sh
```

---

## 0. Summary

`infra/docker-compose.prod.yml`, `infra/pgbouncer/`, `infra/nginx/conf.d/`,
`infra/backup/`, `infra/env/`, `infra/secrets/`, `apps/api/Dockerfile`,
`apps/scheduler/Dockerfile` and `apps/portal/src/app/api/health/route.ts` are
new. `infra/scripts/verify-phase10.sh` is the gate; unlike Phases 1–4 it
can't stand the stack up against a real VPS (there isn't one here), so it
checks what's checkable without one — `docker compose config`, `nginx -t`,
`bash -n` on every script, Postgres off the `ports:` list, secrets gitignored
— and says so in its own output. On top of that gate, all three of `api`,
`portal` and `scheduler`'s actual Docker images were built AND run (not
assumed): `api` boots and answers `GET /health`, `scheduler` boots and logs
all 13 registered jobs, `portal` completes a full `next build` (compile,
TypeScript, all ~200 pages' static generation) and answers `GET /api/health`.

Fourteen things didn't match the plan's abridged snippets as written, or
weren't in it at all. All fourteen were found by actually building,
running, and then standing up the live stack — not by reading configs —
worth noting because ten of them (§4, §7.1–7.3, §8.1–8.2, §9.1–9.5) are
build/run breaking, not cosmetic: §7's bugs meant **none** of `api`,
`portal` or `scheduler` could be built at all before this phase; §8's two
are real, pre-existing bugs in the portal's own application code; §9.5 is
the most severe finding in this entire phase — a `max: 1` connection pool
that made every concurrent cron dispatch fail, confirmed live and fixed;
§4's would have shipped a nightly backup that silently failed most nights.

| Plan said | Reality | Where |
|---|---|---|
| §13.2: `postgres: build: ./postgres` | that path is the Phase 0 **dev** image (pg_cron + the pg_net shim) — `infra/README.md` says outright that shim "must never reach production." Production uses the plain `postgres:17` image, same as `docker-compose.selfhost.yml` | §1 |
| §13.2: `pgbouncer: image: edoburu/pgbouncer:latest` | replaced with a small custom image — see §2 for why, and for a real bug in the alternative | §2 |
| (not specified) | the backup image needs `pg_dump` built for exactly the server's major version, and Alpine's own repos don't reliably carry a `postgresql17-client` package | §3 |
| (not specified) | nginx's `listen ... http2` is deprecated as of nginx 1.25.1 | §6 |
| §10's Dockerfile snippet: `COPY packages/*/package.json packages/` | Docker's glob `COPY` flattens all six matches to one destination file — only the last one copied survives, so `pnpm install` only ever sees one of six workspace packages | §7.1 |
| §10's Dockerfile snippet (implicitly, via root `postinstall`) | `turbo run db:generate` needs `turbo.json`, which no `deps` stage copied — `pnpm install --frozen-lockfile` failed outright | §7.2 |
| §10's Dockerfile snippet (same root `postinstall`) | fixing the two bugs above then surfaced a third: `prisma generate` needs its schema file, which the minimal `deps` stage never copied either | §7.3 |
| (not specified — a pre-existing app bug, not a plan deviation) | `ioredis` was reachable from a client bundle through the `@Gezalink/api` barrel, and Turbopack fails outright trying to resolve it for the browser | §8.1 |
| (not specified — a pre-existing app bug, not a plan deviation) | `/auth/reset-password` called `useSearchParams()` with no `Suspense` boundary, unlike its sibling `/auth/verify-2fa` | §8.2 |
| (not specified) | a fresh named Docker volume is root-owned; the postgres server process is not — `archive_command` failed every WAL rotation | §9.1 |
| (not specified) | `command: postgres -c config_file=...` replaces the whole config; omitting `listen_addresses` left Postgres reachable only over its own Unix socket | §9.2 |
| (not specified) | pgBouncer rejected, then silently dropped, the `-c role=service_role` startup option the ORM depends on — two separate bugs, one real fix each, plus a role-level default that makes it robust regardless | §9.3 |
| (not specified) | `api`/`portal` had no real readiness gate on pgBouncer, only "container started" | §9.4 |
| (not specified — a pre-existing, severe app bug) | `packages/database/src/client.ts`'s `max: 1` production pool assumed a serverless deployment Phase 7 already replaced — every concurrent request starved waiting for the one connection | §9.5 |

## 1. Why production Postgres is NOT `infra/postgres/Dockerfile`

That Dockerfile's own header says why it exists: `pg_cron` because
`prisma migrate deploy` needs the extension to replay migration history that
creates it, and the `pg_net` shim because a migration file names that
extension too. Neither constraint applies to how production actually gets its
schema — `infra/scripts/provision-selfhost-db.sh` restores
`extracted/live-schema.sql` directly, it doesn't replay Prisma's migration
history — and Phase 9 already removed the one live `pg_cron` job, Phase 6
already removed `pg_net` entirely. Using the dev image in production would
reintroduce the exact thing `infra/README.md`'s "Six things to know" section
warns against for no reason: "The `pg_net` shim must never reach production.
It swallows HTTP requests into a queue table instead of sending them, which
is correct for a development replica and silently wrong anywhere else."

`infra/postgres/postgresql.conf` (new, Phase 10) mounts into the same stock
`postgres:17` image `docker-compose.selfhost.yml` already uses — production
is "the target," at production size, exactly as that compose file's own
comment frames it.

## 2. pgBouncer: a custom image, and a real bug in the alternative

Two reasons not to use a stock third-party pgBouncer image. First, the
userlist it authenticates against has to be generated from the
`gezalink_app_password` Compose secret at container start — it can't be baked
in or committed — and an image whose exact env-var-to-config contract can't
be verified here is the wrong thing to build a password pipeline on top of.
Second, while building `infra/pgbouncer/Dockerfile` (Alpine + the `pgbouncer`
apk package) and actually running it:

```
2026-09-30 18:33:01.148 UTC [1] FATAL PgBouncer should not run as root
```

Alpine's `pgbouncer` package installs no dedicated user — confirmed by
`cat /etc/passwd` in the built image, which has no `pgbouncer` entry — and
pgBouncer refuses to start as root. The Dockerfile now creates one
(`addgroup -S pgbouncer && adduser -S -G pgbouncer pgbouncer`), owns
`/etc/pgbouncer` to it, and runs as that user. Rebuilt and smoke-tested:
listens on `0.0.0.0:6543`, and `entrypoint.sh`'s generated `userlist.txt`
hash was verified byte-for-byte against a manual `md5(password+username)`
computation.

### 2.1 `server_reset_query_always` was missing, not just defaulted

Separately — caught on a re-read of the plan, not by a test —
`migration-to-rest-api.md` §6 states a Phase 10 requirement in passing that
the first draft of `infra/pgbouncer/pgbouncer.ini` didn't carry at all:
"Phase 10 must also set `server_reset_query_always = 0` with transaction
mode." It happens to be pgBouncer's own default, so its absence wouldn't have
changed behavior today — but an implicit default silently surviving a future
pgBouncer upgrade that changes it is exactly the kind of thing this plan's
own `auth` shim can't afford (every `SET LOCAL ROLE` + `SET LOCAL
request.jwt.claims` the shim issues is transaction-scoped and self-reverts,
so there's nothing for the reset query to clean up between transactions —
forcing it to run on every one anyway would only add a round trip per
request). Added explicitly, with the reasoning in a comment next to it so a
future edit doesn't remove it as apparently-redundant.

## 3. The backup image is `postgres:17-alpine`, not plain `alpine`

`pg_dump` has to match the server's major version — the same constraint
`provision-selfhost-db.sh`'s header documents for `psql` and 17's dumps
opening with a `\restrict` meta-command older clients can't parse. Alpine
3.20's package index does not reliably carry a `postgresql17-client`
package. `infra/backup/Dockerfile` starts from `postgres:17-alpine` (which
already bundles the right `pg_dump`/`pg_restore`/`psql`) and adds only
`bash` and `rclone` on top. Verified: `pg_dump (PostgreSQL) 17.11` inside the
built image.

## 4. A real bug: nightly backups would have failed most nights

Found by an actual end-to-end smoke test — `backup-full.sh` run against the
local `docker-compose.selfhost.yml` Postgres, with a local-filesystem rclone
remote standing in for R2 — not by `bash -n` (which passed the whole time;
this isn't a syntax bug).

`prune()`'s first line was:

```bash
all="$(rclone lsf "r2:${R2_BACKUP_BUCKET}/${prefix}/" | sort)"
```

under `set -euo pipefail`. `weekly/` and `monthly/` don't exist in the bucket
until the first Sunday / first-of-the-month promotion — every other day,
`rclone lsf` on that prefix exits 3 ("directory not found"). The assumption
had been that piping into `sort` (which succeeds trivially even on empty
input) would absorb that under `pipefail` — it doesn't:

```
$ bash -c 'set -o pipefail; (exit 3) | sort; echo "exit: $?"'
exit: 3
```

`pipefail` reports the last command in the pipeline **to exit non-zero**, not
the exit status of the last command positionally — `sort` succeeding doesn't
mask an earlier failure. Reproduced live: `backup-full.sh` dumped, uploaded to
`daily/`, then died with exit 3 on the very next line (`prune weekly 4`),
before pruning `daily/` at all. Every nightly backup would have "succeeded"
right up until the retention step, then failed — with the dump for that night
still landing in R2 (so no data loss), but the script's own exit code lying
about it, and manual pruning apparently needed forever since the weekly/
monthly prefixes are never created by any code path that doesn't crash before
reaching them.

Fixed:

```bash
all="$(rclone lsf "r2:${R2_BACKUP_BUCKET}/${prefix}/" 2>/dev/null | sort || true)"
```

Re-verified end to end, including the actual retention math: seeded
`daily/` with 10 dated files, keep=7, ran `backup-full.sh` — it pruned
exactly the 4 oldest and left the 7 newest (6 seeded + that run's own dump).
`sync-wal.sh` was verified separately (it doesn't pipe `rclone` into anything,
so it wasn't at risk of the same bug): a WAL segment written to
`/walarchive` is skipped for 10s (`--min-age`, so `archive_command` has time
to finish its `cp`), then picked up on the next tick.

## 5. TLS bootstrap is a documented chicken-and-egg, not an oversight

`infra/nginx/conf.d/*.conf`'s `:443` blocks reference
`/etc/letsencrypt/live/gezalink.com/{fullchain,privkey}.pem`. On a brand-new
VPS that path doesn't exist, and nginx refuses to start with a missing cert
file referenced anywhere in its config — not even the `:80` block would come
up, which is what certbot's webroot challenge needs to answer on. §13.2/13.3
don't mention a bootstrap step. `infra/scripts/init-tls.sh` implements the
standard fix: write a throwaway self-signed cert at the same path so nginx
can start, bring nginx up, request the real certificate over the now-working
`:80` webroot path, reload nginx. Re-runnable — it checks for a non-dummy
cert first and no-ops if one's already there.

## 6. nginx: `listen ... http2` is deprecated

Caught by `nginx -t` inside `verify-phase10.sh`'s gate, not by inspection:

```
nginx: [warn] the "listen ... http2" directive is deprecated, use the "http2" directive instead
```

§13.3's snippet uses the old combined form. Both `infra/nginx/conf.d/*.conf`
now use `listen 443 ssl; http2 on;` — current nginx syntax, same behavior.

## 7. Three build-breaking bugs in `apps/*/Dockerfile` — nothing in `docker-compose.prod.yml` built until these were fixed

The most severe infra-level findings in this phase: every `build:` entry in
`infra/docker-compose.prod.yml` (`api`, `portal`, `scheduler`) failed
outright. Found only by actually running `docker build` on each — `bash -n`
can't see any of these, and neither could a read-through, because all three
Dockerfiles look correct until the glob resolves, or until the postinstall
hook actually runs. §8 covers a fourth, different-in-kind bug found the same
way: these three stop the build; that one lets the build succeed while
silently shipping a broken portal.

### 7.1 `COPY packages/*/package.json packages/` silently drops five of six files

`apps/portal/Dockerfile` (Phase 7, pre-existing — not introduced by this
phase) and the two new Phase 10 Dockerfiles (`apps/api`, `apps/scheduler`) all
copied workspace package manifests this way, on the reasonable assumption
that Docker's glob `COPY` preserves the subdirectory structure of what it
matches, the way a shell glob or `cp -r` would. It doesn't. When the
destination is a directory, every matched source file is copied **into** it
using only its own basename — and every matched file here is named
`package.json`, so all six collide on one destination path and only the last
one copied survives. Confirmed by building the `deps` stage in isolation:

```
$ docker run --rm --entrypoint sh gezalink-api-deps:test -c 'find /app/packages'
/app/packages
/app/packages/package.json
```

One file, not six — and reproduced in complete isolation with a two-file
Docker Compose-free example (`packages/a/package.json`, `packages/b/package.json`
→ `COPY packages/*/package.json packages/` → `/app/packages/package.json`,
containing only `b`'s content). Downstream, `pnpm install --frozen-lockfile`
"succeeds" — it just silently installs a workspace of one package instead of
six — and the failure doesn't surface until something later tries to use a
package that was never actually there: `packages/database`'s own
`db:generate` script failing with `prisma: not found` and pnpm's own
`WARN Local package.json exists, but node_modules missing, did you mean to
install?`, pointing at `packages/database` specifically, because
`apps/api/Dockerfile`'s later `COPY . .` brings the *real* `packages/database/package.json`
back for the `run` stage, but by then `pnpm install` already ran against the
wrong one and never installed its dependencies (`prisma` among them).

Fixed in all three Dockerfiles: one explicit `COPY` line per workspace
package (`packages/api`, `packages/api-client`, `packages/auth`,
`packages/core-sdk`, `packages/database`, `packages/ui-web`), each copied to
its own destination path, for `apps/api` and `apps/portal` — both genuinely
depend on `@Gezalink/database`. **`apps/scheduler` does not** (its own
`package.json` has zero `@Gezalink/*` dependencies — just `node-cron`), and
fixing §7.1 "correctly" there by copying all six would have introduced §7.3
below for an image that doesn't need a Prisma client at all. Its Dockerfile
instead copies none of `packages/*` — the deliberately-minimal, *correct*
fix for that specific image, not a shortcut.

### 7.2 Root `postinstall` needs `turbo.json`, which no `deps` stage copied

Root `package.json`'s `postinstall` is `turbo run db:generate`, which runs on
**every** `pnpm install`, including the minimal `deps` stage that only copies
a handful of `package.json` files to maximize Docker layer caching. None of
the three Dockerfiles copied `turbo.json`, so that postinstall hook failed
immediately:

```
. postinstall: x Could not find turbo.json or turbo.jsonc.
. postinstall: Failed
 ELIFECYCLE  Command failed with exit code 1.
ERROR: process "/bin/sh -c pnpm install --frozen-lockfile" did not complete successfully
```

This one was masked by §7.1 in `apps/scheduler`'s first build attempt — fixing
§7.1 alone wasn't enough until `turbo.json` was added to the same `COPY` line
as `pnpm-lock.yaml`. Fixed in all three Dockerfiles.

### 7.3 Fixing §7.1 properly then exposed a third bug: `prisma generate` needs its schema file

With `packages/database/package.json` now correctly present (§7.1's fix) and
`turbo.json` present (§7.2's fix), `apps/api/Dockerfile`'s `deps` stage got
further than ever before — turbo correctly discovered `@Gezalink/database`'s
`db:generate` script and ran it — and failed on a *third* thing:

```
@Gezalink/database:db:generate: Error: Could not find Prisma Schema that is required for this command.
@Gezalink/database:db:generate: schema.prisma: file not found
@Gezalink/database:db:generate: prisma/schema.prisma: file not found
```

The `deps` stage only ever copies `package.json` files, by design, to keep
dependency installation cacheable separately from source changes — but the
root `postinstall` hook doesn't know or care that it's running in a minimal
stage; it runs `prisma generate` regardless, which needs the actual schema.
`packages/database/prisma.config.ts` (Prisma 7's config file, which points at
`prisma/schema.prisma`) and `packages/database/prisma/schema.prisma` itself
are now copied into `apps/api/Dockerfile` and `apps/portal/Dockerfile`'s
`deps` stages too — not the whole `prisma/` directory (migrations, seed
scripts, patches, SQL files aren't needed for `generate`), just those two
files. `apps/scheduler/Dockerfile` needs neither, per §7.1's note above.

Re-verified end to end, not just that the build completes: `apps/api`'s
image was run with a throwaway env and `GET /health` returned `{"ok":true}`
after Fastify, Better Auth and the Prisma client all initialized cleanly;
`apps/scheduler`'s image logged `"scheduler started"` with all 13 registered
jobs and no Prisma client generated at all ("Packages in scope:
@Gezalink/scheduler" — nothing for `db:generate` to run).

### 7.4 What this means for anything else that copies this pattern

`docs/api/migration-to-rest-api.md` §10's own Dockerfile snippet (the thing
all three of these Dockerfiles were modeled on) carries both defects as
written — annotated in place there rather than rewritten, so the history of
what the plan said vs. what actually builds stays visible. Any **other**
future Dockerfile in this repo that copies workspace `package.json` files by
glob for Docker layer caching will hit exactly §7.1 again; there is no
general fix to `COPY`'s behavior here, only "don't glob when every match
shares a basename."

## 8. Two pre-existing portal bugs, found only by getting `next build` to actually finish

Different in kind from §7 — not infra config problems, **application code**
bugs in `apps/portal`/`packages/api` that §7's Dockerfile fixes exposed by
finally getting far enough into `next build` to reach them, one after the
other. This is almost certainly the first time this exact production build
has ever completed in this repo (see §9: the whole `infra/` tree, and by
extension whatever last verified Phase 7, is itself uncommitted and
unverified) — both bugs, and the fact that `apps/portal/Dockerfile` now
builds a complete, booting standalone image with both route groups intact,
are new information this phase produced, not things it merely confirmed.

### 8.1 `ioredis` was leaking into the client bundle

#### What broke

`next build` (Turbopack, Next.js 16.2.6) failed with seven `Module not found`
errors — `dns`, `fs`, `net` (×3), `tls` (×2) — all originating inside
`ioredis`'s own bundled JS, and all reached through the same import chain:

```
apps/portal/components/agreement-codes/AgreementCodesPanel.tsx   ['use client']
  → @Gezalink/api                                                 (the barrel)
    → packages/api/src/index.ts: export * from './ratelimit'
      → packages/api/src/ratelimit.ts: import { slidingWindowAllow } from './redis'
        → packages/api/src/redis.ts: const { default: Redis } = await import('ioredis')
          → ioredis's own require('net') / require('tls') / require('dns') / require('fs')
```

`AgreementCodesPanel.tsx` is a client component that imports four Server
Actions (`issueCodeBatch`, `allocateCode`, `voidCode`, `searchAllocatees`)
from the bare `@Gezalink/api` barrel — a supported, documented Next.js
pattern (a file-level `'use server'` directive, which `agreement-codes.ts`
correctly has) **when the import resolves straight to that file**. It
doesn't here: it resolves to `packages/api/src/index.ts`, a 70-some-line
`export * from './X'` aggregator with no directive of its own, and Next
has to treat importing *anything* from an aggregator like that as importing
the whole module graph it statically re-exports — including `./ratelimit`,
which nothing in this specific component needs at all.

The `redis.ts` comment on the dynamic `import('ioredis')` is itself revealing
— it exists for a *different*, now-stale reason:

> "Historical note: before Phase 7 moved the portal off Cloudflare Workers,
> this also meant Workers got no rate limiting at all — `ioredis` is a TCP
> client, Workers cannot open a raw socket, and `REDIS_URL` was never set
> there. The dynamic `import()` below is a leftover from that... Now that
> both `apps/portal` and `apps/api` are plain Node processes, it is no
> longer load-bearing, **just harmless**."

Wrong, as of this build: a dynamic `import()` only changes *chunking*, not
whether the bundler must resolve the imported module's own `require()`
calls for whichever target (client or server) the reachable chunk belongs
to. Reachable from a client component via the barrel, Turbopack tries to
resolve `ioredis` for the browser and fails on the first Node builtin it
hits.

#### Why this wasn't caught by code review or the 78 other barrel importers

`enforceRatelimit`'s only real callers are three server-only Next.js route
handlers (`apps/portal/src/app/api/auth/{login,verify-2fa,resend-2fa}/route.ts`)
— **no client component anywhere calls it**; it was only reachable from one
because it shares a barrel with things that are legitimately client-facing.
Grepping found roughly 78 `'use client'` files importing *something* from
the bare `@Gezalink/api` barrel; this is the only one whose particular mix of
re-exported modules happens to pull in a package with top-level
`require('net')`-style Node builtins. The other ~77 likely tree-shake fine
today — but every one of them is exposed to the same class of failure the
moment anything else Node-only gets added anywhere in that 70-module barrel,
which is exactly why the package already has ~50 dedicated subpath exports
(`./lead-closure`, `./call-disposition`, `./public/tenant-account`, …) for
client-safe imports. The 78 bare-barrel imports are the incomplete tail of
that same migration, not a new problem — this phase just tripped over the
one member of that set that was actually load-bearing for the client.

#### The fix

Severed at the barrel, not at the 78 call sites — lower risk, and it fixes
every future import of anything else from the barrel too, not just this one
component:

1. Added `"./ratelimit": "./src/ratelimit.ts"` to `packages/api/package.json`'s
   `exports` map (mirroring the existing `"./redis"` entry one line above it).
2. Removed `export * from './ratelimit';` from `packages/api/src/index.ts`,
   with a comment recording why, so nobody re-adds it reflexively.
3. Updated the three actual callers to
   `import { enforceRatelimit } from '@Gezalink/api/ratelimit'` instead of
   pulling it off the barrel. All three are server-only route handlers;
   none needed any other change.

Deliberately did **not** touch `AgreementCodesPanel.tsx` or any of the other
77 bare-barrel importers — none of them need to change for this fix to work,
and auditing 78 files for which other ones are latently exposed is real work
or on Phase 12's "port RPCs" cleanup pass, not a Phase 10 side effect.

Rebuilding past this fix got `next build` through compile (70s) and
TypeScript (45s) and into static page generation (200 pages) — further than
it had ever gotten — before failing on an unrelated, second bug.

### 8.2 `/auth/reset-password` was missing a Suspense boundary around `useSearchParams()`

```
⨯ useSearchParams() should be wrapped in a suspense boundary at page "/[locale]/auth/reset-password"
Error occurred prerendering page "/en/auth/reset-password"
Export encountered an error on /[locale]/auth/reset-password/page: /en/auth/reset-password, exiting the build.
```

A standard, well-documented Next.js App Router rule
(`next build`'s own `missing-suspense-with-csr-bailout` message): a page that
calls `useSearchParams()` needs a `<Suspense>` boundary around the part that
calls it, so prerendering can emit a static shell and bail out to
client-side rendering for the part that actually needs the URL. The sibling
page `../verify-2fa/page.tsx` already has this — its default export is a
thin `<Suspense fallback={null}><Verify2faForm /></Suspense>` wrapper around
the real component. `reset-password/page.tsx`'s default export called
`useSearchParams()` (for the recovery `token`) directly, with no such
wrapper.

Fixed by applying the exact same split `verify-2fa` already uses: renamed
the component to `ResetPasswordForm`, and made the default export a
`Suspense`-wrapped shell around it. No other change — this is a structural
fix, not a logic change, and the component's behavior (loading → form →
success/expired states) is identical.

23 other files call `useSearchParams()` across the portal — mostly
components (`BrokersTable.tsx`, `search-bar.tsx`, `filter-sheet.tsx`, …), but
also one more page-level file, `admin/call-center/page.tsx`. None of them
surfaced an error in this run — `next build` stops at the first prerender
failure, so this is evidence the other call sites already sit under an
existing `Suspense` boundary somewhere in their route tree (most plausibly
the admin layout's own data loading boundary, or the marketplace route
group's), not proof that none of them could ever have this problem.
Confirmed only for the one route this run actually reached and fixed; not a
blanket audit of the other 23.

Re-verified: `apps/portal/Dockerfile` rebuilt clean end to end after both
8.1 and 8.2 — `next build` completed, printing the full route manifest (every
page's rendering mode: static/SSG/dynamic), the image exported, and a
running container answered `GET /api/health` with `{"ok":true}` within 15s
of start.

## 9. Standing the full stack up live: five more bugs, one of them severe

Everything above was found by building images in isolation. This section is
different: `docker compose up` on the real stack — `postgres` provisioned
through `infra/scripts/provision-selfhost-db.sh`, every other service
wired together, `nginx` on alternate host ports (18080/18443 — port 80/443
were already taken by something else in this shared sandbox; irrelevant on
a real VPS) — and then actually sending requests through it: `curl` through
`nginx` to both vhosts, the scheduler's own real `*/5` tick hitting `api`,
manual concurrent dispatches reproducing exactly what that tick does. Five
more bugs surfaced, none of them visible from any single Dockerfile or
config file in isolation — only from the services actually talking to each
other.

### 9.1 `/walarchive` was root-owned; the postgres process runs as uid 999

`archive_command` (postgresql.conf) failed every WAL rotation with
`cp: cannot create regular file '/walarchive/...': Permission denied`. A
fresh named Docker volume is root-owned; `postgres:17`'s server process is
not root. Fixed with a one-shot `walarchive-init` service (`chown 999:999
/walarchive`, `alpine:3.20`) that `postgres` now `depends_on` with
`condition: service_completed_successfully`. Re-verified: `ls -la
/walarchive` inside the container shows `postgres postgres` ownership, and
an actual WAL segment archived successfully on the first checkpoint.

### 9.2 Postgres was unreachable from every other container

`command: postgres -c config_file=...` **replaces** the whole config, not
extends it — so `postgresql.conf` had to carry every setting the container
needs, not just overrides. It didn't carry `listen_addresses`, so Postgres
fell back to its own hardcoded default (`localhost`) — invisible to
`pg_isready` (that healthcheck runs inside the same container, over the
Unix socket) but "Connection refused" for every other container's TCP
attempt. Added `listen_addresses = '*'`. `pg_hba.conf`'s `host all all all
scram-sha-256` (appended by the official image's entrypoint) was never the
problem — the socket wasn't listening on the network at all.

### 9.3 pgBouncer → Postgres backend auth: two more layers under that

Fixing 9.2 reached a *third* layer, pgBouncer-specific, found only by
actually authenticating through it:

1. **`unsupported startup parameter in options: role`.** pgBouncer rejects
   any startup parameter it doesn't recognize. `packages/database/src/
   client.ts` sends `options: '-c role=service_role'` on every connection.
   Fixed with `track_extra_parameters = role` in `pgbouncer.ini`.
2. **`server login failed: wrong password type`.** `entrypoint.sh`'s
   `userlist.txt` stored an md5 hash of the password — correct for
   pgBouncer's own client-facing auth, but Postgres 17's
   `password_encryption` default stores roles as SCRAM-SHA-256
   (`select rolpassword from pg_authid` confirmed it), and an md5 hash
   cannot be turned into a valid SCRAM response for the backend. Fixed:
   `entrypoint.sh` now writes the **plaintext** password (userlist.txt
   supports this; file stays `chmod 600`) and `pgbouncer.ini` sets
   `auth_type = scram-sha-256`, matching the backend.
3. **The role never actually applied.** Even past both of the above, a
   query through pgBouncer connected fine but `current_setting('role')`
   read `none`, not `service_role` — confirmed by comparing a direct
   Postgres connection (`-c role=service_role` works, `current_setting`
   correctly shows `service_role`) against the identical connection through
   pgBouncer (connects, but the role was never set). `track_extra_parameters`
   stops the *rejection*; it does not make pgBouncer forward an arbitrary
   `-c name=value` GUC assignment to the backend — pgBouncer only forwards
   the small set of GUCs Postgres itself reports via `ParameterStatus`
   (`client_encoding`, `TimeZone`, `application_name`, …), and `role` set
   via `-c` is not one of those. The fix that actually works regardless of
   pgBouncer: `ALTER ROLE gezalink_app SET role = 'service_role';`, added to
   `infra/postgres/selfhost/00-roles.sql`. Postgres applies a role's own
   `SET` defaults when it creates the backend *session* — once per pgBouncer
   backend connection, independent of which client's `options` triggered
   opening it. Re-verified through a freshly restarted pgBouncer:
   `current_setting('role')` reads `service_role` with no client-side
   options needed at all.

### 9.4 `api`/`portal` could start before pgBouncer was actually ready

`pgbouncer` had no healthcheck, so `api`'s `depends_on: { pgbouncer:
condition: service_started }` only waited for the container process to
launch — not for `entrypoint.sh` to finish (read the secret, hash the
userlist, exec pgbouncer) and actually bind 6543. Added a healthcheck
(`nc -z 127.0.0.1 6543`, since nothing in that image can run a real query —
no psql, see its Dockerfile) and changed both `api` and `portal` (which has
its *own* direct Prisma connection to pgBouncer, not routed through `api` —
it had no dependency on pgBouncer at all before this) to
`condition: service_healthy`. Real, but turned out not to be the cause of
§9.5 below — included here because it's a genuine race this stack could hit
on a slower VPS, confirmed by testing a 28-second-after-boot request
(ruling out the race for THIS particular symptom) separately from fixing
the race itself, which is still correct to have.

### 9.5 The severe one: `max: 1` starves every concurrent request, confirmed and fixed

Every cron dispatch timed out after exactly 10 seconds — not intermittently,
**every single time**, on a freshly provisioned, freshly booted, fully
networked, fully authenticated stack. `pg-pool`'s own timeout
(`connectionTimeoutMillis`), from `PrismaPgAdapter.startTransaction`.
Isolated, step by step: a bare `pg.Client` through pgBouncer connected in
31ms; the exact same `Pool` config `client.ts` uses (`options`,
`min/max/idleTimeoutMillis`, all of it) connected in 36ms; three sequential
`prisma.$transaction()` calls on a fresh pool succeeded in 344ms/6ms/5ms. No
single request through this stack was ever slow — it was never a
connectivity, auth, or protocol problem. It only failed on the real,
long-running `api` server process, every time, no matter how long after
boot.

The actual trigger: `apps/scheduler`'s `*/5` tick fires **three cron jobs
concurrently** (`contact-attempt-expiry`, `mirror-to-r2`, `jobs/drain` — see
`apps/scheduler/src/schedule.ts`). `packages/database/src/client.ts` set
`max: isProduction ? 1 : 15` — one pooled connection in production. The
comment directly above that line already explained, for *dev*, exactly the
failure this now reproduced in *production*: "a one-connection pool...
cannot service the concurrent queries... Prisma throws 'timeout exceeded
when trying to connect'." That reasoning was written when "production"
meant many short-lived serverless function instances, each fine with one
connection apiece. Phase 7 already replaced that with `apps/api` and
`apps/portal` as long-running Node containers — the exact shape the dev
comment was contrasting *against* — and nothing updated `max` to match.
With one connection and three concurrent transactions, two of them queue for
a slot that doesn't free in time and hang for the full
`connectionTimeoutMillis`, every time, regardless of server age or request
history. Confirmed directly: the identical request against the identical
stack succeeded in 511ms/87ms the moment `NODE_ENV` was set to anything
other than `production` (`max: 15`), with zero other changes.

Fixed: `max: isProduction ? 10 : 15`. Ten, not some larger number, because
`infra/pgbouncer/pgbouncer.ini`'s `default_pool_size = 25` is the real
ceiling, shared across every client connecting to it — `api` and `portal`
both running at 10 leaves headroom, not just enough for one of them alone.
Re-verified against the exact failure shape: the scheduler's three
concurrently-dispatched jobs, fired by hand with the real timing
(`wget & wget & wget & wait`), completed in 214ms total, all three
succeeding. A second round (two more concurrent jobs) completed in 107ms.
The real scheduler's own next tick, unmodified, dispatched all thirteen
jobs with `"msg":"dispatch ok"` and `status:200` on every one.

This is `packages/database/src/client.ts` — pre-existing application code,
not Phase 10 infrastructure — but it is exactly the kind of bug Phase 10's
runtime verification exists to catch: nothing in Phases 0–9's own tests ever
drove concurrent requests through a `max: 1` pool against a real pgBouncer,
because nothing before this phase stood the production topology up at all.

## 10. Everything under `infra/` — Phases 0 through 9's work — is untracked in git

Not a Phase 10 defect, but found while touching this directory and worth
surfacing loudly: `git ls-files infra/` returns **nothing**. Every file
`docker-compose.selfhost.yml`, `postgres/extracted/`, all of
`scripts/verify-phase*.sh` — the output of six prior phases — exists only in
this working tree, never committed. `git status infra/` collapses to a single
untracked `infra/` line for the same reason. This predates Phase 10 (nothing
in this phase's own work touched that), but it means all of that is one
`git clean`/lost-worktree away from being gone with no history to recover it
from. Flagging rather than fixing — committing it is a decision for whoever
owns this branch, not something to do silently as a side effect of a Phase 10
findings doc.

## 11. What even the live stack-up did NOT verify

§9 stood up every service — provisioned database, authenticated pgBouncer,
nginx proxying both vhosts, the real scheduler dispatching all thirteen
jobs — in this sandbox, on alternate nginx ports (80/443 were already taken
by something unrelated here) and a self-signed dummy certificate. What that
still doesn't cover, because it genuinely can't in this environment: TLS
issuance actually succeeding against Let's Encrypt (needs a real public
domain pointed at a real IP), `infra/scripts/restore-drill.sh` against a
real R2 bucket (§4's retention logic was verified against a local
filesystem stand-in, not real R2 credentials), sustained load over hours or
days, and anything Phase 11's actual rehearsal is for. `verify-phase10.sh`
itself still only does the static checks §0 describes — the live
verification in §9 was a one-time manual pass in this session, not
something the gate script re-runs.
