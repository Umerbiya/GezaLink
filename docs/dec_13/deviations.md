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

## R2.4

- **New matrix key `account.own_data`** (owner approved): `own` on all five columns, mode `read`. A `read` key because a suspended account must pass it; the write refusal comes from `requireActiveUser({ write: true })`. Documented as note 20 of `permission-matrix.md`. Marking a notification read, marking all read and deleting one are NOT writes for a suspended user (own UI state).
- **Files outside the Target list, each needed:** `packages/api/package.json` (the `./public/member-account` export), `packages/api/src/public/session-errors.ts` and its test (the module name in a comment, so `git grep tenant-account` is clean), `CLAUDE.md` (module name, key count 60), and the tests `permissions.test.ts`, `permissions-doc-parity.test.ts`, `saved-search-alert.test.ts` (profile read in the mock).
- **The plan said the function names were "unchanged"; they were `getTenantProfile` / `updateTenantProfile`.** Renamed to `getMemberProfile` / `updateMemberProfile` with the file. `requestAccountDeletion` keeps its name until R3.1; it is a write, so a suspended account is refused it (R3.1 should decide whether a suspended person may delete their own account).
- **Error strings:** the favorites, saved-search and recently-viewed actions now return `UNAUTHENTICATED` for a guest (was `Not authenticated`), which `isUnauthenticated()` recognises, and `account_suspended` / `account_deleted` for status. The portal's client code does not branch on the old text. A signed-in session with no profile row is `UNAUTHORIZED`.
- **`account.ts` untouched:** `getMyAccount` / `updateMyProfile` / `changeMyPassword` serve staff too and are not in the member-data set; they keep their `// permissions: n/a`. Their status gating is not part of AUD-011's list.
- **Mobile gap (found, NOT fixed here):** the app writes favorites and saved searches through `apps/api` `direct-reads.ts` (`PUT/DELETE /favorites/:listingId`, saved-search POST/PATCH/DELETE) as the `authenticated` role. The only authorization is the row-security policies `"own favorites"` and `"own saved searches"` (`FOR ALL ... profile_id = auth.uid()`); no policy, trigger or the route checks `profiles.status` or `deleted_at`, and `apps/api`'s request context does not either. So a suspended or deleted account that still holds a valid session can write both from the app. In-app notifications are read-only for `authenticated` (SELECT grant), so no gap there. A fix is a migration (a `RESTRICTIVE` policy `FOR INSERT/UPDATE/DELETE` requiring the caller to be `active`, plus the same for the three tables' reads for `deleted`), which this phase's Target does not allow; proposed as a follow-up.

## R2.5

