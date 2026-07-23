import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    rules: {
      "@next/next/no-img-element": "error",
      // These fire on intentional, pervasive patterns (deliberate `as any`
      // casts; prop/searchParam -> local-state sync and debounced-load idioms),
      // not defects. Kept as warnings — mirrors apps/portal/eslint.config.mjs.
      "@typescript-eslint/no-explicit-any": "warn",
      "react-hooks/set-state-in-effect": "warn",
    }
  }
]);

export default eslintConfig;
