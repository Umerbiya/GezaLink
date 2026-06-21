import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  // Point to the canonical schema in the database package.
  // This allows running `prisma studio` or ad-hoc queries from the portal workspace.
  schema: "../../packages/database/prisma/schema.prisma",
  datasource: {
    url: env("DIRECT_URL"),
  },
});
