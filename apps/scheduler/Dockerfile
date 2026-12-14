# syntax=docker/dockerfile:1.7
# Node container for @Gezalink/scheduler (docs/api/migration-to-rest-api.md
# Phase 10, infra/docker-compose.prod.yml). Build from the monorepo root:
#
#   docker build -f apps/scheduler/Dockerfile -t gezalink-scheduler .
#
# This process only needs `fetch` and a clock (CLAUDE.md: "no @Gezalink/api or
# @Gezalink/database dependency of its own") but still has no build step —
# `start` runs `src/index.ts` straight through tsx, same reasoning as
# apps/api/Dockerfile. No `pnpm db:generate` here: this image never imports
# `@Gezalink/database` and a Prisma client it never uses would be dead weight.
#
# R2.6 (AUD-033): runs as the image's unprivileged `node` user; see
# apps/api/Dockerfile for why the install itself is done as `node`.

FROM node:22-alpine AS deps
RUN corepack enable && apk add --no-cache libc6-compat \
    && mkdir /app && chown node:node /app
USER node
WORKDIR /app
# No `packages/*/package.json` here at all, deliberately: this is the one
# workspace member with zero `@Gezalink/*` dependencies (just `node-cron` +
# devDeps — see the header above), so none of the six packages need to exist
# in this stage for pnpm to resolve it. That's load-bearing, not just
# minimal: the root `postinstall` (`turbo run db:generate`) runs on every
# `pnpm install` and scopes itself to whatever workspace packages are
# PRESENT ON DISK — if `packages/database/package.json` were copied in here
# (the way `apps/api/Dockerfile` and `apps/portal/Dockerfile` correctly do,
# since they actually depend on it), turbo would find its `db:generate`
# script and try to run `prisma generate` with no schema file in this stage
# to find, exactly the failure documented in phase-10-findings.md §7.2's
# sibling case. Confirmed empirically: `pnpm install` here resolves to
# "Packages in scope: @Gezalink/scheduler" only.
COPY --chown=node:node pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY --chown=node:node apps/scheduler/package.json apps/scheduler/
RUN --mount=type=cache,target=/home/node/.local/share/pnpm/store,uid=1000,gid=1000 \
    pnpm install --frozen-lockfile

FROM deps AS run
WORKDIR /app
COPY --chown=node:node apps/scheduler apps/scheduler
ENV NODE_ENV=production
CMD ["pnpm", "--filter", "@Gezalink/scheduler", "start"]
