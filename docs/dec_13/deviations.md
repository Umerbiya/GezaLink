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
- **Files outside the Target list, each needed:** `billing/orders.ts` (receipt submit is `submitReceipt` here, not in `payment.ts`; `MAX_RECEIPT_BYTES` moved here and `payment.ts` re-exports it, to avoid an import cycle), `identity/transitions.ts` (approve lives here, not in `verification.ts`), `engagement/plumbing.ts` (`ConversationDeps`), `listings/index.ts` (exports `MAX_PHOTO_BYTES` for the job), `packages/api/package.json` (the `./storage/upload-size` export, which `apps/api` needs), and a new pure file `storage/upload-size.ts` (the cap/declared-size rule and `checkUploadedObjects`; kept out of `storage.ts` so a test that mocks the storage module cannot knock it out). Test helpers and mocks (`identity` and `engagement` `__tests__/helpers.ts`, three `apps/api` contract tests, `listings-contracts.test.ts`, `service.db.test.ts`) gained a fake `objectSize`.
- **"Differs from the declared `size_bytes`" applies only where a declared size survives to the done step.** The row of a video (`requestVideoSlot` stores `size_bytes`) is compared at `POST /v1/media/video/confirm`, which already HEADed the object; the check now also refuses a size more than 1 KiB off. A receipt, an evidence file, a message image and a photo carry no declared size into `submitReceipt` / `submitVerification` / `sendMessage` / `addMedia` (only the cap applies there); adding one would change four contracts and both clients, which is outside this phase.
- **No "photo confirm" endpoint exists for photos.** The photo's done step is `addMedia` (`POST /listings/:id/media`, and the portal's `uploadListingPhotoAction`, which already checks `file.size` before it uploads). `addMedia` now measures the stored object, deletes an oversized one, and records the real size in `listing_media.size_bytes` (the column existed and photos left it NULL).
- **Missing photo object is `invalid_media_key`**, an existing code with copy in both apps ("upload it again"). A new code would need contract, generated-file and copy-map changes. The same reasoning left the declared `errors` lists of `submitReceipt`, `submitVerification`, `sendMessage` and `addMedia` as they were: `file_too_large` already has copy in both apps and maps to `VALIDATION_ERROR`.
- **analyze-media records the oversized photo as analysed with no dimensions** (`analyzed_at` set, `size_bytes` set, no `phash`, width or height), not an `image_quality` row with reason `too_large`: `checks/image-quality.ts` is outside the Target. The effect is the planned one, a `warn` for the moderator (an analysed photo with no size reads as low resolution), and the duplicate check ignores a row with no hash. The object stays in the bucket. An object that cannot be sized throws, so the drain retries it as before.
- **Verification approve refuses with `file_too_large` but deletes nothing** (the row still names the file; the moderator can reject it).
- **Not run:** the video confirm change has no test (the route has none today and needs R2); it is a one-line condition over `judgeUploadSize`, which the unit tests cover.
