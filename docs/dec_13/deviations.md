# dec-13 deviations and decisions

One `## R<stage>.<n>` heading per phase. Record each decision answer (DEC-n), and each place where the code contradicted the audit or the phase, with what was done instead.

## R1.1

- **DEC-3 (branch strategy):** owner chose the default: push `v2/overnight-20261130` as is, PR into `v2/main`, merge once CI is green, fast-forward `main` at the release.
- The branch was pushed with `git push -u origin v2/overnight-20261130` after the owner's explicit yes (190 commits ahead of `origin/v2/main`; HEAD `ef4c67d` was on no remote branch before).
- The dec-13 tracking tooling (`docs/dec_13/`, `scripts/dec13-status.ts` and its test, the `dec13:status` script) was uncommitted and not part of the contact-preferences feature. Owner chose a separate commit for it.

## R1.2

- **No `seed` script exists.** The plan says to prefix "`db:migrate`, `db:seed`, `db:studio` and `seed`", but `packages/database/package.json` has no `seed` script, only the `prisma.seed` field and `migrations.seed` in `prisma.config.ts`. Prisma runs those only after `migrate dev` / `migrate reset`, and `db:migrate` is guarded, so nothing was added.
- **The guard reads more than the shell.** `prisma/seed.ts` loads `packages/database/.env` (`dotenv/config`) and `prisma/run-seed.ts` loads the root `.env`, so a shell with no URL could still reach production through `db:seed`. Both files are outside R1.2's Target, so they were left alone; instead the guard judges the effective environment (shell, then `.env.local`, `.env`, root `.env`, none overriding). Follow-up for a cleanup phase: drop the root-`.env` load from `run-seed.ts` and `seed.ts`. The existing `packages/database/.env` (socket URL on the default port 5432) now makes `db:seed` refuse until the developer sets both URLs inline or removes that file.
- **`db:migrate:deploy` comment:** `package.json` cannot hold a comment, so "production-only, unguarded" is stated in `prisma.config.ts`, the guard's header and CLAUDE.md.
- **Test runner:** `packages/database` had none. The unit test uses `node:test` through `tsx --test` (no new dependency, no lockfile change) behind a new `test` script, so `pnpm test` (turbo) now runs it.
- **Query-string overrides:** a `?host=`, `?hostaddr=` or `?port=` parameter overrides the URL in node-postgres, so each counts as part of the target (not in the plan).
- **Not covered:** `prisma migrate reset` / `db push` run as `pnpm exec prisma ...` bypass the scripts. Closing that would need a check inside `prisma.config.ts`, which `migrate deploy` also loads; not attempted.

## R2.2

- Summary rate limit is in memory per `apps/api` process (like `apps/scheduler/src/alerts.ts`), not read back from `cron_runs`: that table has no result column and the phase adds no schema. A restart or a second replica may repeat one summary.
- The cron still has no producer for telegram/whatsapp; its header now says "SMS delivery monitoring". Lock id 1001 kept.
- Bodiless rows are marked exhausted (`alert_sent`, `retry_count` at the cap) without an alert, so they cannot fill the 50-row window. `alertSuperAdmins` was removed (no other caller). The old exhausted-alert test in `notification-channels.test.ts` moved to the new `notification-retry.test.ts`.
- Added `docs/ops/admin-console.md` alerting note and `payload.retryable=false` on OTP failure rows.

## R2.3

- **DEC-10 (upload size caps):** owner chose to keep the current constants and enforce them server-side: receipt 8 MB, verification evidence 8 MB, chat image 10 MB, listing photo 8 MB, listing video 50 MB.
