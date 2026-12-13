# Stage 2: Security and privacy defects

Goal: close the defects that leak or misdirect personal data, waste money on SMS, or let a constraint be bypassed by a client. Every phase is a behaviour change with its own tests. Phases R2.1, R2.2, R2.3, R2.4 and R2.6 are independent; R2.5 follows R2.4.

## R2.1 Email: no recipient override in production, and real tests

- **Type:** build
- **Resolves:** AUD-010, AUD-028
- **Depends on:** R1.3

**Goal & scope.** `EMAIL_DEV_RECIPIENT_OVERRIDE` can never reroute production mail, and the email service (`packages/api/src/email/*`, added in `ef4c67d`) is properly tested. **Out of scope:** new templates, provider changes.

**Target.** `packages/api/src/email/{config,send}.ts`, `packages/api/src/email/__tests__/`, `apps/api/src/env.ts`, `apps/portal/src/boot-env.ts`, `infra/env/{api,portal}.env.example`, root `.env.example`.

**Steps.**
1. `devRecipientOverride()` returns `null` when `isProduction()`.
2. Both boot checks **refuse to start** in production when `EMAIL_DEV_RECIPIENT_OVERRIDE` is set (name the variable in the message). Log an error at boot when `EMAIL_ENABLED=false` in production: the staff roles cannot sign in without email (`todo_v2.md`).
3. Tests, covering:
   - the `resolveProvider` order (explicit, smtp, resend, http, the production default `smtp`, the dev default `log`);
   - the production throw when unconfigured;
   - the override ignored in production and honoured in dev (subject prefixed);
   - placeholder detection;
   - `smtpSettings` (`secure` by port 465, `requireTls` default on, `rejectUnauthorized` default on);
   - `fromAddress` fallbacks;
   - `sendEmailSafe` never throws and never logs the body or a code.
4. Document `SMTP_*`, `EMAIL_FROM_AUTH`, `EMAIL_FROM_SUPPORT`, `EMAIL_REPLY_TO`, `EMAIL_SUPPORT_ADDRESS`, `EMAIL_ENABLED` and `EMAIL_DEV_*` in the `infra/env` examples (the root example already has them).

**Edge cases.** Staging runs with `NODE_ENV=production` (R5.1). Staging therefore uses a provider sandbox, or `EMAIL_ENABLED=false`, never the override. Write this into R5.1's runbook.

**Verification & acceptance.** The new tests pass. `NODE_ENV=production EMAIL_DEV_RECIPIENT_OVERRIDE=x@y node …` boot of `apps/api` exits non-zero with the variable named (run with the other required env stubbed; record the output).

## R2.2 Stop the OTP retry storm

- **Type:** build
- **Resolves:** AUD-031
- **Depends on:** R1.3

**Goal & scope.** The `notifications` cron never re-sends an auth code, never sends a placeholder text, and raises **one** aggregated alert per run, without phone numbers. **Out of scope:** OTP delivery itself (`sms.ts` providers) and Better Auth's OTP flow.

**Target.** `packages/api/src/cron/notification-retry.ts`, `packages/api/src/sms.ts` (`logAuthOtpDelivery`), a new `packages/api/src/__tests__/notification-retry.test.ts`, `docs/ops/admin-console.md` (alerting note).

