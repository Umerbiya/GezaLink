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
# NEXT_PUBLIC_* are inlined into the client bundle (and next.config.ts bakes the
# CDN host into remotePatterns + the CSP) at BUILD time. A runtime env_file is
# too late for them, so they arrive as build args. See infra/.env.example.
ARG NEXT_PUBLIC_MEDIA_CDN_BASE
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_API_BASE_URL
# S7.1: the R2 S3 endpoint's origin (https://<account>.r2.cloudflarestorage.com), added to the CSP for presigned reads and uploads.
ARG STORAGE_PRESIGN_ORIGIN
ENV NEXT_PUBLIC_MEDIA_CDN_BASE=$NEXT_PUBLIC_MEDIA_CDN_BASE \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
COPY . .
# Next's own incremental build cache, same reasoning — Turbopack/webpack can
# reuse unchanged modules' compiled output across builds instead of
# recompiling the whole app from nothing every time.
# `next build` imports the auth module while collecting page data, and in production that module refuses to
# load without a 32-character BETTER_AUTH_SECRET. The real secret is runtime-only (infra/env/portal.env); this
# placeholder is scoped to this one command (not an ENV, so it is not in the image's environment) and is the
# same pattern .github/workflows/lighthouse.yml uses. Nothing server-side is inlined into the bundle from it.
RUN --mount=type=cache,target=/app/apps/portal/.next/cache \
    pnpm db:generate && \
    BETTER_AUTH_SECRET=build-time-placeholder-not-the-runtime-secret pnpm --filter @Gezalink/portal build

FROM node:22-alpine AS run
WORKDIR /app
# Docker sets HOSTNAME to the container id and Next's standalone server binds to
# it, which leaves 127.0.0.1 (the healthcheck, and any local probe) refused.
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
# R2.6 (AUD-033): runs as the image's unprivileged `node` user (uid 1000). The files are copied
# with --chown so `.next` is the user's own: ISR (the landing pages revalidate every five minutes)
# and the next/image optimizer write under `.next/cache` at runtime, so that directory is created
# up front and owned by `node` as well. sharp keeps no on-disk cache.
COPY --from=build --chown=node:node /app/apps/portal/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/portal/.next/static ./apps/portal/.next/static
COPY --from=build --chown=node:node /app/apps/portal/public ./apps/portal/public
RUN mkdir -p apps/portal/.next/cache && chown node:node apps/portal/.next/cache
USER node
EXPOSE 3000
CMD ["node", "apps/portal/server.js"]
