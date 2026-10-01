# Phase 9 findings — the scheduler

**Status:** Phase 9 complete. Includes two Phase-3-era defects this phase's
testing found and fixed (§0.1, §0.2). **Gate CLOSED** — all five exit
criteria met, including `cron.unschedule('showing-reminder-15min')`, run
against the live project (`axsprpztosatvolqnyvm`) on 2026-09-30; `cron.job`
verified empty afterward (§1).
**Run:** 2026-09-30, branch `portal-audit-fixes`.
**Companion to:** [`migration-to-rest-api.md`](./migration-to-rest-api.md) §12,
[`phase-1-findings.md`](./phase-1-findings.md) §2.1 (the live `pg_cron` count),
and [`phase-3-findings.md`](./phase-3-findings.md)'s "The thirteenth cron job
cannot move yet" (§6), which this phase closes out.

Reproduce with:

```bash
pnpm --filter @Gezalink/scheduler test
pnpm --filter @Gezalink/api-server test
```

---

## 0. Summary

`apps/scheduler` is built: a `node-cron` process with no dependency on
`@Gezalink/api`, `@Gezalink/database` or `@Gezalink/auth` — it POSTs
`apps/api`'s existing `/internal/cron/:job` and `/internal/jobs/drain` routes
over plain `fetch`, on the schedule in `apps/scheduler/src/schedule.ts`. The
cron *logic* Phase 3 already exposed does not change; this phase only adds the
caller the plan always intended, plus the one job Phase 3 deliberately left
out (`notifications`, §3 below).

Three things did not match the plan. Two of the three rows below (§0.1, §0.2)
are real defects this phase's end-to-end testing caught in Phase 3's existing
code — not introduced by this phase, only found by it, because nothing before
this phase had ever driven a real request past the auth check on
`/internal/cron/*`. The third is one of the plan's own numbers, already
corrected once before this phase even started:

| Plan said (§12) | Reality | Where |
|---|---|---|
| `apps/api`'s twelve cron routes work; only wiring a caller remained | **They 500'd.** `import 'server-only'` cannot resolve outside Next's bundler | §0.1 |
| "Add overlap guards (a Redis lock per job)" — implying the existing Postgres lock needs Redis backup | It needed a real fix first, just not that one: **the lock/unlock pair could silently land on different Postgres sessions**, risking a permanently stuck lock, not (as first suspected) a double-run. Fixed by pinning both to one session — still no Redis, now actually solid | §0.2, §2 |
| "5 `pg_cron` jobs" to port and check for overlap | **1** live job — already established in [`phase-1-findings.md`](./phase-1-findings.md) §2.1, before Phase 3 was even built | §1 |

### 0.1 Every cron job 500'd through `apps/api` until this phase — `'server-only'` doesn't exist outside Next

`packages/api/src/cron/*.ts` and several of their dependencies
(`observability.ts`, `storage/r2.ts`, …) carry `import 'server-only';` at the
top — a Next.js convention that throws if the module is bundled into a client
component. It works in the portal because Next's bundler special-cases the
bare specifier `server-only` and aliases it to a vendored no-op. `apps/api` is
a plain Fastify/Node process with no bundler, so that specifier was simply
**unresolvable**: `Cannot find module 'server-only'`, caught by the route
handler's `try`, logged, and returned as a generic `500 internal_error` —
exactly the shape a real failure takes, so nothing before this phase's manual
smoke test (§4) distinguished it from `apps/api` working correctly. Confirmed
against the live `apps/api` process: `offer-expiry`, `notifications`,
`sla-breach`, and every other job carrying the import all 500'd identically,
which rules out anything specific to the new `notification-retry.ts` file —
this predates Phase 9 and affects every job Phase 3 registered.

**Fixed two ways, both required:**

1. `server-only` is now a real dependency of `packages/api`
   (`pnpm add server-only --filter @Gezalink/api`) so the bare specifier
   resolves at all, instead of `MODULE_NOT_FOUND`.
2. Resolving it isn't enough — the real `server-only` package's default
   export **throws unconditionally** (`"This module cannot be imported from a
   Client Component module"`); only its `react-server` conditional-exports
   branch is a no-op, and only Next's bundler sets that condition on its own.
   `apps/api/package.json`'s `dev`/`start` scripts now pass
   `tsx --conditions=react-server`, which asks Node's own conditional-exports
   resolution for the same branch. Verified directly:
   `node --conditions=react-server -e "require('server-only')"` returns
   cleanly from inside `packages/api`; without the flag it throws.
   `apps/scheduler` needs neither change — it never imports these files.