**Steps.**
1. Retry only rows that carry something to re-send: `payload.body` present, and template not in a `NEVER_RETRY` set (`auth_otp`, and any template whose name starts with `auth_`). A sign-in code is time-limited, so re-sending it is wrong even with a body.
2. Mark OTP failure rows as non-retryable at write time (`sms.ts:143`: `retry_count = MAX_RETRIES` and `alert_sent = true`, or `payload.retryable = false`), so old rows are also skipped (the filter in step 1 covers them).
3. Remove the per-row `alertSuperAdmins` fan-out. At the end of a run, if any row exhausted its retries, send **one** summary (counts by channel and template, oldest failure time, **no recipient**), by email and Sentry only, never SMS. Rate-limit it to one per 6 hours, with the same semantics as `apps/scheduler/src/alerts.ts`, using a `system_configuration`-free mechanism (for example the `cron_runs` row's result, read back by the health route).
4. OTP delivery health: report `otp_failed_last_hour` in the cron result. The health route (R4.1 extends it) can alert when it crosses a threshold (config constant), which tells staff that the SMS provider is down without per-user messages.
5. Decide (recorded in deviations) whether the cron still has a real producer. `telegram` and `whatsapp` have none today (grep). If none remains, rename the job's purpose in its header comment to "SMS delivery monitoring"; the lock id (1001) stays.

**Edge cases / rollback.** Existing failed `auth_otp` rows in production must not be sent after the deploy: the step-1 filter guarantees that. Rollback is a revert (no schema change).

**Verification & acceptance.**
- Tests:
  - an `auth_otp` failed row is never sent;
  - a row without a body is never sent;
  - a row with a body is retried up to 3 times;
  - exhausting several rows produces exactly one summary;
  - the summary contains no phone number or email;
  - the summary is suppressed within 6 hours.
- `pnpm --filter @Gezalink/api test -- notification-retry` passes.

## R2.3 Enforce upload sizes on the server

- **Type:** build
- **Resolves:** AUD-030
- **Depends on:** R1.3
- **Decision:** DEC-10

**Goal & scope.** No object larger than its kind's cap is accepted into a receipt, a verification, a chat message or a listing, whatever the client declared. **Out of scope:** image transcoding, antivirus.

**Target.** `packages/api/src/storage.ts` (a routed `storageObjectSize(key)` next to `storageObjectExists`, built on `getR2ObjectSize`), `packages/api/src/modules/billing/payment.ts` (receipt submit), `modules/identity/verification.ts` (submit and before approve), `modules/engagement/conversations.ts` (send with images), `modules/listings/media.ts` and `apps/api/src/routes/v1/media.ts` (photo confirm), `apps/api/src/jobs/analyze-media.ts`, the related tests, the error copy maps if a new code is needed (reuse `file_too_large`).

**Steps.**
1. Add `storageObjectSize(key): Promise<number | null>`. It routes by `bucketForKey` and is **fail-closed**: an error means "unknown", which the callers treat as a refusal, like `storageObjectExists`.
2. At each "the upload is done" step (receipt submit, evidence submit, message send with `attachment_keys`, photo confirm), HEAD every key. Refuse with `file_too_large` when the size exceeds the kind's cap or differs from the declared `size_bytes` by more than a small tolerance. On refusal, delete the object (best effort).
3. `analyze-media`: HEAD before download and skip (record `image_quality` warn with reason `too_large`) above the photo cap, so the API never buffers an oversized object.
4. Keep the presigned PUT TTL short (300 s, already the default) and the `ContentType` signed (unchanged).

**Edge cases / rollback.**
- An object written before the deploy and still pending (a receipt uploaded, not yet submitted) is checked at submit: correct behaviour.
- R2 HEAD latency adds one round trip per attachment. Chat sends with several images HEAD in parallel.
- Rollback is a revert.

**Verification & acceptance.**
- Unit tests with a fake storage cover each flow: over-cap refused and deleted, size mismatch refused, storage error refused, normal size accepted.
- An analyze-job test confirms an oversized photo is skipped without a download.
- The existing receipt, verification, chat and media suites pass, including the DB suites on a scratch DB.

## R2.4 Account status on every member write

- **Type:** build
- **Resolves:** AUD-011, AUD-024
- **Depends on:** R1.3

**Goal & scope.** The session-only "public" Server Actions honour `profiles.status` and `deleted_at` (suspended: reads only; deleted: nothing) and are visible to the matrix tooling. The retired "tenant" names go. **Out of scope:** email (R2.5) and deletion (R3.1).

**Target.** `packages/api/src/public/{favorites,saved-searches,notifications,recently-viewed,tenant-account}.ts`, `packages/api/src/account.ts`, a new helper in `packages/api/src/core/` (re-exported as needed), `packages/api/src/core/permissions.ts` + `docs/architecture/permission-matrix.md` (only if a key is added), the portal imports of `@Gezalink/api/public/tenant-account` (`auth-sync-listener.tsx`, `profile-form.tsx`, the `(member)` and `(wizard)` layouts, `account/page.tsx`, `account/profile/page.tsx`, `notifications/page.tsx`, `pricing/page.tsx`).

**Steps.**
1. Add `requireActiveUser({ write })`. It reads `id, role, status, deleted_at` for the session user (the same rule as `actorFromProfile`), refuses `deleted` / `deleted_at` always, and refuses `suspended` when `write` (`account_suspended`).
2. Use it in every function of the five files. `getPublicAuthState` returns `hasProfile: false` for a deleted profile, so the member area closes.
3. Matrix: check `PERMISSION_MATRIX` for an existing key covering a user's own favorites, saved searches and notifications. If none fits, add one `own` key (for example `account.own_data`, role `user`, suspended read-only), with an allow test, a deny test, the doc row and a `permissions-doc-parity` pass. Replace the `// permissions: n/a` comments with `assertCan` calls.
4. Rename `public/tenant-account.ts` → `public/member-account.ts` (`getMemberProfile`, `updateMemberProfile`, `getPublicAuthState` unchanged) and update the portal imports. The deletion export stays until R3.1 replaces it.
5. Decide (and record in `permission-matrix.md`) whether marking a notification read is a "write" for a suspended user. Proposal: allowed (own UI state).

**Edge cases / rollback.**
- The mobile app's favorites and saved searches go through `apps/api` RPCs and direct reads. Check that they reach the same rule (SQL functions use `auth.uid()`). If a gap appears, add the status check in SQL in this phase's migration, or record it as a deviation for a follow-up.
- No schema change unless the mobile gap needs one.

**Verification & acceptance.**
- Unit tests per action: suspended → writes refused, reads allowed; deleted → everything refused; active → unchanged.
- `modules-permissions.test.ts` and `permissions-doc-parity.test.ts` pass.
- The portal tests pass; `git grep -n "tenant-account"` finds nothing outside docs/archive.

## R2.5 Verified email change, and a profile for every sign-up

- **Type:** build
- **Resolves:** AUD-006
- **Depends on:** R2.4
- **Decision:** DEC-8

**Goal & scope.** The email that receives notices is always a verified address that the account controls, and a sign-up always gets a profile. **Out of scope:** phone-number change (already OTP-verified).

**Target.** `packages/api/src/public/member-account.ts` (after R2.4), `packages/auth/src/index.ts` (the user-create `upsert` at `:402` and a user-update hook), `packages/api/src/public/auth.ts:275-290` (`ensureProfile`-style create), `apps/portal/components/marketplace/profile-form.tsx`, the email templates for the change (Better Auth's `changeEmail` verification and a notice to the old address), a DB test.

**Steps.**
1. Write a DB test that **reproduces** AUD-006(c): user A sets `profiles.email` to X; then X signs up. Record whether X ends up without a profile. Keep the test either way.
2. Remove `email` from `updateMemberProfile`. Wire Better Auth's verified change-email flow in the profile form: verification goes to the new address, a notice to the old one.
3. Mirror `ba_user.email` → `profiles.email` only after verification, in an auth user-update hook. Map a unique violation to `email_in_use` before the verification mail goes out.
4. Make profile creation at sign-up resilient. If `profiles.email` is held by another id, create the profile with `email = NULL` and log a warning (and the same in `public/auth.ts`'s create). A sign-up must never end without a profile.
5. One-off, read-only report for the owner: profiles whose `email` differs from their `ba_user.email`. List them; changing them is the owner's decision.

**Edge cases / rollback.**
- Phone-only accounts carry a synthetic `@phone.gezalink.invalid` email (`isSyntheticPhoneEmail`). The change-email flow must treat adding a first real email as a change with verification.
- Rollback is a revert. The mirror hook is additive.

**Verification & acceptance.**
- The step-1 test passes after step 4.
- A DB test: an unverified change leaves `profiles.email` unchanged, and verification updates both.
- A portal test of the form.
- Manual: change the email in the portal, the verification reaches the new address, and notices go to the new address only after verification (or named as not run without a mail sandbox).

## R2.6 Non-root containers and dependency automation

- **Type:** tooling
- **Resolves:** AUD-033
- **Depends on:** R1.3

**Goal & scope.** The three images run as an unprivileged user, and dependency advisories arrive automatically. **Out of scope:** upgrading dependencies (Dependabot opens those PRs).

**Target.** `apps/api/Dockerfile`, `apps/portal/Dockerfile`, `apps/scheduler/Dockerfile`, a new `.github/dependabot.yml`, optionally `.github/workflows/codeql.yml`.

**Steps.**
1. Each Dockerfile: `USER node` (the `node` images ship that user) after the files are copied with `--chown=node:node`. The portal's `.next/cache` and any `sharp` cache must be writable by that user.
2. `dependabot.yml`: `npm` for `/` (pnpm lockfile) and `/marketplace-app`, `github-actions` for `/`, `docker` for the three Dockerfiles. Weekly schedule, grouped minor and patch updates.
3. Optional: CodeQL for JavaScript/TypeScript on PRs.

**Edge cases / rollback.** A volume that root wrote before (none for the app containers; check `docker-compose.prod.yml` mounts) would need `chown`. Rollback is a revert.

**Verification & acceptance.** `docker build` of each image, then `docker run --rm <image> id -u` prints a non-zero uid. The image starts and answers `/health` locally (or named as not run). GitHub shows Dependabot enabled after merge **[owner checks the remote]**.

## Exit gate

- R2.1–R2.6 done; `pnpm test`, the DB suites on a scratch DB, and the mobile checks are green.
- `scripts/matrix-coverage.ts` shows the new or used keys with allow and deny tests.
- Trailer: `Dec13-Gate: 2`.
