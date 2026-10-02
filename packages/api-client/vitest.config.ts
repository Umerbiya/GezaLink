import { defineConfig } from 'vitest/config';

// No database, no network: `createGezalinkClient` takes a `fetchImpl`, so the whole
// suite is request-shaping and result-shaping assertions.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
  },
});
