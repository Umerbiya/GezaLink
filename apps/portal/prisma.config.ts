import "dotenv/config";
import { defineConfig } from "prisma/config";

// datasource.url is only needed for `prisma migrate` / `prisma studio`.
// Omit it when DIRECT_URL is absent so `prisma generate` succeeds in CI
// before environment variables are injected.
const directUrl = process.env.DIRECT_URL;

export default defineConfig({
  // Point to the canonical schema in the database package.
  // This allows running `prisma studio` or ad-hoc queries from the portal workspace.
  schema: "../../packages/database/prisma/schema.prisma",
  ...(directUrl
    ? {
        datasource: {
          url: directUrl,
        },
      }
    : {}),
});
