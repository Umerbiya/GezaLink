import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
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
  ]),
]);

export default eslintConfig;
