import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

// packages/api is linted for one thing today: the escape hatch that hid real bugs (P4.8). A
// `prisma as any` cast turns off the generated client's types, which is how `client_id` stayed in
// a count query for months after the column was gone, with a `.catch(() => 0)` hiding the error.
// The generated client types every model, so the cast is never needed. This is deliberately not
// the full recommended rule set: turning that on is a separate cleanup.
//
// S0.4 adds a second, stricter scope: `src/modules/**` (the v2 modules) may not import the bare
// Prisma client. A bare `prisma.*` call runs as `service_role`, which is BYPASSRLS, so it returns
// every user's rows with no error. A module reaches the database only through the `tx` that
// `withUser` hands its service (`core/tx.ts`). Integration tests (`*.db.test.ts`) are exempt:
// they build fixtures and read back as the owner on purpose.
const BARE_PRISMA_MESSAGE =
  "Modules must not use the bare Prisma client (it runs as service_role and bypasses RLS). Take the `tx` that withUser() passes to the service; see core/tx.ts.";
const PRISMA_AS_ANY = {
  selector: "TSAsExpression[expression.name='prisma'][typeAnnotation.type='TSAnyKeyword']",
  message: "Do not cast the Prisma client to any: use the typed client (pnpm db:generate if a model is missing).",
};

export default defineConfig([
  globalIgnores(["node_modules/**", "src/__tests__/**"]),
  {
    files: ["src/**/*.ts"],
    languageOptions: { parser: tseslint.parser },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      // P5.7: a warning, not an error. The count of the two commonest forms is ratcheted by
      // src/__tests__/any-ratchet.test.ts; fix them as modules are touched, no dedicated sweep.
      "@typescript-eslint/no-explicit-any": "warn",
      "no-restricted-syntax": ["error", PRISMA_AS_ANY],
    },
  },
  {
    files: ["src/modules/**/*.ts"],
    ignores: ["src/modules/**/*.db.test.ts"],
    rules: {
      // `allowTypeImports`: a type cannot open a query, so `import type { Prisma }` stays legal.
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [{ name: "@Gezalink/database", message: BARE_PRISMA_MESSAGE, allowTypeImports: true }],
          patterns: [{ group: ["@Gezalink/database/*"], message: BARE_PRISMA_MESSAGE, allowTypeImports: true }],
        },
      ],
      // `no-restricted-imports` does not see `import()` or `require()`, so close those two doors
      // here. This replaces the block above for these files, so the prisma-as-any selector is
      // repeated.
      "no-restricted-syntax": [
        "error",
        PRISMA_AS_ANY,
        {
          selector: "ImportExpression[source.value=/^@Gezalink\\/database(\\/|$)/]",
          message: BARE_PRISMA_MESSAGE,
        },
        {
          selector: "CallExpression[callee.name='require'][arguments.0.value=/^@Gezalink\\/database(\\/|$)/]",
          message: BARE_PRISMA_MESSAGE,
        },
      ],
    },
  },
]);
