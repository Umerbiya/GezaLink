# Stage 7 status: hardening and launch

Updated as each phase lands. Plan: `implementation_plan/stage-7-launch.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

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
