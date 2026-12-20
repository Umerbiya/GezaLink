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
  {
    // Marketplace UI conventions (docs/UI/public_web, Phase 5.10; see components/marketplace/README.md).
    // 1. Controls come from `components/ui` (Button, Input, Textarea, Select, Checkbox, Switch):
    //    a raw element has its own height, radius and no focus ring. The same rule is pinned by
    //    `__guards__/no-raw-controls.test.ts`; the lint rule gives the feedback in the editor.
    // 2. Every user-visible string goes through next-intl. English prose in JSX text or in an
    //    accessible-name attribute is invisible to the Amharic UI. Brand names, units and symbols
    //    (no two consecutive letters outside a word list) are not flagged by the pattern; a
    //    deliberate literal takes an `// eslint-disable-next-line no-restricted-syntax -- <why>`.
    files: [
      "components/marketplace/**/*.{ts,tsx}",
      "src/app/[[]locale]/(public)/**/*.{ts,tsx}",
    ],
    ignores: ["**/__guards__/**", "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name=/^(button|input|select|textarea)$/]",
          message:
            "Use the shadcn primitive from components/ui (Button, Input, Textarea, Select, Checkbox, Switch) instead of a raw control.",
        },
        {
          selector: "JSXText[value=/[A-Za-z]{3,}/]",
          message: "Hard-coded text in JSX. Use next-intl (t('key')) so the Amharic UI is translated.",
        },
        {
          selector:
            "JSXAttribute[name.name=/^(aria-label|aria-description|title|placeholder|alt)$/] > Literal[value=/[A-Za-z]{3,}/]",
          message: "Hard-coded accessible text. Use next-intl (t('key')) so the Amharic UI is translated.",
        },
      ],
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
    // Generated, gitignored copy of maplibre-gl's worker and shared module that `dev` and `build`
    // write (scripts/copy-maplibre-worker.mjs): minified third-party code, never hand-edited, and
    // 1,090 warnings that appear only after the app has been run once.
    "public/maplibre/**",
  ]),
]);

export default eslintConfig;
