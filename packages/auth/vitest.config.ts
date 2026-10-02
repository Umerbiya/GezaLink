import { defineConfig } from 'vitest/config';

// Mirrors packages/api's config: unit tests target the dependency-light modules
// and mock `@Gezalink/database` rather than hitting a real pooled connection.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
  },
});