This was not exercised by any existing test. `route-surface.test.ts` only
asserted 401/404 shape (auth gating, unknown job), never a real 200 from a
valid secret — precisely because doing so needs a database, which is why it
surfaced `CRON_JOB_NAMES` as a static test rather than an integration one. §4
records what was actually run to confirm the fix, and the two new
database-gated tests added to `route-surface.test.ts` (§0.2 covers the
second) exercise it going forward.

### 0.2 The lock and its unlock could run on different Postgres sessions — chased as a double-run bug, turned out to be a stuck-lock bug

Once §0.1 was fixed, a first version of a "fires twice concurrently, one gets
429" test (`Promise.all` of two `app.inject()` calls against the same job)
intermittently got `[200, 200]` instead of `[200, 429]` — both callers running
the job. That looked exactly like the failure mode the plan's "add a Redis
lock" instinct was worried about, so the first fix attempt wrapped the
route's lock → job → unlock sequence in `prisma.$transaction(...)` to pin one
Postgres session for the whole request (`apps/api/src/routes/internal/index.ts`).

That fix did not make the flaky test reliable. Adding `pg_backend_pid()`
logging around the lock/unlock calls settled it: **the two `app.inject()`
calls never actually overlapped inside Postgres.** `sla-breach` runs in
single-digit milliseconds against an empty dev database, so one call's full
lock → run → unlock → commit routinely finished before the other's lock query
was even issued — two legitimately sequential runs, both correctly returning
200. `Promise.all` guarantees two promises start on the same tick; it does
not guarantee the database work inside them overlaps, and asserting `[200,
429]` on that assumption was simply wrong. That test was rewritten (see
`route-surface.test.ts`, "is locked out while another session holds the
job's advisory lock") to hold the lock deterministically instead of racing
for it, rather than shipped in a state that fails on its own timing roughly
half the time.

The first version of *that* replacement test was also wrong, in an
instructive way: it took the lock with a bare `prisma.$queryRaw` before
calling the route, expecting the route to see the lock held and return 429 —
and got 200, **every single time (8/8)**, not intermittently. A bare
`$queryRaw` returns its connection to the pool the instant that one statement
finishes, even though the advisory lock it just took is still held at the
Postgres session level. The very next `$transaction` call — the route's own —
could then be handed that exact idle connection, and a session re-acquiring
a lock it already holds is a no-op success (advisory locks are re-entrant per
session): the route sees `locked=true` and runs, no violation of anything
from Postgres's point of view.

That is not a test bug that happens not to matter — it is the shape of the
**real, pre-existing risk** in the original (pre-Phase-9) code, restated: the
old route took the lock with a top-level `prisma.$queryRaw`, ran the job, then
released it with a top-level `prisma.$executeRaw`, as three independent pool
checkouts with nothing pinning any of them to the same session. If the
*unlock* ever landed on a different connection than the *lock* did — entirely
possible with the same pool-recycling behavior the test just demonstrated —
`pg_advisory_unlock` on a session that never took the lock silently returns
`false` and releases nothing. The lock stays held by whatever session
originally took it, which sits back in the pool and can keep re-granting
itself that same lock indefinitely. The failure mode is not two callers
racing — it is a job that can get permanently stuck returning `429` forever,
with no error anywhere, until that specific connection happens to close. This
is a more serious defect than the one originally chased, and a quieter one:
nothing would have looked wrong until a job simply stopped running.

**The fix that actually matters** is the one already made: `$transaction`
pins one session for the lock, the job body's *call* (not its internal
queries — `run()` still uses the plain `prisma` singleton, which is fine; only
the lock/unlock pair needs pinning), and the unlock, so they are always the
same session and unlock always releases what lock took. Verified with the
corrected, deterministic test: holding lock 2005 (`sla-breach`) inside the
test's own `$transaction` — pinning the test's connection exactly the way the
route now pins its own — makes the route's concurrent call reliably return
429 (8/8 runs), and releasing it makes the same call reliably return 200.

**Scope decision, not an oversight:** `apps/portal/src/app/api/cron/*/route.ts`
carries the identical unpinned lock/unlock pattern and was not touched. Those
routes are legacy — Phase 7 and 9 remove them together once the scheduler is
the only caller — so fixing them means editing code with a known deletion
date for a risk that is real but has not been observed causing an incident.
Noted in `CLAUDE.md` so nobody copies the old pattern into new code before
that deletion happens.

---

## 1. The live database has one `pg_cron` job, not five — established in Phase 1

