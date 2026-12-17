import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

/**
 * The portal had no test runner before Phase 2. It is added here for one reason:
 * the plan's §2.8 exit criteria require the 30+ `ROUTE_RULES` to be verified per
 * role, and an assertion about authorization that no one runs is not an assertion.
 *
 * vitest rather than the unused `jest` devDependency, to match `packages/api` and
 * `packages/core-sdk` — `turbo run test` then covers the portal too.
 *
 * Scope is deliberately narrow: `lib/**`, `src/**` and `components/**` unit tests only.
 * These are pure-function tests, not a Next.js integration harness; nothing here
 * should need a DOM, a server, or a database.
 */
export default defineConfig({
  // Components under test are rendered to a string (`react-dom/server`), so .tsx needs the automatic JSX runtime.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts', 'src/**/*.test.ts', 'components/**/*.test.ts', 'hooks/**/*.test.ts'],
    globals: false,
  },
  resolve: {
    alias: { '@': resolve(__dirname, '.') },
  },
});
