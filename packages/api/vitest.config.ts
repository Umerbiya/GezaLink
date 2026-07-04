import { defineConfig } from 'vitest/config';

// Unit tests target the pure, dependency-light modules in this package
// (commission math, error mapping, input sanitization). They import those
// modules directly — never the `index.ts` barrel — so no 'use server' /
// 'server-only' / Next / Prisma code is pulled into the Node test runtime.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
  },
});
