# Load tests (v2 S7.2)

The scripts behind `docs/nov_30/stage_7_status.md` §S7.2. Targets from the plan: **p95 search < 400 ms, p95 message send < 250 ms**, and 2,000 concurrent SSE connections.

Never point any of this at production. Every script writes (sessions, messages) or reads as fixture users that exist only in `seed-load.sql`.

| File | What it measures |
|---|---|
| `seed-load.sql` | The fixture: 3 cities, 30 areas, 5,000 listers, 2,000 seekers with bearer sessions `load-seeker-<n>`, 50,000 discoverable listings with 1 to 5 photos, 300 live Premium and 50 live Featured boosts, one open thread per seeker (20 messages each), 1,000,000 `listing_events` over 90 days. |
| `lib.js` | Shared ids and helpers. Each simulated person sends its own `X-Forwarded-For` (see below). |
| `search.js` | `FREE_TEXT=1` adds `app_feed_q` (and `web_search_q` with `PORTAL_BASE`): the free-text `q` search at `RATE_Q` a second, reported and never failing (R5.4, for R8.1). `app_feed`: `GET /v1/listings?limit=FEED_LIMIT` with `x-app-feed: 2` (limit 50 by default; `FEED_LEGACY=1` sends no marker and limit 1000, the installed builds) (the app's search feed; the app cuts the Premium strip from the rows' `listing_badges`). `web_search`: the portal's `/en/listings?<filters>` page, only when `PORTAL_BASE` is set. |
| `listing-detail.js` | The app's detail screen (`GET /v1/listings/:id` and `/v1/listings/:id/lister`, signed in) and, with `PORTAL_BASE`, the portal's listing page. |
| `message-send.js` | `POST /v1/conversations/:id/messages` (the `_send_message` door), with the inbox and thread reads at half the rate. |
| `sse-soak.mjs` | 2,000 SSE connections to `GET /v1/events`, held, plus a send-to-delivery probe. Node, not k6: k6 has no SSE client in its core and the `xk6-sse` extension needs a custom k6 build. |
| `../../packages/api/scripts/search-bench.ts` | The web search's data path (`runSearch` with the Premium strip) in-process, concurrent. |

## Running

```bash
# 1. a scratch database built the CI way, then the fixture (about 2 minutes)
psql "$ADMIN_URL" -c 'create database gezalink_load'
psql "$LOAD_DB_URL" -f infra/postgres/ci/roles.sql
DIRECT_URL="$LOAD_DB_URL" DATABASE_URL="$LOAD_DB_URL" pnpm --filter @Gezalink/database exec prisma migrate deploy
psql "$LOAD_DB_URL" -v ON_ERROR_STOP=1 -f infra/load/seed-load.sql

# 2. apps/api against it, with no .env file loaded (the root .env is production)
cd apps/api && env -i PATH="$PATH" HOME="$HOME" PORT=4100 DATABASE_URL="$LOAD_DB_URL" DIRECT_URL="$LOAD_DB_URL" \
  BETTER_AUTH_SECRET=<32+ chars> PORTAL_ORIGIN=http://localhost:3100 CRON_SECRET=x REDIS_URL=redis://localhost:6379/7 \
  ENDPOINT_CALLED_SAMPLE_RATE=0 npx tsx --conditions=react-server src/index.ts

# 3. the tests (k6 1.x)
k6 run -e API_BASE=http://localhost:4100 -e RATE=20 -e DURATION=60s infra/load/search.js
k6 run -e API_BASE=http://localhost:4100 -e RATE=50 infra/load/listing-detail.js
k6 run -e API_BASE=http://localhost:4100 -e RATE=20 infra/load/message-send.js
API_BASE=http://localhost:4100 CONNECTIONS=2000 HOLD_S=90 node infra/load/sse-soak.mjs
DATABASE_URL="$LOAD_DB_URL" CONCURRENCY=8 DURATION_S=60 pnpm --filter @Gezalink/api exec tsx --conditions=react-server scripts/search-bench.ts
```

## Things that make the numbers wrong if missed

- **Replicas (R5.4).** `API_BASE` takes several origins separated by commas, one per `apps/api` replica (`http://api-1:4000,http://api-2:4000`): the k6 scripts walk the list per call and `sse-soak.mjs` streams from one replica and sends through the next. Address each replica directly, not through a proxy: a proxy appends its own address to `X-Forwarded-For` and every simulated person becomes one IP. The procedure on staging is `docs/dec_13/release_runbook.md` Part D.

- **One client IP.** apps/api has a per-IP backstop (`@fastify/rate-limit`, 300 a minute) and trusts one proxy hop, so behind nginx `req.ip` is the address nginx appended to `X-Forwarded-For`. k6 connects directly, so `lib.js` sends one address per simulated person. Without it most requests are a 429 from the limiter.
- **Session age.** Better Auth refreshes a session (an UPDATE on `ba_session`) on any request once it is more than `updateAge` (1 day) old. The fixture's sessions are fresh 7-day ones; an older fixture measures the refresh on every request.
- **auto_explain.** Useful to find the slow plans (`session_preload_libraries = 'auto_explain'` on the database, `auto_explain.log_min_duration`), but `log_analyze` instruments every statement: turn it off before taking numbers.
- **The load generator shares the machine.** On one laptop, k6, Node and Postgres compete for the same cores and disk; read the CPU columns of `vmstat` next to each result.