`phase-1-findings.md` §2.1 already found this while explaining why the
self-hosted Postgres image installs neither `pg_cron` nor `pg_net`: the
plan's §1.4 assumed a `pg_net` trigger and `watermark_retry_15m` cron job
that were never actually applied to the live database (a migration recorded
as applied but never run — "the same class of defect as the
`recently_viewed` bug in Phase 0 §2.1"), and `pg_net`'s only real live
consumer turned out to be `showing-reminder-15min`, which that finding
already flagged as pointing at a dead Vercel URL and said outright: **"Phase
9 reimplements it in the Node scheduler."** This section is that
reimplementation; nothing here is a new discovery, only confirmation and the
follow-through the plan's §12 never got adjusted for — it still said "5" and
"check for overlap" months after §1.4 had already been corrected to "1."

Re-confirmed via `infra/postgres/extracted/cron-jobs.txt` (extracted
2026-09-28, from the live project via `DIRECT_URL`), which contains exactly
one row:

```
1|showing-reminder-15min|*/15 * * * *|true|
  select net.http_post(
    url := 'https://geza-link-portal.vercel.app/api/cron/showing-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
```

The four SQL-scheduled jobs in `20260613000002_listing_lifecycle_triggers/migration.sql`
(`listing_demotion_30d`, `listing_soft_delete_60d`, `listing_archive_90d`,
`listing_boost_expiry`) and the `watermark_retry_15m` job in
`20260613000003_media_pipeline/migration.sql` do not appear in `cron.job` —
`repo-cannot-rebuild-live-db` territory (per this repo's own CLAUDE.md: the
repo's migration files describe intent, not necessarily what was ever run
against the live project). There is nothing to check for overlap with
`cron/listing-lifecycle.ts` or `cron/boost-expiry.ts` because they were never
live opponents in the first place.

`showing-reminder-15min` **already points at a dead host.** `geza-link-portal.vercel.app`
predates even the Cloudflare Workers deploy CLAUDE.md currently describes as
current — the portal has not been on Vercel for multiple phases. This `pg_cron`
job has been firing every 15 minutes, hitting a URL nothing answers, since
before this migration started. It duplicates `showing-reminder` on the exact
schedule `apps/scheduler` now also drives (correctly, against `apps/api`), so
retiring it changes nothing observable — the Node-side job was always the one
actually running.

**Run 2026-09-30**, against the live project (`axsprpztosatvolqnyvm`):

```sql
select cron.unschedule('showing-reminder-15min');  -- → true
select count(*) from cron.job;                     -- → 0
```

This was a live production statement, not a migration — `cron` is a Supabase
extension schema outside `schema.prisma`'s scope, so nothing in this repo runs
it unattended. Confirmed against `cron.job` directly afterward rather than
trusting the `unschedule` call's return value alone.

---

## 2. Why no Redis lock was added

The plan's instinct — "a single-instance `node-cron` won't double-fire, but a
restart mid-job could" — is correct as a risk, but the mitigation already
exists one layer down, *now that §0.2's fix pins the lock and its unlock to
the same Postgres session*. `apps/api/src/routes/internal/index.ts`'s
`POST /cron/:job` handler:

```ts
return prisma.$transaction(async (tx) => {
  const [{ locked }] = await tx.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${spec.lockId}) as locked
  `;
  if (!locked) return reply.code(429).send({ data: null, error: 'already_running', message: 'already_running' });
  // ... run the job, then `tx.$executeRaw` the unlock, same session throughout
});
```

is what makes a duplicate caller — whether that's the portal's old route and
`apps/api` running concurrently during the Phase 7/9 transition, or
`apps/scheduler` retrying after a restart — get a clean 429 instead of running
the job twice, and, just as importantly, makes the eventual unlock reliable
rather than a coin flip on which pooled connection Prisma hands out next
(§0.2). That covers the restart-mid-job case exactly as well as a Redis lock
would: the scheduler restarting and re-dispatching a job that is still in
flight hits the same advisory lock the still-running request holds, and
loses — verified with a deterministic test (§0.2, §4), not just argued.

A Redis lock in `apps/scheduler` would therefore duplicate protection that
already exists, at the cost of a new failure mode (the two locks disagreeing,
or the scheduler's lock outliving a crashed dispatch with no TTL discipline).
`apps/scheduler/src/dispatch.ts` documents this decision inline. If a second
scheduler *instance* is ever run concurrently (not the plan for Phase 9 or
Phase 10 — one `scheduler` service, `restart: unless-stopped`), the Postgres
advisory lock is still the correct place to add that protection, not a new
one in the caller.

---

## 3. `notifications` — the thirteenth job, now portable

Phase 3 registered twelve of the portal's thirteen `/api/cron/*` routes in
`CRON_JOBS` and left `notifications` out on purpose, recording why in that
file's comment: `processNotificationRetries()` lived in
`packages/api/src/notifications.ts`, which carries `'use server'` and
`import { revalidatePath } from 'next/cache'` — unimportable from a plain Node
process, the same constraint phase-2-findings §3.1 hit with `sendSms`.

This phase does the extraction `sms.ts` got in Phase 2:
`packages/api/src/cron/notification-retry.ts` is new, has no `'use server'`
and no `next/*` import, and holds `processNotificationRetries` plus the
`sendTelegram`/`sendWhatsApp` provider stubs (moved out of `notifications.ts`,
which had been the only place they lived). `notifications.ts` imports all
three back — `sendTelegram`/`sendWhatsApp` for `dispatchNotification` and
`retryNotification` (the admin-triggered single-log retry, which stays in
`notifications.ts` since it calls `revalidatePath`), and `processNotificationRetries`
re-exported so existing callers (the portal's now-legacy
`/api/cron/notifications` route, and any admin server action importing it via
`@Gezalink/api`) are unchanged. The dependency stays one-way, as the header on
both files says: neither `sms.ts` nor `notification-retry.ts` may import
`notifications.ts`.

`apps/api/src/routes/internal/index.ts` registers it as the thirteenth
`CRON_JOBS` entry, lock id `1001` — transcribed from the portal route's own
`pg_try_advisory_lock(1001)`, same reasoning as the other twelve.
`apps/api/src/__tests__/route-surface.test.ts` was updated from asserting
`notifications` is *absent* (Phase 3's correct state) to asserting all
thirteen ids are present and distinct.

---

## 4. Verification

```
pnpm --filter @Gezalink/api type-check    # 1 pre-existing, unrelated error (cache-revalidation.ts,
                                           # RequestInit.cache — not touched by this phase)
pnpm --filter @Gezalink/api test          # 265 passed
pnpm --filter @Gezalink/api-server type-check
pnpm --filter @Gezalink/api-server test   # 251 passed, 275 with DATABASE_URL set (route-surface:
                                           # 13 jobs, 13 distinct lock ids, real job execution,
                                           # deterministic lock contention — §0.2)
pnpm --filter @Gezalink/portal type-check # clean
pnpm --filter @Gezalink/scheduler type-check
pnpm --filter @Gezalink/scheduler test    # 4/4 — schedule/apps-api job-name parity,
                                           # no job double-scheduled, jobs/drain on
                                           # the */5 tick, valid distinct cron exprs
