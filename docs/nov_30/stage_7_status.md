# Stage 7 status: hardening and launch

Updated as each phase lands. Plan: `implementation_plan/stage-7-launch.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

> **Production (dec-13 R5.6, 2026-12-17):** Stages 3 to 7 are on production. All 31 migrations through `20261223100000_v2_cfg_member_execute` were applied in the release window and the new images are running (`docs/dec_13/release_runbook.md` Part F). The "not on production" wording in the phase sections below is the state when each phase landed and is kept as history. All nine `v2_*` feature flags are still OFF on production.

## S7.1 Security review

**Built on the S2.5 baseline plus S3.1 to S6.6, not on production.** The findings, fixes and the accepted list are in `security_review.md`. The migration `20261214100000_v2_security_review` changes grants and one function; it applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, 22 migrations, scratch database `gezalink_s71_ci` on port 55432, `gezalink:devpassword`).

### Shipped

| Layer | What |
|---|---|
| DB migration | Revokes UPDATE / DELETE / TRUNCATE on the 14 money tables from `service_role`, `authenticated`, `anon`, `PUBLIC`; grants `service_role` the three invoice PDF columns. `report_listing` enforces `listing.report` (discoverable listing; signed-in caller an active `user` who is not the lister). |
| Service | `submitOffer` / `requestViewing` spend the message window (`rate_limited`). `clientIpFrom` (`packages/api/src/ratelimit.ts`) keys per-IP limits on the trusted hop; `public/rate-limit.ts` and `public/report-listing.ts` use it / map the new refusals. |
| apps/api | `auth-limits.ts`: Redis windows per phone, email and IP in front of Better Auth's OTP, sign-up, sign-in and reset endpoints. `trustProxy` trusts one hop. `invoice_not_found` / `subscription_not_found` are 404. |
| Portal | CSP: presign origin in `img-src` / `connect-src` (build arg `STORAGE_PRESIGN_ORIGIN`), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`. Staff auth routes use `clientIpFrom`. Copy `offers.errors.rate_limited`, `viewings.errors.rate_limited` (en, am). |
| App | Copy `offerError.rate_limited`, `viewingError.rate_limited` (en, am) and the two error maps. No dependency change (see deviations). |
| Dependencies | `better-auth` / `@better-auth/expo` 1.7.30 (server), `next` / `eslint-config-next` 16.4.6, `@tiptap/*` ^3.30.5, `fastify` ^5.12.6; root `pnpm.overrides` for `next`, `proxy-addr`, `qs`, `body-parser`, `ip-address`. |
| Tests | `apps/api` `idor-sweep.test.ts` (database) and `auth-limits.test.ts`; `packages/api` `security-review.db.test.ts`, `geography-permissions.test.ts`, the v2 prefixes in `storage-routing.test.ts`, the rate-limit cases in `offers.db.test.ts` / `viewings.db.test.ts`. |
| Tooling | `scripts/matrix-coverage.ts` (the coverage report; its output is the appendix of `security_review.md`). |
| Infra | `apps/portal/Dockerfile` build arg, `infra/docker-compose.prod.yml` (required), `infra/.env.example`. |
| Docs | `security_review.md` (new), note 18 of `docs/architecture/permission-matrix.md`, `amharic_review.md`. |

### Deviations

