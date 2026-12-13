# Stage 1: Secure the work, guard production, make CI trustworthy

Goal: the v2 build is on the remote; no routine command can touch the production database; CI is green, so a new red means a new regression. **No behaviour change** in any phase of this stage.

## R1.1 Push the branch and land the contact-preferences work

- **Type:** ops
- **Resolves:** AUD-002, AUD-020
- **Depends on:** none
- **Decision:** DEC-3

**Goal & scope.** Put Stages 3 to 7 on the remote, then verify and commit the uncommitted contact-preferences follow-up (S5.4) as one commit. **Out of scope:** any change to that feature beyond what its own checks need.

**Target.** git (branch `v2/overnight-20261130`); the files in `git status`, notably `packages/database/prisma/migrations/20261217100000_v2_contact_preferences/`, `packages/api-client/src/contracts.generated.ts`, `apps/api/openapi.json`, `apps/portal/components/account/`, `marketplace-app/src/app/contact-settings.tsx`.

**Steps.**
1. `git fetch origin`, then re-check AUD-002: `git branch -r --contains HEAD`, `git rev-list --count origin/v2/main..HEAD`.
2. **Ask the owner**, then push the committed history with an upstream: `git push -u origin v2/overnight-20261130`. Do this before anything else.
3. Build a scratch database the way CI does, with `DIRECT_URL` and `DATABASE_URL` **inline** (never the root `.env`): `psql "$DIRECT_URL" -f infra/postgres/ci/roles.sql && pnpm --filter @Gezalink/database exec prisma migrate deploy`. Use a fresh database name on the dev container (`infra/docker-compose.dev.yml`, port 55432).
4. Run `pnpm --filter @Gezalink/api test` and `pnpm --filter @Gezalink/api-server test` against it (including `contact.db.test.ts`, `idor-sweep.test.ts`, `engagement-contracts.test.ts`).
5. `pnpm generate:api`. Commit the feature (`feat(engagement): contact preferences (S5.4 follow-up)`), push, and open the PR into `v2/main` (DEC-3).

**Edge cases / rollback.**
- The migration runs `ALTER TYPE "ContactChannel" ADD VALUE 'telegram'` and must not use the value in the same transaction. Apply it on a fresh database **and** on one built from the migrations before it (the production path).
- Do not squash or rewrite history: the status files cite commit hashes.
- Never stage another person's uncommitted files without asking. List anything not part of this feature and ask first.

**Verification & acceptance.**
- `git branch -r --contains HEAD` lists `origin/v2/overnight-20261130`.
- The DB suites pass on the scratch database (counts recorded in the commit body).
- `generated-freshness.test.ts` passes.
- `git status` is clean, or only files the owner chose to keep out remain.

## R1.2 Guard the Prisma CLI against production

- **Type:** tooling
- **Resolves:** AUD-003
- **Depends on:** none

**Goal & scope.** `db:migrate`, `db:seed`, `db:studio` (and any `migrate dev|reset`, `db push`) refuse a target that is not an allow-listed local database, unless explicitly overridden. **Out of scope:** the deliberate production `migrate deploy` (run with an inline `DIRECT_URL` from the release runbook).

**Target.** `packages/database/prisma.config.ts`, `packages/database/package.json`, new `packages/database/scripts/guard-target.ts` + its test, `.github/workflows/lighthouse.yml` (seed step env), `CLAUDE.md` (Common Commands).

**Steps.**
1. `prisma.config.ts`: stop loading `../../.env`. Load `packages/database/.env.local` (gitignored) when present, else rely on the shell. Remove the Vercel comment.
2. `guard-target.ts` parses `DIRECT_URL` / `DATABASE_URL` and exits non-zero unless the host is local **and** the port is allow-listed (`55432`, `55433`; `5432` only with `GEZALINK_LOCAL_DB=1`), or `GEZALINK_ALLOW_REMOTE_PRISMA=<exact host:port/db>` names the target. The SSH tunnel maps production to `localhost:5432`, so a host check alone is not enough.
3. Prefix `db:migrate`, `db:seed`, `db:studio` and `seed` with `tsx scripts/guard-target.ts &&`. Leave `db:migrate:deploy` unguarded, but name it production-only in a comment and in CLAUDE.md.
4. `lighthouse.yml`: set `GEZALINK_LOCAL_DB=1` on the seed step.

**Edge cases / rollback.** `packages/database/.env` exists and also points at port 5432 (the tunnel). The guard reads the effective env, so it is covered. Rollback is a revert.

**Verification & acceptance.**
- Unit test covering: `localhost:5432` refused; `localhost:55432` allowed; override honoured; malformed or missing URL refused.
- Manual: with the root `.env` exported, `pnpm db:migrate` stops with the guard's message before Prisma starts.
- `lighthouse.yml` still seeds (or the change is named as not run in CI).

## R1.3 CI green: sweep pins and the registry allow-list

- **Type:** tooling
- **Resolves:** AUD-009
- **Depends on:** R1.1
- **Decision:** DEC-7

**Goal & scope.** Every check that `portal-ci.yml`, `api-ci.yml` and `mobile-ci.yml` run passes on the branch. **Out of scope:** removing the four orphan RPC routes (installed builds; R6.4).

**Target.** `apps/portal/.env.example:143`, `marketplace-app/src/i18n/messages.ts` (DEC-7), `infra/scripts/legacy-sweep-pending.txt`, `apps/api/src/__tests__/registry.test.ts`.

**Steps.**
1. Reword `apps/portal/.env.example:143` ("deal documents" → "signed documents").
2. DEC-7: fix the new retired term in `messages.ts`, or raise its pin with a justification.
3. `infra/scripts/verify-legacy-sweep.sh --update` to drop the pin of the deleted `packages/api/src/email.ts`. Review the diff: removals and the DEC-7 line only.
4. `registry.test.ts`: add `KEPT_FOR_INSTALLED_BUILDS = ['cancel_showing','confirm_showing','create_inquiry','get_public_offer_counts']` (comment: removed by dec-13 R6.4). Assert the leftover set **equals** this list, so a new orphan still fails and removing one forces the list to shrink.

**Edge cases.** Do not weaken the sweep's patterns.

**Verification & acceptance.** `infra/scripts/verify-legacy-sweep.sh` exits 0; `pnpm test` exits 0 without a database; the three workflows are green on the PR.

## R1.4 Migration order cannot regress

- **Type:** tooling
- **Resolves:** AUD-020
- **Depends on:** none

**Goal & scope.** A new migration always sorts after every existing one; today's date (2026-12-13) sorts before four committed migrations (`20261214…` to `20261217…`). **Out of scope:** renaming existing migrations.

**Target.** A new test (for example `packages/database/src/__tests__/migration-order.test.ts`, or `scripts/__tests__/`), `CLAUDE.md`.

**Steps.**
1. Test: the folder names under `packages/database/prisma/migrations/` (excluding the baseline and `migration_lock.toml`) are unique and strictly increasing. In CI on a PR, any **added** folder must sort after the newest folder on the base branch (`git diff --name-only --diff-filter=A origin/<base>...HEAD`).
2. CLAUDE.md: "create with `prisma migrate dev --create-only` against a scratch DB, then rename the folder to a timestamp after the newest existing one".

**Verification & acceptance.** The test fails on a deliberately mis-named folder (`20261213000000_x`) and passes on the tree.

## Exit gate

- `origin` holds the branch; `git status` clean.
- The Prisma guard refuses the production `.env` (manual check recorded).
- `portal-ci`, `api-ci` (with its database) and `mobile-ci` are green on the PR into `v2/main`.
- Trailer: `Dec13-Gate: 1`.
