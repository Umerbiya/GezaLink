import { defineConfig } from 'vitest/config';

// Unit tests target the pure, dependency-light modules in this package
// (commission math, error mapping, input sanitization). They import those
// modules directly — never the `index.ts` barrel — so no 'use server' /
// 'server-only' / Next / Prisma code is pulled into the Node test runtime.
//
// ---------------------------------------------------------------------------
// Why testTimeout depends on DATABASE_URL
// ---------------------------------------------------------------------------
// The `*.db.test.ts` suites are integration tests: a dozen or more round trips
// each, several of them taking transaction-scoped advisory locks, against ONE
// self-hosted replica — and `vitest run .db.test.ts` runs the files in
// parallel, alongside `claim-isolation.test.ts`'s 200 concurrent `withUser()`
// transactions in the api-server suite.
//
// Under that contention a case whose solo time is ~600ms can sit well past
// vitest's 5s default, and it then fails with "Test timed out" — which reads as
// a workflow failure and is really a clock. Phase 2.3 added 24 database tests
// and tipped three cases over, two of them in suites it does not touch
// (`transition-guards.db.test.ts`), which is the tell that the number was wrong
// rather than the tests.
//
// So the limit is raised only when a database is attached, which is exactly
// when those suites run — without `DATABASE_URL` they skip themselves. The unit
// tests keep the strict default: they are pure functions and finish in
// milliseconds, so a slow one there is a real defect. 30s is still far below a
// genuine hang, and the gate's own budget would trip long before it.
const withDatabase = Boolean(process.env.DATABASE_URL);

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
    testTimeout: withDatabase ? 30_000 : 5_000,
    hookTimeout: withDatabase ? 30_000 : 10_000,
    // Some db suites COMMIT fixtures (designated-closer) and others assume a single
    // active city; run files one at a time when a database is attached so they cannot
    // interleave.
    fileParallelism: !withDatabase,
  },
});
