# Stage 4: Operability

Goal: failures in background work are seen and recoverable without SQL. Crons scale with the data and never run unlocked. Probes tell the truth. The SQL surface can be re-extracted from the self-hosted database. All four phases are independent.

## R4.1 Outbox dead letters are visible and replayable

- **Type:** build
- **Resolves:** AUD-012
- **Depends on:** R1.3

**Goal & scope.** A parked job (`deferred_at`) shows up in the health report within one cycle, raises an alert, and can be replayed or discarded by an Admin from the console. **Out of scope:** the `erpnext.*` kind (R7.2 removes it).

**Target.**
- `apps/api/src/cron-health.ts` and `apps/api/src/routes/internal/index.ts` (the health payload);
- `apps/scheduler/src/alerts.ts` + tests;
- a new migration with `_outbox_deferred_summary()` and `_outbox_replay(p_ids bigint[], p_action text)`, both starting with `_require_staff('admin')` and auditing;
- `packages/api/src/modules/admin/{outbox.ts,actions.ts}`;
- the portal page `apps/portal/src/app/[locale]/admin/system/jobs/page.tsx`, `apps/portal/lib/route-rules.ts`, `apps/portal/lib/sidebar-nav.ts` + `sidebar-nav.test.ts`;
- `docs/ops/admin-console.md`.

**Steps.**
1. The health report gains `outbox.deferred = { count, oldest, by_kind }`, excluding kinds `isDeferredKind` keeps for later. It is unhealthy when a kind that has a handler has parked rows.
2. The scheduler alerts on it, with the same once / 6-hourly / recovery semantics as the job alerts.
3. Console page (Admin only): kind, attempts, created, `last_error` (truncated, no payload). **Replay** sets `deferred_at = NULL, attempts = 0, claimed_at = NULL`, keeping the id so handlers stay idempotent. **Discard** sets `done_at` with `last_error = 'discarded by <staff id>'`. Both write an audit row.
4. Runbook: when to replay, and when to discard (for example a notice about a listing that no longer exists).

**Edge cases.** Replay is refused for a kind with no handler. The page never shows `payload` (it may hold an email address).

**Verification & acceptance.**
- `cron-health` unit tests: deferred rows counted, `erpnext.*` ignored.
- A DB test of the two functions: Admin allowed; Moderator and Finance refused; audit rows written.
- Scheduler alert tests.
- Manual: force `invoice.render` to fail five times on a scratch stack, then see it on the page, replay it, and the PDF appears (or named as not run).

## R4.2 Saved-search alerts: paged, bounded, and never unlocked

- **Type:** build
- **Resolves:** AUD-013
- **Depends on:** R1.3

**Goal & scope.** The hourly `notify-saved-searches` run is O(pages), finishes inside the cron transaction's timeout, and reports what it did. The same timeout trap is closed for every job. **Out of scope:** alert semantics (frequency, dedupe key) stay identical.

**Target.** `packages/api/src/cron/notify-saved-searches.ts` + test, `apps/api/src/routes/internal/index.ts` (the per-job `timeout` and the `CRON_JOBS` spec), `apps/api/src/cron-health.ts` if the result shape is read there.

**Steps.**
1. Select only **due** searches in SQL (frequency from `filters->>'alert_frequency'`, the `notify` legacy flag, `last_notified_at`), paged by id, 500 at a time, ordered `last_notified_at NULLS FIRST`, so nothing starves.
2. Bounded concurrency for the counts (for example 8 at once).
3. A **run budget** below the transaction timeout (for example 4 minutes): stop, report `budget_exhausted: true`, and let the next hour continue.
4. Report `{ scanned, due, alerted, budget_exhausted }` into the `cron_runs` result.
5. For every job: give each `CRON_JOBS` entry an explicit `timeoutMs`, used for the `$transaction` timeout, and require the job's own budget to be smaller. Record in `routes/internal/index.ts` that a job doing work through the global client must keep inside the budget, because the lock ends with the transaction.

**Edge cases.** The dedupe key is unchanged, so a crash mid-run cannot double-alert. A budget stop is not a failure (`ok` with the flag).

**Verification & acceptance.** The existing tests pass unchanged. New tests: 1,200 searches with a page size of 500 means three pages; the budget stops the run and the next run resumes; only due searches are counted. A timing run on the `infra/load` fixture is recorded in `deviations.md`.

## R4.3 Readiness probes

- **Type:** build
- **Resolves:** AUD-034
- **Depends on:** R1.3

**Goal & scope.** `/health` stays a cheap liveness check. A new `/ready` (api) and `/api/ready` (portal) check Postgres (`SELECT 1` through the pool, 2 s timeout) and Redis (`PING`), and answer 503 when either fails. **Out of scope:** checking external providers (R2, email, SMS).

**Target.** `apps/api/src/server.ts`, `apps/portal/src/app/api/ready/route.ts` (new), `infra/docker-compose.prod.yml` healthchecks (point them at the readiness URL, with a sensible `start_period`), `apps/portal/src/middleware.ts` matcher (`/api/*` is already excluded), tests.

**Steps.**
1. Add the routes. Do not log on every probe; log the first failure and the recovery.
2. Compose healthchecks use the readiness URL. nginx keeps routing on container health.
3. The scheduler's health poll can include `/ready` (optional).

**Edge cases.** A database blip makes the container unhealthy, and `restart: unless-stopped` does not restart on unhealthy (Docker only reports it). This is wanted: no restart storm. Document it.

**Verification & acceptance.** Unit tests: the route answers 200 with fakes up and 503 with either down. Local compose: stopping Postgres turns the api container unhealthy within the interval (or named as not run).

## R4.4 Self-hosted SQL extraction

- **Type:** tooling
- **Resolves:** AUD-035
- **Depends on:** R1.3

**Goal & scope.** `infra/scripts/extract-live-sql.sh` works against the self-hosted Postgres 17 (production, staging and the dev replica), so `infra/postgres/extracted/` can be refreshed after the Stage 5 release. **Out of scope:** running it against production (that is R5.6's post-deploy step, with the owner).

**Target.** `infra/scripts/extract-live-sql.sh`, `infra/postgres/extracted/README.md`, the generators that read it (`apps/api` `generate:signatures`, `infra/scripts/generate-baseline.sh`), a smoke test or script check.

**Steps.**
1. Add a `--selfhost` mode (or detect the missing `cron` schema). It skips `cron.job` and the Supabase-only schemas, and writes `cron-jobs.txt` as empty, with a note.
2. Accept the connection as `docker exec <container> psql …` or a URL, matching how production is reached (`docker exec gezalink-prod-postgres-1 psql -U postgres -d gezalink`).
3. Run it against a scratch database built from `roles.sql` + `migrate deploy` (all migrations). Diff the result with the committed files. The difference is expected (Stages 3–7) and is **not** committed here; it is committed after production is extracted (R5.6).

**Verification & acceptance.** The script completes against the scratch DB, and `pnpm generate:api` run with its output produces a deterministic result (recorded). The README documents both modes.

## Exit gate

- R4.1–R4.4 done; `pnpm test` green; the scheduler tests green.
- A forced dead letter appears in the health report and the console on a scratch stack.
- Trailer: `Dec13-Gate: 4`.
