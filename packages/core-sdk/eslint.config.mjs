import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

// core-sdk is a framework-agnostic TypeScript library (validators, sanitizers,
// crypto, types) with no React/Next dependency — so it uses the base JS +
// typescript-eslint recommended sets rather than eslint-config-next. `any` is
// downgraded to a warning to match the portal's policy (see
// apps/portal/eslint.config.mjs) since the codebase uses it deliberately.
export default defineConfig([
  globalIgnores(["dist/**", "node_modules/**"]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
]);
