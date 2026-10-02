# syntax=docker/dockerfile:1.7
# Node standalone container for the portal (docs/api/migration-to-rest-api.md
# Phase 7). Build from the monorepo root so pnpm workspace resolution works:
#
#   docker build -f apps/portal/Dockerfile -t gezalink-portal .

FROM node:22-alpine AS deps
RUN corepack enable && apk add --no-cache libc6-compat openssl
WORKDIR /app
# NOT `COPY packages/*/package.json packages/` — Docker's glob COPY flattens
# every match to the same destination basename when the destination is a
# directory, so six distinct package.json files silently collapse into one
# and `pnpm install` only ever sees the last one copied (confirmed by
# building this stage in isolation: `find /app/packages` showed exactly one
# package.json, not six). Every workspace package needs its own COPY line.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY apps/portal/package.json apps/portal/
COPY apps/api/package.json apps/api/
COPY packages/api/package.json packages/api/
COPY packages/api-client/package.json packages/api-client/
COPY packages/auth/package.json packages/auth/
COPY packages/core-sdk/package.json packages/core-sdk/
COPY packages/database/package.json packages/database/
COPY packages/ui-web/package.json packages/ui-web/
# The root `postinstall` (`turbo run db:generate`) runs on every `pnpm
# install`, including this minimal one, and finds packages/database's
# `db:generate` script as soon as its package.json is present — so `prisma
# generate` needs its schema here too, not just in the later `build` stage's
# explicit `pnpm db:generate`. Not the whole `prisma/` directory (migrations,
# seed scripts, patches) — `generate` reads only these two files.
COPY packages/database/prisma.config.ts packages/database/prisma.config.ts
COPY packages/database/prisma/schema.prisma packages/database/prisma/schema.prisma
# Cache mount, not a layer: pnpm's content-addressable store survives across
# separate `docker build` invocations (unlike a normal layer, which only
# survives if the preceding layers are byte-identical).
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# Next's own incremental build cache, same reasoning — Turbopack/webpack can
# reuse unchanged modules' compiled output across builds instead of
# recompiling the whole app from nothing every time.
RUN --mount=type=cache,target=/app/apps/portal/.next/cache \
    pnpm db:generate && pnpm --filter @Gezalink/portal build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/apps/portal/.next/standalone ./
COPY --from=build /app/apps/portal/.next/static ./apps/portal/.next/static
COPY --from=build /app/apps/portal/public ./apps/portal/public
EXPOSE 3000
CMD ["node", "apps/portal/server.js"]
