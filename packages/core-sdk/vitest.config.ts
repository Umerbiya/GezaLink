import { defineConfig } from 'vitest/config';

// Unit tests target the pure, dependency-light modules in this package
// (money formatting, sanitizers, validators). They import those modules
// directly — never the index.ts barrel — so no Prisma/Next code is pulled in.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
  },
});
