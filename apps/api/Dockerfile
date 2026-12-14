# syntax=docker/dockerfile:1.7
# Node container for @Gezalink/api-server (docs/api/migration-to-rest-api.md
# Phase 10, infra/docker-compose.prod.yml). Build from the monorepo root so
# pnpm workspace resolution works:
#
#   docker build -f apps/api/Dockerfile -t gezalink-api .
#
# Unlike the portal, this package has no build step — `start` runs the
# TypeScript source directly through `tsx --conditions=react-server` (see
# CLAUDE.md's "@Gezalink/api-server" section for why that flag is not
# optional: packages/api/src/cron/* and observability.ts import `server-only`,
# which throws under plain Node without it). tsx is a devDependency, so the
# final image keeps the full `node_modules` — `--frozen-lockfile` without
# `--prod`, deliberately.
#
# R2.6 (AUD-033): the process runs as the image's unprivileged `node` user
# (uid 1000). Everything is installed and copied as `node` from the start
# (not a final `chown -R`, which would duplicate node_modules into a second
# layer), and corepack's pnpm download lands in /home/node, so the runtime
# `pnpm --filter ... start` finds it already there and needs no network.

FROM node:22-alpine AS deps
RUN corepack enable && apk add --no-cache libc6-compat openssl \
    && mkdir /app && chown node:node /app
USER node
WORKDIR /app
# NOT `COPY packages/*/package.json packages/` — see apps/portal/Dockerfile's
# comment on this same line: Docker's glob COPY flattens every match to one
# destination basename, silently dropping five of six package.json files.
COPY --chown=node:node pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json ./
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node packages/api/package.json packages/api/
COPY --chown=node:node packages/api-client/package.json packages/api-client/
COPY --chown=node:node packages/auth/package.json packages/auth/
COPY --chown=node:node packages/core-sdk/package.json packages/core-sdk/
COPY --chown=node:node packages/database/package.json packages/database/
COPY --chown=node:node packages/ui-web/package.json packages/ui-web/
# The root `postinstall` (`turbo run db:generate`) runs on every `pnpm
# install`, including this minimal one — and as soon as packages/database's
# package.json is present (needed for workspace resolution regardless of
# whether THIS app depends on it), turbo finds its `db:generate` script and
# runs `prisma generate`, which needs the schema file. Not the whole
# `prisma/` directory (migrations, seed scripts, patches) — `generate` reads
# only these two.
COPY --chown=node:node packages/database/prisma.config.ts packages/database/prisma.config.ts
COPY --chown=node:node packages/database/prisma/schema.prisma packages/database/prisma/schema.prisma
# Cache mount, not a layer: pnpm's content-addressable store survives across
# separate `docker build` invocations (unlike a normal layer, which only
# survives if the preceding layers are byte-identical). Makes repeated builds
# during development fast regardless of whether the COPY'd package.json files
# changed.
RUN --mount=type=cache,target=/home/node/.local/share/pnpm/store,uid=1000,gid=1000 \
    pnpm install --frozen-lockfile

FROM deps AS run
WORKDIR /app
COPY --chown=node:node . .
RUN pnpm db:generate
ENV NODE_ENV=production
EXPOSE 4000
CMD ["pnpm", "--filter", "@Gezalink/api-server", "start"]
