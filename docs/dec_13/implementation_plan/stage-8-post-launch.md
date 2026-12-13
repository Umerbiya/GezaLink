# Stage 8: After launch

Goal: the improvements that are not launch blockers. Start only after v2 is live and stable (R5.6 done, two quiet weeks).

## R8.1 Free-text search on an index

- **Type:** build
- **Resolves:** AUD-014
- **Depends on:** R5.6

**Goal & scope.** Replace the four ORed `ILIKE`s of the free-text filter (`q`) with an indexed search on both surfaces (portal `runSearch`, app `GET /v1/listings`). Targets: p50 under 100 ms on the S7.2 fixture, and the R5.4 numbers as the baseline. This is dec-8 PERF-002 and the S7.2 open item. **Out of scope:** ranking changes (the Recommended sort stays).

**Target.** A migration (a generated `tsvector` column on `listings` over title, description, neighbourhood and the denormalized sub-city and city names, `simple` configuration, with a GIN index built `CONCURRENTLY` in its own non-transactional migration; or `pg_trgm`, if the extension is acceptable on the self-hosted Postgres and in the backups), `packages/api/src/public/search.ts` (`buildWhere`), `apps/api` `buildFeedQuery` in `direct-reads.ts`, `infra/load/search-bench.ts`.

**Steps.** Choose tsvector or trigram (write down why), migrate, switch both readers, and benchmark.

**Edge cases.** Amharic text: the `simple` configuration, with no stemming. Partial words: trigram handles them, tsvector needs a prefix query. Portal and app must return the same results (a fixture test). Lock time of the index build on production.

**Verification & acceptance.** The search tests pass, plus new Amharic and partial-word cases; `search-bench.ts` meets the target; a parity test confirms portal and app return the same ids for the same filters.

## R8.2 `proxy.ts` and the deny-list on self-hosted Redis

- **Type:** build
- **Resolves:** AUD-022
- **Depends on:** R5.6
- **Decision:** DEC-5

**Goal & scope.** Follow Next 16's rename (`middleware.ts` → `proxy.ts`, export `proxy`; `node_modules/next/dist/docs/01-app/02-guides/upgrading/version-16.md:596-619`). With the Node runtime, read the revocation deny-list from `REDIS_URL` and drop Upstash. **Out of scope:** changing what the proxy authorizes.

**Target.** `apps/portal/src/middleware.ts` → `src/proxy.ts`, its tests, the deny-list module (`markRevoked` and its reader), `infra/env/portal.env.example` (remove `UPSTASH_*`), CLAUDE.md (Environment Variables).

**Steps.** Read the Next 16 proxy docs first (AGENTS.md). Rename the file, move the deny-list to ioredis, and keep "public routes do no lookup".

**Verification & acceptance.** The ported tests pass. Revocation end to end: suspending a staff member closes the console within seconds. Production boots without `UPSTASH_*`.

## R8.3 dec-8 M11 complexity refactors

- **Type:** cleanup
- **Resolves:** none (carried over: dec-8 COMP-001, COMP-003, COMP-004, OPS-001)
- **Depends on:** R5.6

**Goal & scope.** Execute `docs/dec_8/modules/module_11_complexity_refactors.md` as written, one numbered step per commit, using that module's own trailers (`Module: M11`). This phase is done when dec-8 M11 is done. **Out of scope:** anything beyond M11's six steps.

**Verification & acceptance.** dec-8 `STATUS.md` shows M11 done.

## Exit gate

- R8.1–R8.3 done.
- Trailer: `Dec13-Gate: 8`.
