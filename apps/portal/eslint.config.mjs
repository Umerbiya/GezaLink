import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Scoped to the same glob `eslint-config-next` uses for its own plugin
    // definitions. In flat config a plugin is visible only to config objects the
    // plugin's own object covers; an unscoped override object applies to files
    // outside that glob, so ESLint cannot resolve `react-hooks/*` and rejects the
    // entire config with exit 2. Without this line `pnpm lint` does not run here.
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    // These two rules from `eslint-config-next/typescript` fire on patterns this
    // codebase uses intentionally and pervasively, not on defects:
    //  - `no-explicit-any`: deliberate `as any` casts around Prisma raw queries,
    //    error handling, and serialization boundaries (~99 sites).
    //  - `set-state-in-effect`: the standard prop/searchParam -> local-state sync
    //    and debounced-async-load idioms, flagged by this aggressive newer rule.
    // Kept as warnings so they stay visible for future cleanup without failing CI.
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Cloudflare build outputs. This app deploys via `@opennextjs/cloudflare`
    // (wrangler.jsonc), which the list above predates: `.open-next/` alone is
    // ~180 MB of bundled worker JS, and linting it exhausts the default 2 GB
    // heap before ESLint reaches a single source file. All four are gitignored
    // artifacts, never hand-edited.
    ".open-next/**",
    ".wrangler/**",
    ".turbo/**",
  ]),
]);

export default eslintConfig;
