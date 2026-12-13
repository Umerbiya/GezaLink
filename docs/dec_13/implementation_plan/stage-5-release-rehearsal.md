# Stage 5: Release rehearsal and the production release

Goal: prove the merged result of Stages 1–4 on production-shaped infrastructure and data, then ship it in one rehearsed window. This is the v2 plan's missing staging work (Stage 4/5/6 gates, S7.2's "on staging" items) plus the release itself. **Every server step is done by, or with the explicit go-ahead of, the owner**; an agent prepares scripts, runbooks and checklists and reads the outputs.

## R5.1 Staging environment

- **Type:** ops
- **Resolves:** AUD-001
- **Depends on:** R1.1, R1.2, R1.3
- **Decision:** DEC-4

**Goal & scope.** A staging stack with the production topology and **nothing shared** with production. **Out of scope:** data (R5.2).

**Target.** `infra/docker-compose.staging.override.yml` (new) or a separate host's compose project; `infra/env/*.env.example` (a staging column in the comments); a new `docs/dec_13/release_runbook.md` (started here, completed by R5.2–R5.6).

**Steps.**
1. DEC-4: a separate host, or `-p gezalink-staging` on the VPS with its own volumes, network, ports and Traefik/nginx host name. On the shared VPS, touch only `gezalink-staging-*`, never `gezalink-prod-*`.
2. Separate secrets: `BETTER_AUTH_SECRET`, `CRON_SECRET`, a Redis instance, an Upstash database (or none until R8.2), an R2 bucket pair, an email sandbox (or `EMAIL_ENABLED=false`, see R2.1), an SMS provider in test mode (or none, so OTP shows in logs only with `NODE_ENV` caveats).
3. Images built from the release-candidate commit (the PR head after Stages 1–4 merged).

**Edge cases / safety.** Staging must never send to real people. Disable push (no Expo access token, or a test project) and SMS.

**Verification & acceptance.** Each service is healthy (R4.3 readiness if merged); a smoke list (portal home, `/v1/config`, staff sign-in with an emailed code to the sandbox) is recorded in the runbook.

## R5.2 Rehearse the migration window on an anonymized production dump

- **Type:** ops
- **Resolves:** AUD-001
- **Depends on:** R5.1
- **Decision:** DEC-4

