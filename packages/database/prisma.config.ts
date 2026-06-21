import { config } from "dotenv";
import { resolve } from "path";

// Load root .env so env vars are available to env() below
config({ path: resolve(__dirname, "../../.env") });

import { defineConfig, env } from "prisma/config";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    // For Prisma Migrate (CLI) — use the session-mode pooler (port 5432) which
    // supports DDL statements that pgBouncer transaction-mode blocks.
    url: env("DIRECT_URL"),
  },
  migrations: {
    seed: "npx tsx ./prisma/run-seed.ts",
  },
});