```

The two database-gated tests in `route-surface.test.ts` that exercise a real
job (added this phase) were each run 8–12 times back to back while diagnosing
§0.2, specifically to rule out flakiness before trusting them — both are
reliable now; see §0.2 for the two earlier versions that weren't and why.

Plus a real end-to-end run, against `docker compose -f infra/docker-compose.selfhost.yml`'s
Postgres and a live `apps/api` (`tsx watch --conditions=react-server src/index.ts`,
dev `CRON_SECRET` in both `.env`s, neither committed):

- All 13 `POST /internal/cron/:job` targets returned `200` with a real result
  body (this is what caught §0.1 — every one of them 500'd before the fix).
- `POST /internal/jobs/drain` returned `200` with an empty claim (no rows).
- `POST /internal/cron/not-a-job` returned `404`.
- `apps/scheduler/src/dispatch.ts` itself (not curl) called against the live
  API: same `200`s, plus a `404` for a deliberately-wrong job name.
- `apps/scheduler/src/index.ts` boots, logs all 9 schedule entries / 14
  targets (13 jobs + drain), and drains cleanly on `SIGTERM`.
- Genuinely concurrent real HTTP requests (two backgrounded `curl` processes,
  not `Promise.all`) against `sla-breach`, repeated: mostly `[200, 429]`, but
  occasionally `[200, 200]` — `pg_backend_pid()` logging showed these were
  never real overlap, just two fast, fully-sequential runs (§0.2). No trial,
  with or without the fix, ever showed evidence of an actual double-run.

---

## 5. Exit criteria against §12

| Criterion | Status |
|---|---|
| All 13 cron routes fire on schedule | ✅ verified live end-to-end (§4) — this is also what surfaced and fixed §0.1 |
| `cron.job` empty | ✅ `cron.unschedule('showing-reminder-15min')` run against the live project 2026-09-30; `select count(*) from cron.job` verified `0` afterward (§1) |
| `vercel.json` and `cron-entry.ts` deleted | Already gone in this branch's working tree (Phase 7, in progress separately — not this phase's work) |
| `job_outbox` drains | ✅ `/jobs/drain` scheduled on the `*/5` tick alongside the other fast jobs; verified live (§4) |
| Each job idempotent under a duplicate fire | ✅ fixed and verified deterministically (§0.2), not just inherited on paper — the pre-existing lock/unlock pairing had a real stuck-lock risk under connection pooling, closed by pinning both to one session |