**Goal & scope.** Apply the exact set of forward migrations production will receive (`20261201160000` onward, 24+ including Stage 3's new ones) to a copy of production, measure it, and turn it into the production runbook with go/no-go points.

**Target.** A new `infra/scripts/anonymize-dump.sql`, a new `infra/scripts/rehearse-release.sh`, `docs/dec_13/release_runbook.md`.

**Steps.**
1. The owner takes a fresh production dump (Postgres 17 `pg_dump -Fc`) and copies it to staging.
2. `pg_restore` with privileges (the S7.2 drill method), then `anonymize-dump.sql` **before any app container starts**: emails → `u+<id>@staging.invalid`, phones → a reserved test range, names → "User <n>", `telegram_username` → NULL, push tokens deleted, Better Auth sessions deleted, password hashes replaced.
3. `rehearse-release.sh`:
   - `prisma migrate status`;
   - `migrate deploy`, timing each migration (`\timing`, `log_min_duration_statement`);
   - record lock waits (the S7.2 indexes lock `listings` writes; the S3.2 migration enqueues one analyze job per photo);
   - row counts before and after for the core tables;
   - `infra/scripts/verify-v2-migration.sh`;
   - the guard graph check.
4. Drain the outbox that the migrations enqueued, and measure the time.
5. Write the production runbook:
   - the exact commit, and the migration list (`ls` at that commit);
   - the downtime estimate;
   - go/no-go checks after each step;
   - the rollback: restore the pre-deploy dump. The migrations are not reversible, so the dump is the rollback.

**Edge cases / safety.** A migration that fails on real data is fixed with a **new** migration (or an edit before anything reaches production, with the R1.4 order rule). Never hand-edit production.

**Verification & acceptance.** A rehearsal log with per-migration timings and counts, committed under `docs/dec_13/rehearsal/` (no personal data). The runbook is reviewed and approved by the owner.

## R5.3 v2 exit gates on staging (Stages 4, 5 and 6)

- **Type:** ops
- **Resolves:** AUD-001, AUD-019
- **Depends on:** R5.2

**Goal & scope.** Run the v2 plan's open exit gates on staging with the flags on and `billing_enforce` on for the purchase checks, and record `Gate-Passed: 4`, `5`, `6` in the v2 tracker. **Out of scope:** switching anything on in production.

**Target.** `infra/scripts/v2-gates/stage-{4,5,6}.sh`, `docs/nov_30/stage_{4,5,6}_status.md` (gate sections), `docs/nov_30/STATUS.md` (via `pnpm v2:status`).

**Steps.** Follow each gate's checklist in `docs/nov_30/implementation_plan/stage-{4,5,6}-*.md`:
- Stage 4:
  - purchase → listing with `billing_enforce` on;
  - the three boost products;
  - the clock-shifted subscription run (shift the DB clock on staging only, or use the tick functions with explicit times);
  - invoice PDFs in en and am from the real staging bucket;
  - the Finance console flow.
- Stage 5:
  - chat between two devices in real time (web + app);
  - offers and viewings end to end;
  - phone reveal;
  - a digest delivered to the sandbox.
- Stage 6: each staff role completes its runbook tasks without SQL.

Record failures as v2 phase reopenings with the evidence.

**Verification & acceptance.** Gate evidence files under `docs/nov_30/stage_<n>_gate/` (or the archive path the v2 plan uses), and `Gate-Passed: 4, 5, 6` trailers.

## R5.4 Load test and replica sizing

- **Type:** ops
- **Resolves:** AUD-015
- **Depends on:** R5.2

**Goal & scope.** Run the S7.2 load scripts on staging with one and then two `api` replicas, decide the production replica count, and measure free-text search for R8.1. **Out of scope:** the search rework itself.

**Target.** `infra/load/*.js`, `infra/docker-compose.prod.yml` (`api` replicas or a second service behind nginx), `docs/nov_30/stage_7_status.md` (the numbers), `docs/dec_13/release_runbook.md`.

**Steps.**
1. Run `search.js` (feed paged and legacy), the detail page, the SSE soak (2,000 connections), and the send path, each with 1 and with 2 replicas.
2. With two replicas, confirm that SSE delivery and push suppression behave (presence is per replica, by design).
3. Record the S7.2 targets (p95 search < 400 ms, p95 send < 250 ms, the feed at 50/s) as met or missed. If missed, the owner decides whether to launch with the measured numbers.
4. Set the production replica count in compose, with nginx upstream config if needed.

**Verification & acceptance.** k6 summaries are committed (no personal data), the decision is recorded, and the compose change is merged.

## R5.5 Disaster recovery drill and alerting

- **Type:** ops
- **Resolves:** AUD-018
- **Depends on:** R5.1

**Goal & scope.** Prove recovery from the real nightly backup and prove that alerts reach a human. **Out of scope:** changing the backup design.

**Target.** `infra/scripts/restore-drill.sh`, `docs/ops/backups.md`, `infra/env/scheduler.env` (`ALERT_WEBHOOK_URL`, owner sets it), `docs/dec_13/release_runbook.md`.

**Steps.**
1. The owner runs `restore-drill.sh` against the latest production nightly dump from R2, restoring into staging. Record the time to restore and the v2 security-model checks.
2. Set `ALERT_WEBHOOK_URL` on staging and production. Prove one alert end to end: stop the staging scheduler past a job's `maxGapMinutes`, receive the alert, restart, receive the recovery.
3. Write the RTO and RPO observed into `docs/ops/backups.md`.

**Verification & acceptance.** The drill log, an alert screenshot or the webhook's delivery log, and the updated backups doc.

## R5.6 Production release window

- **Type:** ops
- **Resolves:** AUD-001
- **Depends on:** R5.2, R5.3, R5.4, R5.5

**Goal & scope.** Ship the rehearsed commit to production by the runbook, then confirm it. The owner executes. **Out of scope:** switching on billing (R6.1), store releases (R6.2).

**Target.** `docs/dec_13/release_runbook.md` (execution log appended), `infra/postgres/extracted/` (re-extracted with R4.4's mode), `docs/nov_30/stage_7_status.md`, CLAUDE.md (the "not on production yet" sentences).

**Steps.**
1. Pre-deploy: the go-ahead from the owner, then the production dump, verified (`pg_restore --list`).
2. Deploy per the runbook: `migrate deploy` with an inline `DIRECT_URL`, then the images. R7.3's `push_subscriptions` drop rides this window if it is merged.
3. Post-deploy checks from the runbook: health, readiness, `/v1/config`, staff sign-in, one listing submit in the free window, the cron health report all `ok` within an hour, and the outbox drained.
4. Revoke staff sessions (the `todo_v2.md` item) and confirm `REDIS_URL` and email on the hosts.
5. Re-extract `infra/postgres/extracted/` from production (R4.4), run `pnpm generate:api`, and commit.
6. Update CLAUDE.md and the stage status files: Stages 3–7 are on production as of the date.

**Edge cases / rollback.** A failed go/no-go means restoring the pre-deploy dump and the previous images, per the runbook. Feature flags stay off except what the launch plan turns on.

**Verification & acceptance.** The execution log is committed; the post-deploy checks pass; `infra/postgres/extracted/` is refreshed; the CLAUDE.md wording is updated.

## Exit gate

- Production runs the release commit; the v2 Stage 4/5/6 gates passed on staging; DR proven; alerts proven.
- Trailer: `Dec13-Gate: 5`.
