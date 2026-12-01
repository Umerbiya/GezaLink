import { defineConfig } from 'vitest/config';

// Two kinds of test live here, and they are deliberately in one suite:
//
//  - **static** (registry parity, the error contract, route-surface shape) —
//    no database, no network, always run;
//  - **integration** (claim isolation, the anon paths) — these need the
//    self-hosted Postgres from Phase 1 and skip themselves when `DATABASE_URL`
//    is absent, rather than failing a laptop that has not run
//    `docker compose -f infra/docker-compose.selfhost.yml up`.
//
// `.github/workflows/api-ci.yml` runs them with a database attached (roles.sql + the Prisma baseline),
// so the skip cannot hide a regression from CI.
export default defineConfig({
  // `packages/api/src/cron/*` and a few of their dependencies carry
  // `import 'server-only'` (a Next-bundler convention). The real
  // `server-only` package throws unless resolved under this condition, which
  // only Next's bundler sets on its own — see `apps/api/package.json`'s
  // `dev`/`start` scripts and `docs/api/phase-9-findings.md` §0.1. Vitest's
  // Node test environment resolves through Vite's SSR pipeline, which reads
  // `ssr.resolve.conditions` rather than the top-level `resolve.conditions`
  // — needed so a route-surface test can actually invoke a cron job's real
  // import chain instead of only exercising the auth/routing shape around it.
  ssr: {
    resolve: {
      conditions: ['react-server'],
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
    // 200 parallel transactions against one pool is the point of the
    // claim-isolation test; the default 5s is not enough on a cold pool.
    // cron-workflow clones the database and claim-isolation fires 200 parallel
    // transactions at the shared pool: with a database attached, run files one at a time.
    fileParallelism: !process.env.DATABASE_URL,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
