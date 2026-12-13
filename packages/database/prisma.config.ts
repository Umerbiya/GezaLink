import { config } from "dotenv";
import { resolve } from "path";

// This file never loads the repo-root .env: the root .env is PRODUCTION, and `prisma migrate dev`
// run with it loaded is how a dev database command ends up aimed at production (dec-13 AUD-003).
// A developer's own scratch-database settings go in packages/database/.env.local (gitignored);
// without one, DIRECT_URL / DATABASE_URL come from the shell, which is also how CI sets them.
// dotenv never overrides a variable the shell already set.
//
// `db:migrate`, `db:seed` and `db:studio` run scripts/guard-target.ts first and refuse any target
// that is not an allow-listed local database. `db:migrate:deploy` is NOT guarded: it is the
// production release command (infra runbook), run with DIRECT_URL set inline to the target.
config({ path: resolve(__dirname, ".env.local") });

import { defineConfig } from "prisma/config";

// `datasource.url` is only required for `prisma migrate` / `prisma studio`.
// `prisma generate` only needs the schema file, so we omit the datasource
// block entirely when DIRECT_URL is not present (e.g. during `pnpm install`,
// before any env vars are set).
const directUrl = process.env.DIRECT_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  ...(directUrl
    ? {
        datasource: {
          url: directUrl,
        },
      }
    : {}),
  migrations: {
    seed: "npx tsx ./prisma/run-seed.ts",
  },
});
