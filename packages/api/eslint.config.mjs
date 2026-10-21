import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

// packages/api is linted for one thing today: the escape hatch that hid real bugs (P4.8). A
// `prisma as any` cast turns off the generated client's types, which is how `client_id` stayed in
// a count query for months after the column was gone, with a `.catch(() => 0)` hiding the error.
// The generated client types every model, so the cast is never needed. This is deliberately not
// the full recommended rule set: turning that on is a separate cleanup.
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
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSAsExpression[expression.name='prisma'][typeAnnotation.type='TSAnyKeyword']",
          message: "Do not cast the Prisma client to any: use the typed client (pnpm db:generate if a model is missing).",
        },
      ],
    },
  },
]);