1. **The IDOR sweep authenticates through the test identity hook, not a minted session token.** As every `apps/api` contract suite does, `resolveIdentity` is replaced by one that reads `x-test-user`; everything after it (the route, `withUser`, row security, the service, the SQL doors) is the real stack. Session-token handling itself is Better Auth's and is not what an IDOR test probes.
2. **Money concurrency "against production-like data" was not run**: there is no staging database (the Stage 4 gate's finding). The three concurrency suites pass on the scratch database with the new grants. Owned by S7.2.
3. **The test harness writes fixtures as the connecting superuser** (`module-harness.ts` `asService`, `db-harness.ts`'s guard probe), no longer as `service_role`, because `service_role` lost UPDATE on the money tables. A test about `service_role` itself sets the role explicitly.
4. **Captcha (Turnstile) not added**: the plan makes it conditional on seen OTP abuse; F2's limits bound the cost.
5. **`marketplace-app` dependencies not changed**: its `package.json` and lockfile carry someone else's uncommitted changes in this tree. Bump `better-auth` with the S7.4 release.
6. **`pnpm audit` does not finish** with pnpm 9.15 on this lockfile; the dependency audit used OSV over every `name@version` in `pnpm-lock.yaml` instead.

### Open

- Portal production build with Next 16.4.6 not run on the server; run `docker build -f apps/portal/Dockerfile .` with `STORAGE_PRESIGN_ORIGIN` set before the release.
- The accepted list (A1 to A8 of `security_review.md`); A1 (a SQL check of order amounts) before S7.5 switches billing on.
- Nothing is on production.

### Verification (2026-12-08)

- `pnpm type-check` and `pnpm lint` pass (warnings only, none in S7.1 files).
- `pnpm test` without a database: every package passes after two stale `apps/api` pins from S6.4 were moved (`identity-contracts.test.ts` lists the nine identity endpoints, `error-contract.test.ts` counts 123 client codes; both were failing before S7.1).
- With `DATABASE_URL` on `gezalink_s71_ci`: `packages/api` `*.db.test.ts` 1,066 tests pass (one ledger test now sets `service_role` explicitly); `apps/api` 27 files, all pass, including the IDOR sweep and `claim-isolation`.
- `pnpm generate:api`: no change to the generated files.
- `apps/portal` production build passes on Next 16.4.6 (database unreachable, as in the Docker build).
- `marketplace-app`: `tsc` clean, `jest` 483 pass, `eslint` 0 errors (one warning in the generated `.expo/types/router.d.ts`).
- `infra/scripts/verify-legacy-sweep.sh` reports `marketplace-app/src/i18n/messages.ts` at 68 hits against 67 pinned. That file is untouched here; the drift dates from S6.5 (`953c114`) and is left for its owner.

## S7.2 Performance and reliability

**Measured on a developer laptop, not on staging: there is still no staging environment** (the Stage 4 gate's finding). Every number below comes from one 4-core laptop that ran Postgres 17 (Docker), apps/api (one Node process, `NODE_ENV=development`, so the Prisma pool is 15, not production's 10), Redis and the load generator together, against the fixture `infra/load/seed-load.sql` (50,000 discoverable listings, 7,000 users, 352 live boosts, 2,000 threads, 1,000,000 analytics events) on the scratch database `gezalink_s72_load` (port 55432). Read them as relative (before and after) and as a floor for one API process; **the plan's targets must be re-measured on staging before launch.** Raw k6 summaries, vmstat samples and the batch scripts were kept in the session scratchpad only.

### Shipped

| Layer | What |
|---|---|
| DB migration | `20261215100000_v2_performance_reliability`: four partial indexes on `listings` (`listings_live_{rank,published,price,facets}_idx`, predicate `deleted_at IS NULL`); `listing_events` partition maintenance (`_make_listing_event_partition` moves rows out of the default partition into their month and attaches it; `_ensure_listing_event_partitions` now also covers every month found in the default partition; `_drop_listing_event_partitions(keep)` drops months past the retention, at least 3 kept; `_listing_events_default_rows()`; the append-only trigger lets only that maintenance, as the table owner, delete from the default partition); table `cron_runs` (service_role only). Prisma model `CronRun`. |
| Service | `public/search.ts`: `SEARCH_SELECT` lost `_count: { media }` (Prisma joined a count of every listing's media before the sort and the LIMIT); `loadMediaCounts` / `serializeCards` give the cards `image_count` over the page's ids (search, Featured, latest, recently reduced, map, lister pages). `cron/stats-rollup.ts` drops `listing_events` months past `LISTING_EVENTS_KEEP_MONTHS` (13) and reports `partitions_dropped` and `default_rows`. |
| apps/api | `/internal/cron/:job`: the lock is `pg_try_advisory_xact_lock` (see finding 3); every call writes a `cron_runs` row (`ok`, `failed`, `skipped`), outside the job's transaction. `GET /internal/cron/health` (cron secret): per job `ok` / `stale` / `failing` / `stuck` against its new `maxGapMinutes` in `CRON_JOBS`, the held locks from `pg_locks`, the outbox's oldest waiting row; prunes `cron_runs` past 30 days. Rules in `src/cron-health.ts`. |
| apps/scheduler | Every 10 minutes it reads the health route and alerts (`src/alerts.ts`: once when a problem starts, every 6 hours while it lasts, once on recovery; the health route itself unreachable is an alert): a `"level":"error"` log line always, and a POST `{ "text" }` to `ALERT_WEBHOOK_URL` when set (new, optional, in `infra/env/scheduler.env.example`). |
| Backups | `infra/backup/backup-full.sh` dumps the whole database (it named `public` and `auth`, so `archive_v1` was in no nightly dump). `infra/scripts/restore-drill.sh` rewritten for v2 (see below). Runbook `docs/ops/backups.md` with the drill log. |
| Load tests | `infra/load/`: `seed-load.sql`, k6 `search.js`, `listing-detail.js`, `message-send.js` (shared `lib.js`), `sse-soak.mjs` (2,000 SSE connections with a delivery probe), README. `packages/api/scripts/search-bench.ts`: the web search's data path in-process, concurrent. |
| Tests | `packages/api` `performance-reliability.db.test.ts` (rescue, retention, append-only incl. service_role with the switch on, grants, the index plans with Prisma-shaped parameters, `cron_runs`); `apps/api` `cron-health.test.ts`, two new cases in `route-surface.test.ts` (runs recorded incl. `skipped`, the health route); `apps/scheduler` `alerts.test.ts` and a gap-versus-schedule check in `schedule.test.ts`. |
| Docs | This section, `docs/ops/backups.md`, `infra/load/README.md`, `infra/README.md`, `CLAUDE.md`. |

Layers with nothing in this phase: core-sdk contracts, portal web and admin, `marketplace-app`, i18n (no user-visible string; nothing added to `amharic_review.md`), no matrix key.

### Results

Targets: p95 search < 400 ms, p95 send < 250 ms, 2,000 SSE connections.

| Test | Before S7.2 | After S7.2 | Target |
|---|---|---|---|
| Web search data path (`runSearch` with the Premium strip, 6 filter sets), 1 caller | p50 18 to 394 ms per set (taken while a feed test ran) | p50 12 to 77 ms, p95 100 ms | |
| Web search data path, 8 concurrent callers | p95 563 ms at 32 req/s (first index set, unused by Prisma, see finding 1) | **p95 152 ms at 104 req/s** (4 callers: p95 89 ms) | met |
| Free-text search (`q`), sequential | p50 500 to 1,000 ms | p50 313 to 546 ms, p95 384 to 725 ms | **not met** (open) |
| App feed `GET /v1/listings?limit=1000` (what the app asks), 10 req/s | p95 5.31 s, 43 % failed (pool timeouts) | **p95 317 ms**, 0 failed | met at 10/s |
| Same, 20 req/s | | p95 3.25 s, 28 % failed | not met (finding 4) |
| App feed with `limit=50`, 50 req/s | | p95 57 ms, 0 failed | |
| App listing detail (listing + media + lister card), 50 screens/s (100 req/s) | | p95 128 ms (a first run gave p95 1.52 s with a median of 26 ms, right after a saturated run; not reproduced) | |
| Message send, 20 sends/s + 10 inbox reads/s | | **p95 300 ms**, median 80 ms, 0 failed; inbox p95 128 ms | **not met** (finding 5) |
| Same, with 2,000 SSE connections held | | send p95 463 ms, inbox p95 174 ms, 0 failed | not met |
| Message send, 40 sends/s + 20 inbox reads/s | | p95 0.85 to 8 s across runs; apps/api at 98 % of one core | not met (finding 5) |
| SSE: 2,000 connections on `GET /v1/events` (inbox + thread topics), 90 s | | **2,000 of 2,000 held, 0 dropped**, connect p95 435 ms; send-to-event p95 355 ms (570 probes, 0 lost) | met |
| SSE 2,000 with send load | | 2,000 held, connect p95 570 ms, send-to-event p95 392 ms (max 2.4 s), 0 lost | met |
| Restore drill (70 MB dump, 67 tables, 1.35 M rows) | the old script would restore without grants | **PASS**, 13 structural checks, every count equal; RTO 129 s (pg_restore 69 s) | |

### Findings

1. **Partial indexes on `status` are invisible to the Prisma search.** Prisma sends enum values as text parameters cast to the enum (`CAST($1::text AS "ListingStatus")`); an enum's input function is not immutable, so the planner cannot prove `status IN ('active', 'under_offer')` from them. The first index set (that predicate) was used by psql and by `mobile_listings` (literals) and never by the web search; auto_explain under load showed it. The shipped indexes use `deleted_at IS NULL` only (provable from both), and the test pins the plans with Prisma-shaped parameters. Rule recorded in `CLAUDE.md`.
2. **`_count` in a Prisma `select` with `orderBy` + `take`** joined an aggregate over all 150,000 media rows before the LIMIT; removed (above).
3. **A cron lock could leak.** The session lock was released in `finally` inside the Prisma transaction; a job that outlived the 300 s transaction timeout left the unlock to fail and the lock on a pooled connection, so the job would answer `429 already_running` until that connection died, with nothing alerting. Now transaction-scoped, and the health route reports a lock held past 15 minutes or three skipped runs in a row as `stuck`.
4. **The app downloads up to 1,000 feed rows per search** (`listings-repo.ts` calls `GET /listings` with no limit, and filters on the phone). The read is now indexed, but 1,000 rows with their per-row badge derivations cost about 125 ms of database time each, so one API process saturates near 15 feeds a second. A 50-row page is p95 57 ms at 50/s. Paging the app's feed is an app change; proposed for the S7.4 build (open).
5. **The send path is CPU-bound in apps/api, not in Postgres.** At 40 sends a second, the database had at most two active backends while the single Node process sat at 98 % of one core; one send costs about 65 ms in isolation (session lookup, about ten round trips through Prisma, a Redis window, the door, reading the message back). Production runs one `api` container. Options, not done here: run two or more API replicas (SSE is replica-safe by design: each replica LISTENs on its own), profile the request (Better Auth's session read and Prisma's raw-query overhead are the suspects), and move the Redis rate-limit check out of the open transaction. The target needs a staging run on the real VPS before it is called met or missed.
6. **The nightly dump left out `archive_v1`**, and the old drill restored with `--no-owner --no-privileges` (the restored database would not have enforced row security for the app roles nor S7.1's revokes) and compared against the Phase 0 v1 row counts. Both fixed.
7. **`listing_events`:** a month whose rows reached the default partition (the cron down at a month boundary) could never get its partition (`check_violation`, swallowed). Fixed by the rescue. Retention set to 13 months: only the rollup reads raw events (60 days at most) and `listing_daily_stats` keeps the per-day numbers; `actor_id` and `session_id` are personal data, so a limit is the privacy-friendly default. **To confirm** with the owner (decision not in `decisions.md`).

### Deviations

1. **No staging**: k6 ran on a laptop against a local fixture (above). The plan says "on staging".
2. **SSE was soaked with a Node script, not k6**: k6 core has no SSE client and the `xk6-sse` extension needs a custom k6 build, which could not be downloaded on this network. The script measures what the plan asks (2,000 concurrent connections) plus delivery latency.
3. **Web search measured in-process** (`search-bench.ts`, the same `runSearch` the portal page calls), not through the portal page: no portal production build was run for this phase. `search.js` has a `web_search` scenario for when `PORTAL_BASE` points at a running portal.
4. **No production restore drill**: no production nightly dump has been drilled since v2. Running the drill against R2, and the read-only comparison with production, need your go-ahead (`docs/ops/backups.md`).
5. **Out of scope fix**: `apps/portal` `login/route.test.ts` mocked `@Gezalink/api/ratelimit` without S7.1's `clientIpFrom`, so its 14 tests failed; the mock now has it.

### Open

- A staging run of all four scripts on the production-shaped VPS, with two API replicas, before S7.5.
- Free-text search (`q`): four `ILIKE`s ORed across joins, no trigram index (`pg_trgm` is not installed). Needs a search rework (a `tsvector` or trigram column on listings).
- A selective filter with no matches ("rent, one area, 2 bedrooms") walks the whole rank index (p95 220 ms at 8 callers); it grows with the listing count.
- ~~The app feed's page size (finding 4)~~ done in dec-8 M9 (below); the API's per-process ceiling (finding 5) is still open.
- `listing_events` retention (13 months) to confirm.
- `ALERT_WEBHOOK_URL` to be set on the server, and the first production drill.
- Nothing is on production. The migration is additive (indexes, functions, one table); on production the index builds take a lock on `listings` writes for their duration (seconds at launch size).

### Dec-8 M9: the app feed pages (2026-12-10)

`GET /v1/listings` now pages for a client that sends `x-app-feed: 2` (or `?v=2`): default 50, maximum 100, offset at most 5,000 (422 `invalid_input` above either); a request without the marker is unchanged (default and maximum 1000). The same marked request takes the filters the app used to apply on the phone (`city`, `subcity`, `q`, `type`, `purpose`, `price_min` / `price_max`, `min_beds`, `min_baths`, `area_min` / `area_max`, `sort=newest`), all bound parameters. `GET /v1/listings/media` refuses more than 100 ids on a marked request and more than 1000 on an unmarked one (an installed build sends its whole 1000-row feed's ids). The app sends the marker, pages 50 at a time (`onEndReached`), asks the server for its filters (search and Home) and for a saved search's match count, and caches the first page only. Nothing was run on a device.

Measured on the same laptop and fixture as S7.2 (`gezalink_s72_load`, 50,000 listings, one `apps/api` process with `NODE_ENV=development`, k6 from the `grafana/k6` image on the host network, `infra/load/search.js`, guest `GET /v1/listings`), **but the laptop was not quiet**: its load average was 8 to 20 on 4 cores throughout (VS Code, Chrome and the test suite's tail), and a 50-row page ran 48 to 53 ms in `EXPLAIN ANALYZE` against the 6 ms S7.2's 125 ms per 1,000 rows implies. Read the figures as relative.

| Run | Rate | p95 | Failed |
|---|---|---|---|
| Paged, marker, limit 50 | 10/s (warm-up, 15 s) | not recorded | 0 of 151 |
| Paged, marker, limit 50 | 20/s, 45 s | 1.55 s (median 173 ms) | 0 of 901 |
| Paged, marker, limit 50 | 30/s, 45 s | 3.08 s | 16.2 % (`Unable to start a transaction in the given time`) |
| Paged, marker, limit 50 | **50/s, 60 s** | 3.47 s | 66 % |
| Legacy, no marker, limit 1000 | 10/s, 45 s | 17.6 s | 87 % |

**The criterion "50 req/s, p95 under 200 ms, no failures" was NOT met on this machine.** A 1,000-row feed fails at 10 a second here and a 50-row page at 30, so paging is roughly a threefold gain in the rate one process carries, but S7.2's "50/s at p95 57 ms" did not reproduce. Whether that is the noisy laptop or a heavier `mobile_listings` since S7.2 (S5.4 and S4.5 changed the view) is not known; re-run `RATE=50 DURATION=60s infra/load/search.js` on an idle machine or staging, with `FEED_LEGACY=1` for the comparison.

### Verification (2026-12-08)

- `pnpm type-check`: pass. `pnpm lint`: 0 errors (warnings only, none in S7.2 files).
- `pnpm test` without a database: every package passes (portal after the mock fix above).
- With `DATABASE_URL` on `gezalink_s72_ci` (roles.sql + 23 migrations): `packages/api` 102 files, 3,527 tests pass; `apps/api` 28 files, 501 tests pass; `apps/scheduler` 12 tests pass.
- `pnpm generate:api`: no change to the generated files.
- `infra/scripts/verify-legacy-sweep.sh`: the new "advisory lock" hits (the sweep's `advisor` pattern) are pinned; the only difference left is `marketplace-app/src/i18n/messages.ts` (68 against 67), the S6.5 drift S7.1 already reported, left for its owner.
- `marketplace-app`: not changed.

### R5.4 (dec-13): the S7.2 scripts on staging, with one and two API replicas (2026-12-15)

The staging run S7.2 asked for (finding 5, "Open" above). Procedure and commands: `docs/dec_13/release_runbook.md` Part D; raw k6 output, JSON summaries and CPU samples: `docs/dec_13/load/20261215/` (no personal data in them). Run by the agent over ssh on the owner's delegation.

**Setup.** The VPS `161.97.86.152` (the production machine: **4 vCPU, 7.8 GB, shared with `gezalink-prod` and three other tenants**; load average about 5 before the run, CPU 88 % idle), compose project `gezalink-staging`, `NODE_ENV=production` images, `api` memory ceiling 768 MB, pool 10 per process, Postgres 17 with staging's small settings (`shared_buffers` 256 MB, 50 connections), pgBouncer pool 25. The fixture `seed-load.sql` (50,000 listings, 7,000 people, 2,000 threads, 1 M events; 348 MB) went into a database swapped in under the name `gezalink` for the run; the rehearsal database was renamed aside and restored (63 listings back, 0 load users, production health unchanged). k6 v2.4.0 and the SSE soak ran as containers on the staging network, calling each replica by name (no Traefik, so no TLS or proxy cost). **k6, Postgres and the replicas all ran on the same 4 cores**: Postgres alone reached 155 % CPU, one API process 120 to 190 %, and the host load average was 6 to 19 during the runs.

**Read these numbers as a floor for this machine and as a comparison between 1 and 2 replicas with a wide error bar, not as a clean measurement of the API.** Two results contradict a simple "twice the replicas, twice the capacity" reading, because the replicas, the database and the load generator compete for the same cores.

| Test (p95, failed) | 1 replica | 2 replicas | Target |
|---|---|---|---|
| App feed, 50 rows (`x-app-feed: 2`), 10/s | 320 ms, 0 % | 262 ms, 0 % | p95 < 400 ms: met |
| Same, 20/s | 541 ms, 0 % | **345 ms**, 0 % | met with 2 only |
| Same, 30/s | 959 ms, 0 % | 1.55 s, 0.4 % | not met |
| Same, **50/s** (dec-8 M9: p95 < 200 ms, 0 failed) | 2.61 s, 8.0 % | 3.63 s, 22.9 % | **not met** |
| Legacy feed, 1,000 rows, 10/s | 4.16 s, 25.9 % | 4.77 s, 4.2 % | not met |
| Legacy feed, 20/s | 9.65 s, 83.3 % | 4.84 s, 44.1 % | not met |
| App detail (listing + lister card), 10 screens/s | 687 ms, 0 % | 2.74 s, 0 % | p95 < 400 ms: not met |
| App detail, 50 screens/s | 15.2 s, 72.3 % | 11.5 s, 50.0 % | not met |
| Send, 5/s (+ inbox 2.5/s) | 301 ms, 0 % (inbox 292 ms) | 1.35 s, 0 % | p95 < 250 ms: **not met** (1 replica by 51 ms) |
| Send, 10/s | 5.41 s, 0.2 % | 1.61 s, 0 % | not met |
| Send, **20/s** (+ inbox 10/s) | 4.16 s, 1.5 % | 3.93 s, 0.04 % | **not met** |
| Send, 40/s | 11.6 s, **69.6 %** | 7.89 s, **10.0 %** | not met |
| SSE, 2,000 connections held 90 s | 2,000 held, 0 dropped; send-to-event p50 264 ms, **p95 2.1 s**, 0 of 509 probes lost | 2,000 held, 0 dropped; every probe crossed replicas: p50 172 ms, **p95 704 ms**, 0 of 547 lost | 2,000 held: **met** |
| SSE 2,000 with sends at 20/s | **1,801** held (199 failed connects), 83 of 88 probes lost | 2,000 held, delivery p95 4.2 s, 36 of 340 probes lost; sends p95 13.0 s, 8.1 % failed | 1 replica: not met; 2: held, slow |
| Free text `q` (50-row page), 5/s | p50 374 ms, **p95 1.5 s**, 0 failed | p50 516 ms, p95 4.16 s, 3.1 % failed (a busy moment on the host) | the S7.2 target (400 ms): **not met** |
| Free text `q`, 15/s | p95 4.7 s, 51 % of all requests failed | p95 6.3 s, 42 % failed | not met |

For R8.1 (free-text search): on one replica the app's `q` search is p50 about 0.4 s and p95 about 1.5 s at 5 a second, and it falls over at 15 a second; S7.2's in-process, sequential figures (p95 384 to 725 ms) are the same query without queueing. Four `ILIKE`s ORed across joins on 50,000 listings is the cost; the plan's rework (a `tsvector` or trigram column) is still needed before launch traffic is searched by text.

**What the replicas did and did not do.**
- **Did:** at overload they fail far less (send at 40/s: 70 % to 10 % failed; legacy feed at 10/s: 26 % to 4 %; 2,000 SSE connections held under send load, which one process could not do) and SSE delivery crosses replicas as designed (an event written through one replica arrives on a stream held on the other: `probe_lost: 0`, p95 0.7 s).
- **Did not:** raise the rate that meets the targets by much (feed 10/s to 20/s; none for send or detail) and in three rows made the p95 worse (feed at 50/s, send at 5/s, detail at 10/s). **This machine is CPU-bound as a whole**: two Node processes, Postgres and k6 want more than 4 cores, so a second replica moves work around more than it adds capacity. The lever for throughput on this host is more cores or a separate database host, not the replica count.
- **The failure mode under overload is a 500**: `Transaction API error: Unable to start a transaction in the given time` (Prisma's interactive-transaction wait on the pool of 10 per process): about 9,700 of them in the first matrix, plus `readiness lost` seven times (the readiness probe times out and Docker marks the container unhealthy, which does not restart it). It is not a 429 or 503 with a retry hint. Not changed here; proposed for Stage 8.
- **Push suppression with two replicas** (`release_runbook` D.5, exactly as the design says): the thread open on replica 1, a message sent through replica 2, the push job drained on replica 1 -> `last_push_at` stays NULL (suppressed); the same job drained on replica 2 -> `last_push_at` set (the push would go out although the reader has the thread open); a control on replica 1 -> suppressed. The scheduler drains through `api`, which now resolves to both replicas, so about half of the "reader present" cases still push. Accepted by the S5.1 spec; a Redis-backed presence would remove it.

**Targets, as the plan asks (step 3).**

| Target | Result on this host |
|---|---|
| p95 search < 400 ms | met up to **10/s with 1 replica and 20/s with 2** (feed, 50 rows); free-text and the legacy 1,000-row feed not met |
| App feed at 50/s | **not met** (either count) |
| p95 send < 250 ms | **not met** at 5, 10, 20 and 40 a second (1 replica at 5/s is 301 ms) |
| 2,000 SSE connections | **met** (held, 0 dropped, 0 probes lost) |

**Decision (taken by the agent on the owner's delegation, 2026-12-16: "choose the correct and better options"): production runs two `api` replicas** (`deploy.replicas: ${API_REPLICAS:-2}` in `infra/docker-compose.prod.yml`), **for availability and overload behaviour, not for a throughput claim**: a restart or crash of one process no longer takes the API down (AUD-015's "no failover"), the overload failure rate fell by a factor of two to seven and the SSE soak holds under send load. More than two is not proposed: the host has 4 cores shared with Postgres and the other tenants, each replica costs about 300 MB and a pool of 10 (20 for `api` plus 10 for the portal against pgBouncer's 25 server connections, `max_client_conn` 500, Postgres `max_connections` 100). `API_REPLICAS=1` in `infra/.env` undoes it. **The S7.2 send and detail targets are not met on this machine and the launch goes ahead with the measured numbers** (the plan's rule, "the owner decides"): launch traffic is a small fraction of the rates above (the 20 sends a second here is every one of 2,000 people writing at once), production holds test data only, and the same scripts are the post-release check (R5.6). Sizing past two replicas is a hardware decision (more vCPU, or Postgres on its own host), recorded as open below. **Verified on staging with the committed compose file**: `docker compose up -d` alone starts `gezalink-staging-api-1` and `-2`, both healthy; Traefik split 40 probes 31 / 30; the scheduler resolves `api` to exactly the two staging replicas; production was untouched (six `gezalink-prod-*` containers up, both health URLs 200 before and after).

Open after R5.4:
- Capacity beyond launch size needs more cores or a database host; re-run `search.js`, `message-send.js` and the soak on the production machine after release, off-peak, against production's own data (the fixture and its fake sessions are staging-only, so the send and detail scripts need a few real test accounts instead).
- The pool-exhaustion 500 (above) should answer 503 with `Retry-After`; and the request log (two info lines per request) is on in production: its share of the CPU was **not measured**.
- Free-text search rework (R8.1) with the numbers above as its baseline.
- The fixture is built the CI way, so it does not carry R5.3's `_cfg` grant finding; it measures API and database cost per request, not that bug.
- This run never exercised Traefik, TLS or the portal's own pages.

## S7.3 Remove compatibility shims (re-sequenced after S7.4, dec-13 R6.4)

**Deviation from the plan (recorded 2026-12-18): S7.3 is done after S7.4, not before.** The plan lists S7.3 first and says "once `min_supported_version` covers v2 for 14 days", but the floor can only be raised by the store release, which is S7.4 (built as dec-13 R6.2, release candidate 1.3.0). The 22 `gone_upgrade_required` stubs, the four orphan RPC routes (`KEPT_FOR_INSTALLED_BUILDS` in `registry.test.ts`) and the `deal_*` columns of `mobile_listings` stay until:

1. the store build is live and `MOBILE_MIN_VERSION_MARKETPLACE` is raised to a v2-capable version (an owner step after the rollout);
2. `infra/scripts/v1-endpoint-usage.sh` over production `apps/api` logs shows no call to a stub or orphan route from a supported version for 14 days.

Status: **blocked, 2026-12-19** (dec-13 R6.4, `Dec13-Blocked`). The floor has not been raised and R6.2's store rollout has not happened, so the 14-day window has not started. Nothing removed. What unblocks it and what the removal touches: `docs/dec_13/deviations.md`, `## R6.4`.
