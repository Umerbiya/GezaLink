import { config } from "dotenv";
import { resolve } from "path";

// Load root .env so env vars are available below (local dev only).
// On Vercel CI this is a no-op — env vars come from the platform.
config({ path: resolve(__dirname, "../../.env") });

import { defineConfig } from "prisma/config";

// `datasource.url` is only required for `prisma migrate` / `prisma studio`.
// `prisma generate` only needs the schema file, so we omit the datasource
// block entirely when DIRECT_URL is not present (e.g. during `pnpm install`
// on Vercel, before env vars are injected into the build environment).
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