- **DEC-8 (email change):** owner chose "yes, only through Better Auth's verified change-email flow".
- **Step 1, the reproduction (AUD-006 c is real):** with A holding X in `profiles.email`, X's sign-up created the `ba_user` and the user-create hook's `upsert` failed with P2002 on `email`; the hook caught and logged it, so **X ended with no profile** (no role, no member area). `profile-email.db.test.ts` drives the real Better Auth instance (`signUpEmail`) and now passes: the profile is created with `email = NULL`, A keeps X.
- **Where the mirror lives:** `databaseHooks.user.update.after` in `packages/auth/src/index.ts`. It acts only when the update came from `/verify-email` with an `updateTo` that equals the written row (`verifiedEmailChange` reads the link's already-verified token), so a name update, a sign-in stamp or an admin edit never touch `profiles.email`. Better Auth carries `emailVerified` over from the old row on a change: a phone-only account that adds its first real email stays `emailVerified = false` (a later change asks only the new address, not the old).
- **`email_in_use` is a `hooks.before` guard on `/change-email`** (checks `profiles.email` and `ba_user.email`, case-insensitive, held by another id). It tells a signed-in member that an address is taken, where Better Auth alone answers a silent `{ status: true }`: the form already did so before this phase, and it is behind a session and the generic per-IP window. A synthetic `@phone.gezalink.invalid` target is `invalid_email`.
- **The old address is told twice at most:** a verified old login address is asked to approve first (Better Auth's `sendChangeEmailConfirmation`, existing); after the verified change a notice (`templates.emailChanged`, the new address masked) goes to the old login address and to the previous `profiles.email` when it differed. A phone-only account has no real old address, so nothing is sent.
- **Files outside the Target list, each needed:** `packages/api/src/auth-server.ts` (wires the new `sendEmailChangedNotice` transport), `apps/portal/messages/{en,am}.json` (the form's copy; the Amharic is mine and wants a native read), `packages/api/src/__tests__/member-actions-status.test.ts` (asserts the update writes only `full_name`), and the new tests `packages/auth/src/__tests__/email-change.test.ts`, `apps/portal/components/marketplace/profile-form.test.ts`, `packages/api/src/email/__tests__/email.test.ts` (one case). `updateMemberProfile(id, fullName)` lost its third parameter; the form is its only caller.
- **Open, left for the owner:** (1) the victim of a pre-claim (X has a login but `profiles.email` NULL while A still holds X) cannot get X back through the form: the change-email call refuses X as `email_in_use` (A holds it) and, once A lets go, as "same" (it is their login email). Resolve with the report below (set A's email to NULL, then set the victim's `profiles.email` to their login email in one owner-approved statement). Until then their notices are in-app only. (2) `admin.ts` staff email edits do not mirror to `profiles.email` (not changed here). (3) Existing mismatching rows were not changed.
- **Not run:** the manual mail check (change the email in the portal against a real mail provider). The flow is covered by the DB test with captured transports; no mail sandbox was available.

### Mismatch report (read-only; run it against production yourself)

```sql
-- R2.5 (AUD-006) mismatch report. READ-ONLY: one SELECT, changes nothing.
-- profiles.email is where every notice goes; ba_user.email is the login identity. They should be equal (case-insensitively), except that a
-- phone-only account has a synthetic login address (@phone.gezalink.invalid) and a NULL profiles.email on purpose.
--
--   kind = email_differs        both rows exist and the two addresses differ (an address set through the old member form, or a drift)
--   kind = login_without_profile  a login with no profile row (the sign-up lost it, as in the pre-claim case)
--   kind = profile_without_login  a profile with no login row
--
-- `held_by` is set when the login address of a row is held by ANOTHER profile's `profiles.email` (a pre-claimed address): that is the
-- row whose owner could not get a profile at sign-up, and the one to resolve first.
SELECT 'email_differs' AS kind,
       p.id, p.role::text AS role, p.status::text AS status, p.deleted_at IS NOT NULL AS soft_deleted,
       p.email AS profile_email, u.email AS login_email, u."emailVerified" AS login_email_verified,
       (SELECT o.id FROM profiles o WHERE o.id <> p.id AND lower(o.email) = lower(u.email) LIMIT 1) AS login_email_held_by
  FROM profiles p
  JOIN ba_user u ON u.id = p.id
 WHERE lower(coalesce(p.email, '')) IS DISTINCT FROM
       CASE WHEN u.email ILIKE '%@phone.gezalink.invalid' THEN '' ELSE lower(u.email) END
UNION ALL
SELECT 'login_without_profile', u.id, NULL, NULL, NULL, NULL, u.email, u."emailVerified",
       (SELECT o.id FROM profiles o WHERE lower(o.email) = lower(u.email) LIMIT 1)
  FROM ba_user u
 WHERE NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = u.id)
UNION ALL
SELECT 'profile_without_login', p.id, p.role::text, p.status::text, p.deleted_at IS NOT NULL, p.email, NULL, NULL, NULL
  FROM profiles p
 WHERE NOT EXISTS (SELECT 1 FROM ba_user u WHERE u.id = p.id)
 ORDER BY 1, 2;
```

## R3.1

- **DEC-1 (what deletion does):** owner accepted the default. Deletion is immediate (no grace period): status `deleted` and PII scrubbed, Better Auth user and sessions deleted, non-terminal listings archived (offers, viewings and threads closed by the existing triggers), a live subscription cancelled now with no refund (Q3), `awaiting_payment` orders cancelled, `payment_submitted` orders left to Finance (listed in the audit row), invoices kept as issued.
- **`account.purge_auth` is always queued by the door, not only on failure.** The plan said the job is the fallback; queuing it in the same transaction closes the window between the commit and the purge (a crash there would leave a login for a deleted profile). The inline attempt still runs and the job is idempotent, so the cost is one extra row.
- **Re-authentication over REST is "a session minted in the last five minutes".** The app's re-auth is a sign-in; the portal accepts the sudo cookie (password re-entry) or a fresh session, so Google and phone-only members can leave. `RequestIdentity` gained `session_created_at`.
- **`afterCommit(fn)` on the contract handler context** (`apps/api/src/routes/v1/contracts.ts`): post-commit work cannot run inside `withUser`. A failure is logged and never fails the response. Outside the phase's Target list.
- **`packages/auth/src/index.ts` refuses a sign-in of a `deleted` profile** in `session.create.before` (`account_deleted`): defence in depth while a purge job is pending. Outside the Target list.
- **A suspended member may delete their own account** (the plan's open question from R2.4): the key `account.delete` has mode `read`, so a suspension does not block it. Staff may not (an Admin removes access instead).
- **`phone_number` is set to NULL, no tombstone** (the column is nullable), so the number can be registered again by anyone.
- **More is scrubbed than the plan listed:** verifications are revoked or rejected with their numbers cleared, billing details, favorites, saved searches, recently viewed, push tokens and bell notices are deleted, and the person's own offers and viewings on other people's listings are closed (an accepted offer is rescinded and its listing goes back to `active`). The door uses the internal offer and viewing helpers because the public doors refuse a suspended caller (`_chat_uid()`).
- **`send.ts` gained `farewell`** (the address and language carried by the job) because a deleted profile is "nobody" to `notifications.send`; it is accepted only for `account.deleted`, a test pins that. The notice is email only. **The Amharic words of the notice, of the portal's delete dialog and of the privacy copy are mine and need a native read.**
- **Not touched:** listing photos (the listing is an archived record), unspent entitlements, the evidence files of verifications (the existing `verification-expiry` purge removes them after 90 days), messages (`trg_messages_follow_account` blanks the person's own bodies at once; the privacy copy still says "a 90-day hold so a report can be checked", which the snapshot at report time satisfies).
- **Mobile is R3.2's:** the app's copy map entries for the new wire codes `reauth_required` and `account_deleted` and the delete screen are not in this phase.

## R2.6

- **Verified without BuildKit.** This machine's Docker has no `buildx`, so `RUN --mount=type=cache` (already in all three Dockerfiles) cannot run locally. The images were built from scratch copies of the Dockerfiles with only the `--mount=type=cache,target=...` flag removed; every other line (`--chown`, `USER node`, the stages) is the committed text. The committed Dockerfiles themselves were **not built here**; the cache mount on the pnpm store now names `uid=1000,gid=1000` and the home path (`/home/node/...`), which is the one thing the scratch build does not exercise. Build them once on the VPS (BuildKit) before releasing.
- **api and scheduler install as `node`, not `chown -R`.** The plan said `--chown` on the copies; the stages also switch to `USER node` before `pnpm install`, so `node_modules` is the user's own without a second layer holding it again, and corepack's pnpm download lands in `/home/node` at build time (the runtime `pnpm --filter ... start` therefore needs no network). The portal's runtime stage uses `COPY --chown` plus a `node`-owned `.next/cache`, as planned.
- **Portal build needs a `DATABASE_URL` the Dockerfile does not give it** (existing, not caused by this phase): `next build` collects page data and `packages/database` refuses a URL that is not the pgBouncer form. The local build only passed with a placeholder on that one command (scratch copy). The VPS build gets it from somewhere (see the next point); the Dockerfile should not depend on that.
- **Found, not fixed (outside the Target list): the root `.env` is in the Docker build context.** `.dockerignore` does not list `.env*`, so `COPY . .` puts the root `.env` (production, per CLAUDE.md) into the api image's final layer and the portal's build stage. Add `.env`, `.env.*` (keeping `!.env.example`) and `infra/env`, `infra/secrets` to `.dockerignore`. The local test images were deleted after the checks.
- **Dependabot is not enabled by this commit alone.** `.github/dependabot.yml` and `codeql.yml` take effect once merged to the default branch; the owner checks the Insights > Dependency graph > Dependabot page on the remote. CodeQL on a private repository needs GitHub code scanning (Advanced Security); if the plan does not include it the workflow fails visibly and can be deleted.
