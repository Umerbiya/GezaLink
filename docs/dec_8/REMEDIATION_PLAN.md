# Remediation plan, 2026-12-08

Source: `docs/dec_8/AUDIT_REPORT.md` (28 findings). Each module below is self-contained and has a standalone prompt in `docs/dec_8/modules/`. A module changes only the files it lists.

## Sequencing

Progress is tracked in `docs/dec_8/STATUS.md` (generated: `pnpm dec8:status`); the copy-paste prompts are in `docs/dec_8/prompt.md`.

```
Wave 1 (parallel, independent):   M1  auth rate limits          M2  outbox lease
                                  M3  chat-report console       M5  admin legacy hardening
                                  M6  feature-flag alignment
Wave 2 (sequential):              M4  legacy media removal  ->  M7  dead code  ->  M8  repo hygiene
Wave 3 (cross-app):               M9  feed paging and read bounds
Gated:                            M10 compat stub retirement (needs production usage evidence)
Deferred (after launch):          M11 complexity refactors
```

- M4 must precede M7: both edit `packages/api/src/index.ts` and `media.ts`; M7's list deliberately excludes what M4 deletes.
- M7 must precede M8: M8's comment cleanup assumes the deleted files are gone.
- M1, M2, M3, M5, M6 touch disjoint files and may run in separate sessions at the same time. M1 and M5 both end with a run of `packages/api` unit tests; run them in different scratch databases.
- M9 changes the app and the API together; do not start it while the uncommitted `marketplace-app` changes in the working tree are unresolved (see M9 constraints).
- M10 does not start until the evidence step in its prompt is satisfied. M11 is not a launch blocker.

Standing rules for every module (from `CLAUDE.md`): never write a status column directly (SQL doors only); a new action needs a matrix key, an allow test and a deny test; never import `@Gezalink/database` inside `packages/api/src/modules/**`; the root `.env` is production, so set `DATABASE_URL` / `DIRECT_URL` inline to a scratch database for any test that needs one (`gezalink:devpassword@localhost:55432`); do not edit generated files by hand (run `pnpm generate:api`); do not stage unrelated uncommitted files (`marketplace-app/package.json`, `package-lock.json` and several `marketplace-app/src` files are someone else's work in progress).

Baseline check before and after every module: `pnpm type-check`, `pnpm lint`, `pnpm test` (no database), plus the module's own commands.

---

## Module 1: Auth rate limits that match the real endpoints

- **Wave:** 1
- **Depends on:** none
- **Resolves:** BUG-001, BUG-002, GAP-004, COMP-002.
- **Target files:**
  - create `packages/api/src/auth-limits.ts` (the table and `authRequestAllowed`, moved from `apps/api/src/auth-limits.ts`); add `"./auth-limits"` to `packages/api/package.json` `exports`.
  - modify `apps/api/src/auth-limits.ts` (re-export or delete), `apps/api/src/server.ts:129-134`, `apps/api/src/env.ts:85-91`, `apps/portal/src/app/api/auth/[...all]/route.ts`, `packages/auth/src/index.ts:463-476`, `packages/api/src/public/rate-limit.ts:66-72`.
  - tests: `apps/api/src/__tests__/auth-limits.test.ts` (extend), new `packages/api/src/__tests__/auth-limits-coverage.test.ts`, `apps/portal` route test.
- **Implementation spec:**
  1. Move the table to `packages/api`; export `AUTH_LIMITS`, `authRequestAllowed(path, body, ip, allow?)`. The IP comes from `clientIpFrom(x-forwarded-for)` on the portal and `req.ip` (one trusted hop) on the API.
  2. Correct the `/forget-password` key to `/request-password-reset`. Add rules for every path that sends a message or checks a code: `/phone-number/request-password-reset` (field `phoneNumber`, same windows as send-otp), `/phone-number/reset-password`, `/sign-in/phone-number`, `/email-otp/request-password-reset`, `/forget-password/email-otp`, `/email-otp/request-email-change`, `/email-otp/send-verification-otp` (exists), `/email-otp/check-verification-otp`, `/email-otp/verify-email`, `/email-otp/reset-password`, `/sign-in/email-otp`, `/send-verification-email`. Verify each name against `better-auth@1.7.30` (`node_modules/.pnpm/better-auth@*/node_modules/better-auth/dist/{api/routes,plugins}`), not from memory.
  3. Deny-by-default: any `POST` under the auth base path that has no row gets the generic per-IP window (for example 120 per hour), so a new Better Auth endpoint is never unmetered. Normalize the path (strip trailing slashes, collapse `//`, lower-case) before matching.
  4. Portal: `GET` stays a plain pass-through; `POST` calls `authRequestAllowed` on the path after `/api/auth` and answers `429 { error: 'rate_limited' }`. It must clone the request before reading the body (a `Request` body is single-use).
  5. Update `customRules` in `packages/auth/src/index.ts` to the same corrected paths (it stays as the in-memory backstop).
  6. `apps/api/src/env.ts`: in production, a missing `REDIS_URL` is fatal (as the portal does in `boot-env.ts`). Keep it a warning outside production.
  7. Fail-closed for the SMS and email send paths only: add an optional `failClosed` flag on a rule; `slidingWindowAllow` gets a `{ failClosed }` option that returns `false` when Redis is absent or errors. Everything else stays fail-open.
  8. Delete the duplicated windows in `public/rate-limit.ts` that now live in the shared table (`getOtpRequestLimit`, `getOtpVerifyLimit`, `getAccountCreateLimit`, `getPasswordSignInLimit`, `getPasswordResetLimit`) by making them read the table, so one number exists per key.
- **Edge cases:** a body that is not JSON or lacks the identifying field (leave to Better Auth, but still apply the per-IP window); phone normalization (`replace(/\D/g,'').slice(-9)`) unchanged; `GET /api/auth/callback/*` and `/jwks` must not be limited; the portal's own `login`, `verify-2fa`, `resend-2fa` routes are separate segments and keep their own limiter.
- **Dependencies:** none. Run first.
- **Verification:**
  - Unit: a test that builds the real auth instance (`createGezalinkAuth` with a stub transport) and lists the endpoint paths from `auth.api`; it fails if a path whose name contains `otp`, `password`, `verify`, `sign-in`, `sign-up` or `email` has no rule or is not covered by deny-by-default.
  - Unit: trailing slash, double slash and case variants of `/phone-number/send-otp` are limited.
  - Unit: with `allow` stubbed to `false` for the per-phone window, `/phone-number/request-password-reset` returns 429 on both the API and the portal handler.
  - `pnpm --filter @Gezalink/api-server test -- auth-limits`, `pnpm --filter @Gezalink/api test -- auth-limits`, `pnpm --filter @Gezalink/portal test`.
  - Manual: against a scratch API with Redis, call `/v1/auth/phone-number/request-password-reset` four times for one number; the fourth is 429. Stop Redis and repeat: send paths answer 429 (fail closed), `sign-in/email` still answers.
- **Rollback:** revert the commit; no data or schema change. The fail-closed paths are the only user-visible risk (a Redis outage blocks code requests); the flag per rule makes it a one-line change to relax.

## Module 2: Outbox claims become leases

- **Wave:** 1
- **Depends on:** none
- **Resolves:** GAP-001.
- **Target files:** `apps/api/src/routes/internal/index.ts` (`prismaDrainStore.claim`, `/jobs/stats`, `/cron/health` outbox query), `apps/api/src/jobs/drain.ts`, `apps/api/src/cron-health.ts`, `apps/api/src/__tests__/jobs-drain.test.ts`, `apps/api/src/__tests__/cron-health.test.ts`, `docs/ops/` (a short note in the existing runbook that describes the outbox, if one exists).
- **Implementation spec:**
  1. Claim query: `WHERE done_at IS NULL AND deferred_at IS NULL AND (claimed_at IS NULL OR claimed_at < now() - make_interval(mins => $lease)) AND kind filter`. `$lease` defaults to 10, exported as `OUTBOX_LEASE_MINUTES` from `jobs/handlers.ts` next to `MAX_ATTEMPTS`. Keep `ORDER BY created_at LIMIT n FOR UPDATE SKIP LOCKED`.
  2. The claim already increments `attempts`; a reclaimed row therefore counts toward `MAX_ATTEMPTS`. In `drain.ts`, a row reclaimed with `attempts > MAX_ATTEMPTS` is parked (`markDeferred`) without running its handler, with `last_error` "lease expired N times".
  3. `/jobs/stats`: add `stale_claims` per kind (`claimed_at < now() - lease`). `/cron/health`: report stale claims in the outbox section and make `healthy` false when any exist for more than one lease.
  4. Do not change the handler contract: each handler is already idempotent on `ctx.jobId`. Confirm that for `invoice.render`, `notification.send`, `listing.review`, `message.push` and `listing_media.analyze` by reading each handler; if one is not, make it so in this module and add a test.
- **Edge cases:** a handler that legitimately runs longer than the lease (an invoice PDF render over a slow R2 link): the lease must exceed the handler timeout; document the longest handler time next to the constant. Two drains running at once (`SKIP LOCKED` unchanged). A clock difference between API and database: use the database's `now()` only.
- **Dependencies:** none.
- **Verification:**
  - `jobs-drain.test.ts` with the fake store: a row claimed 11 minutes ago is claimed again; one claimed 2 minutes ago is not; the fifth reclaim parks it.
  - A `*.db.test.ts` (or an extension of the route test with the real database) that inserts a claimed row, backdates `claimed_at`, calls `POST /internal/jobs/drain`, and sees `done_at` set.
  - `pnpm --filter @Gezalink/api-server test -- jobs-drain cron-health route-surface`.
  - Manual: kill the API mid-drain on a scratch stack with an `invoice.render` job queued; the next drain after the lease finishes it.
- **Rollback:** revert; no schema change. Rows that were reclaimed twice stay valid.

## Module 3: Moderation console for reported chat messages

- **Wave:** 1
- **Depends on:** none
- **Resolves:** GAP-002.
- **Target files:**
  - modify `apps/portal/src/app/[locale]/admin/moderation/reports/page.tsx`, `apps/portal/lib/reports.ts`, `apps/portal/lib/sidebar-nav.ts` (only if a new route is added; `sidebar-nav.test.ts` pins role by role), `apps/portal/lib/route-rules.ts` (if a new route).
  - create `apps/portal/components/moderation/ConversationReportsQueue.tsx`, `ConversationReportDetail.tsx`, and `apps/portal/src/app/[locale]/admin/moderation/reports/conversations/[id]/page.tsx` (or a tab on the existing page; choose the tab, it needs no route rule).
  - consume (do not change): `packages/api/src/modules/engagement/actions.ts:75-87`, `modules/engagement/moderation.ts`.
  - tests: `apps/portal` component/lib tests; a new case in `packages/api/src/modules/engagement/__tests__/` only if a service gap is found.
- **Implementation spec:**
  1. Add a "Chat messages" tab beside the listing-report tabs, showing `listReportedConversationsAction()`: reporter-visible fields only as the service returns them (reason, count, newest report, status), oldest first, with an SLA pill from `modules/admin/rules.ts` if a chat SLA exists (otherwise none; do not invent one).
  2. Detail view: `readReportedConversationAction({ conversation_id })`, which is audited as `conversation_read_by_staff` by SQL. Render the snapshotted reported messages highlighted, the reason and note; no phone or email of either party (the service does not return them). Show an explicit "viewing this thread is recorded" notice before the first read (the read is the audit event, so require a click to load, not an auto-load on navigation).
  3. Resolve form: outcome `resolved` | `dismissed` and an optional note (max length as the service validates) through `resolveReportedConversationAction`. After success, `router.refresh()`.
  4. Roles: Admin and Moderator only (`report.resolve`); a suspended staff member keeps the read and is refused the write, as the matrix says. Finance sees neither the tab nor the detail route. Staff console copy is English only.
  5. Empty, error (`conversation_not_found`, `forbidden`) and loading states for each.
- **Edge cases:** a report whose message was deleted by its sender within the 5-minute window (the snapshot still shows); a thread with several reporters; a report resolved by someone else while open (the service answers; show the current state); the reported conversation belongs to the moderator (separation of duties: the SQL refuses; show its error).
- **Dependencies:** none.
- **Verification:**
  - `pnpm --filter @Gezalink/portal type-check && pnpm --filter @Gezalink/portal test` (add tests for the tab selection and the role gating in `route-rules`/`sidebar-nav` if touched).
  - `pnpm --filter @Gezalink/api test -- modules-permissions root-actions-permissions` (the three actions must still carry their permission annotation).
  - With a scratch database: file a report as user A on user B's message through the existing service, sign in as a moderator, see it in the tab, read it (an audit row `conversation_read_by_staff` exists), resolve it (the report status changes).
  - Run `/run`-style manual pass in the browser if a browser is available; otherwise state that the UI was not exercised.
- **Rollback:** revert the portal files; the actions and SQL are unchanged.

## Module 4: Remove the legacy listing-media path

- **Wave:** 2
- **Depends on:** none
- **Resolves:** BUG-003, BUG-004, and the `media.ts` portion of DEAD-001.
- **Target files:** delete `apps/portal/src/app/api/listings/[id]/media/route.ts` (and the now-empty directories `api/listings/[id]`); `packages/api/src/media.ts` (delete, or keep only an export that something still imports: find out first); `packages/api/src/index.ts:7` (`export * from './media'`); `packages/api/src/__tests__/root-actions-permissions.test.ts` (remove the `media.ts#...` allow-list lines, `:65`); `apps/portal/package.json` (`sharp`, only if no other portal importer: `git grep "from 'sharp'" apps/portal`); `packages/api/package.json` exports if any entry names `media`.
- **Implementation spec:**
  1. Before deleting, re-verify no caller: `git grep -nE "uploadProcessedMedia|setPrimaryMedia|deleteMedia|reorderMedia|requestVideoUpload|confirmVideoUpload|getListingVideo|getListingMedia|/api/listings/" -- apps packages marketplace-app/src`. Calls to `deleteMedia` / `setPrimaryMedia` that import from `./media` inside `modules/listings` are the module's own and stay.
  2. Delete the route, then `media.ts`; fix `index.ts`; remove the test allow-list lines; `pnpm install` is not needed unless `sharp` is removed from the portal, in which case run `pnpm install --lockfile-only` and commit the lockfile change.
  3. Do not change `modules/listings/media.ts`, `apps/api/src/routes/v1/media.ts` or the wizard.
  4. Confirm `apps/portal/next.config.ts` has no `sharp`-specific `serverExternalPackages` or `outputFileTracingIncludes` that now dangle.
- **Edge cases:** `normaliseLegacyMediaRef` and `deleteStorageObjects` are imported from `./storage`, not from `media.ts`; nothing else lives in `media.ts`. The video helpers in `media.ts` mirror `modules/listings/video` contracts; confirm the app's video upload uses the contracts (`marketplace-app/src/services/api/video-upload.ts` does).
- **Dependencies:** none; must precede Module 7.
- **Verification:** `pnpm type-check`, `pnpm lint`, `pnpm --filter @Gezalink/api test`, `pnpm --filter @Gezalink/portal build` (the build proves no dangling import); `git grep -n "uploadProcessedMedia"` returns nothing.
- **Rollback:** `git revert`; the route had no callers, so nothing depends on its presence.

## Module 5: Harden the remaining legacy admin actions

- **Wave:** 1
- **Depends on:** none
- **Resolves:** BUG-005, BUG-006, BUG-007.
- **Target files:** `packages/api/src/listing-reports.ts`, `packages/api/src/audit.ts`, `apps/portal/components/moderation/ReportsQueue.tsx` and `apps/portal/src/app/[locale]/admin/moderation/reports/page.tsx` (pagination), `packages/api/src/modules/admin/rules.ts` (an Addis Ababa day-bounds helper if none exists: check `modules/admin/rules.ts` and `packages/core-sdk` first), a new migration only if the SQL-door route is chosen, tests in `packages/api/src/__tests__/` (`root-actions-permissions.test.ts`, a new `audit-filters.test.ts`).
- **Implementation spec:**
  1. `updateListingReportStatus`: minimal fix is one `prisma.$transaction([...update, ...auditLog.create])` and `assertCan` through the matrix (`authorizeFor('report.resolve')` already; replace the `REVIEW_ROLES` list in `getListingReports` with `authorizeFor('report.resolve')` read-variant `assertCouldAct`, keeping the "suspended moderator keeps reads" rule). If you prefer a SQL door, add a migration `_resolve_listing_report(p_id, p_status, p_note)` that updates and audits in one function, `SECURITY DEFINER`, `_require_staff(admin, moderator)`, and grant it to `authenticated` only; then the TypeScript calls it inside `runAsSessionActor`. Pick the transaction fix unless a second reason for the door appears.
  2. `getListingReports`: cursor pagination (`take` 50 + `cursor`), the tab counts computed by a grouped count (`groupBy status`) rather than from the loaded page; update `countReports` in `apps/portal/lib/reports.ts` and its test.
  3. `getAuditLogs`: replace the profile-id `IN` list with a relation filter (`actor: { role }`) or an `EXISTS`; build day bounds with a shared Addis Ababa helper (start of `date_from` day, end of `date_to` day in `+03:00`), not `setHours`.
  4. Keep response shapes stable so `AuditLogTable` and `ReportsQueue` need no change beyond the pagination controls.
- **Edge cases:** `date_to` before `date_from`; a daylight-saving-free zone (Addis has none, but write the helper with an explicit offset constant and say so); a report with `reviewed` to `pending` revert (clears `reviewed_by_id`, already handled).
- **Dependencies:** none. Independent of Module 3 (different files; both touch `reports/page.tsx`: if run concurrently, Module 3 owns the file and Module 5 adds pagination after it merges).
- **Verification:** unit tests for the day-bounds helper (a 2026-12-31 end date in Addis is 21:00:00Z); a DB test that a failing audit insert rolls the report update back (simulate with a deliberately invalid `actor_id`); `pnpm --filter @Gezalink/api test -- root-actions-permissions audit`; `pnpm --filter @Gezalink/portal test -- reports`.
- **Rollback:** revert; if the SQL-door route was used, the migration is additive (a function) and can be left in place.

## Module 6: Make feature flags mean something

- **Wave:** 1
- **Depends on:** none
- **Resolves:** GAP-003, DEAD-004.
- **Target files:** `packages/core-sdk/src/feature-flags/index.ts`, `packages/api/src/modules/admin/flag-admin.ts`, `apps/portal/lib/flags.ts` and `flag-actions.ts`, `apps/portal/components/flag.tsx`, the billing and boost entry points (`packages/api/src/modules/billing/{orders,boosts,subscriptions,invoices}.ts` actions, `apps/portal/src/app/[locale]/(public)/(member)/dashboard/{orders,invoices,plan}`, `/pricing`), `apps/api/src/routes/v1/contracts.ts` handlers only if gating at the route is chosen, a migration only if a flag row must be deleted (`feature_flags` seed rows: check `20261130110000_feature_flags` and later), tests.
- **Implementation spec:**
  1. Decide with the owner first (one question): is `v2_billing` the kill switch for all paid features (orders, boosts, subscriptions, invoices) on every client? The audit recommends yes, and that `v2_boosts` and `v2_subscriptions` narrow it. If the answer is no, delete `v2_boosts` and `v2_billing` from `FLAG_KEYS`, from the migration seed (new migration deleting the rows), and from the app's `useFlag` calls.
  2. If yes: enforce in the service layer, not only the UI. `modules/billing` entry points (`openOrder`, `applyBoost`, `buyBoost`, `subscribe`, `renew`, `upgrade`) and the posting-fee path start with a flag check that returns `DomainError('feature_disabled')`; add `feature_disabled` to the error maps (`apps/api/src/errors.ts` status 403 or 404, `marketplace-app/src/lib/listing-errors.ts`, portal copy en and am), and to `error-contract.test.ts`. Reads that Finance needs (`/admin/payments`, `/admin/orders`, `/admin/invoices`) stay available to staff so a switched-off flag never hides money already taken. Portal member pages (`/pricing`, `/dashboard/orders|invoices|plan`) call `notFound()` when off.
  3. Delete `v1_partner_sunset_notice` from `FLAG_KEYS` (and its row, new migration `DELETE FROM feature_flags WHERE key = 'v1_partner_sunset_notice'`), plus the string in tests.
  4. The flag evaluator's default for an absent row is OFF (fail closed): confirm the new checks do not turn billing off in an environment whose rows were never seeded; the seed must set `v2_billing` explicitly to the intended launch value.
- **Edge cases:** a flag turned off while an order is `awaiting_payment` (the buyer can still upload a receipt: the receipt path is not a new purchase; document and test); the `billing_enforce` setting (S4.3) is separate and unchanged.
- **Dependencies:** none; coordinate with the S7.5 launch checklist.
- **Verification:** unit tests per entry point (off: `feature_disabled`; on: unchanged); `modules-permissions.test.ts` still passes (the check must not replace `assertCan`); `pnpm --filter @Gezalink/api test -- flags billing`; in a scratch database toggle the flag through `_set_feature_flag` and see a purchase refused then allowed.
- **Rollback:** revert the code; flip the flag rows back with `_set_feature_flag`.

## Module 7: Delete dead code

- **Wave:** 2
- **Depends on:** M4
- **Resolves:** DEAD-001 (excluding `media.ts`, done in Module 4), DEAD-002, DEAD-003, DEAD-005.
- **Target files:** the list in `AUDIT_REPORT.md` DEAD-001 to DEAD-003 and DEAD-005; `packages/api/src/index.ts`, `packages/api/package.json` (exports), `apps/portal/package.json`, `apps/api/package.json`, `packages/ui-web/package.json`, `apps/portal/messages/{en,am}.json`, `pnpm-lock.yaml`. For `marketplace-app`: only `src/services/contact.ts`, `contact.test.ts`, `src/services/api/showings-repo.ts`, `deals-repo.ts`, `src/components/advisor-card.tsx`.
- **Implementation spec:**
  1. For every name, re-run `git grep -w` immediately before deleting; the audit's "referenced exactly once" evidence can be stale after Module 4. Delete the definition, then the file if it becomes empty, then any `package.json` `exports` entry (`./public/submit-media`, `./public/images` only if the file goes).
  2. Do not delete the three reported-conversation actions (Module 3) or anything a `modules-permissions` scan expects.
  3. Dependencies: remove only the names the audit lists as unreferenced, then `pnpm install --lockfile-only` for the workspace. For `marketplace-app`, do not touch `package.json` or `package-lock.json` in this module (they hold unrelated uncommitted edits): write the list of removable names into `docs/dec_8/marketplace-app-deps.md` and leave it to the owner of that work.
  4. i18n: remove the `appointments` namespace from both locale files (same keys in both; the parity test must stay green).
  5. Remove `v1`/`inquiry` leftovers that this deletion makes unpinned from `infra/scripts/legacy-sweep-pending.txt` using `infra/scripts/verify-legacy-sweep.sh --update` (it rewrites the ratchet; review the diff: counts may only go down).
- **Edge cases:** `__resetRedisForTests` / `__resetR2ClientsForTests` may be used by tests through dynamic names; grep for the string without `-w`. `ADMIN_ROLES` may be consumed by a type import; `type-check` catches it.
- **Dependencies:** Module 4 first.
- **Verification:** `pnpm type-check`, `pnpm lint`, `pnpm test`, `pnpm --filter @Gezalink/portal build`, `infra/scripts/verify-legacy-sweep.sh` exits 0, `cd marketplace-app && npx tsc --noEmit && npx jest`.
- **Rollback:** revert the commit; no data is touched.

## Module 8: Repo hygiene and stale narrative

- **Wave:** 2
- **Depends on:** M4, M7
- **Resolves:** DEAD-006, DEAD-007, COMP-005.
- **Target files:** delete `data.md`, `overnight.out`, `scripts/sync-auth-users.ts`, `logs/overnight_*/` (and add `logs/` to `.gitignore`), `docs/nov_30/**/*.out` (move to `docs/archive/nov_30_runs/` if a document links them), `packages/database/prisma/2026-07-10-*.sql`, `packages/database/prisma/patches/`; rewrite `todo_v2.md` and `temporary-development-bypass.md` for the v2 roles or delete them; decide `scripts/overnight-v2.sh` and `marketplace-app/db/` with the owner (keep, but move under `docs/archive/` if no runbook cites them); trim comments in the files listed in DEAD-007 and COMP-005.
- **Implementation spec:**
  1. For each deletion: `git grep -n "<name>" -- . ':!docs/archive'` to find citations in `CLAUDE.md`, runbooks and scripts, and fix the citation in the same commit (`CLAUDE.md` mentions `marketplace-app/db/`, `migrations_archive`, `scripts/migrate-auth-users.ts`; keep those).
  2. `data.md`: the password in it is public (it sits in history). Before deleting, check that no environment (replica, staging, production) still has the `@Gezalink.test` accounts: `SELECT email FROM ba_user WHERE email LIKE '%@Gezalink.test'` on each; report, do not delete rows from this module.
  3. `infra/postgres/extracted/storage-objects.tsv`: leave in place if `verify-schema-drift.sh` or `EXTRACTION.txt` reads it; otherwise delete. Ask before deleting anything under `infra/postgres/extracted/`, it is the reference the baseline was generated from.
  4. Comments: replace each migration-history header with the current rule in two or three lines (what the file does and the one invariant a reader must not break). Keep every explanation of a non-obvious *why*. Do not change code.
- **Edge cases:** `scripts/migrate-auth-users.ts` is referenced by `package.json` (`migrate:auth-users`) and `seed.ts` comments; it stays. `.gitignore` already ignores `cookies.txt`; add `*.out` and `logs/` only after the tracked ones are removed.
- **Dependencies:** Module 7 first.
- **Verification:** `git status` shows deletions and comment edits only; `pnpm type-check`, `pnpm lint`; `pnpm test:scripts`; `infra/scripts/verify-legacy-sweep.sh`; `git grep -n "Gezalink@2025"` returns nothing outside `docs/archive` and git history.
- **Rollback:** `git revert`; all recoverable from history.

## Module 9: Page the app feed and bound the read endpoints

- **Wave:** 3
- **Depends on:** M1, M2, M3, M5, M6
- **Resolves:** PERF-001, BUG-008.
- **Target files:** `apps/api/src/routes/v1/direct-reads.ts:66-123`, `packages/api-client` (only if a generated type changes: run `pnpm generate:api`), `marketplace-app/src/services/api/listings-repo.ts`, `marketplace-app/src/services/listings.ts`, `listings-cache.ts` and the home / search screens that read them, `apps/api/src/__tests__/` route tests, `infra/load/search.js` (an app-feed scenario already exists: update its `limit`).
- **Implementation spec:**
  1. API: default `limit` 50, max 100 (a client that sends `limit=1000` gets 100; keep the parameter for old builds, do not break them: an installed build that omits `limit` previously got 1000 rows and will now get 50, so the API change must ship with, or after, the app change that pages; gate the new default with a header `x-app-version` or a `?v=2` query parameter the new app sends, and keep 1000 for requests without it until the compatibility window closes). Add keyset cursor `(ranked_at, quality_score, created_at, id)` or keep `offset` capped at 5,000.
  2. `ids` on `/listings/media`: reject more than 100 ids with 422 `invalid_input`.
  3. App: request pages as the user scrolls; push filters (city, type, price, bedrooms) to the server using the existing search contract instead of filtering 1,000 rows on the phone; keep the Premium strip and Featured logic unchanged (`premium-strip.ts` shared rule).
  4. Re-run `infra/load/` feed scenarios and record numbers in `docs/nov_30/stage_7_status.md` under S7.2 "Open".
- **Constraints specific to this module:** `marketplace-app/package.json`, `package-lock.json` and several `src` files have uncommitted changes from another task; before starting, ask the owner to commit or stash them, and never `git checkout` or reset them (they are not yours). Do not touch generated files by hand.
- **Edge cases:** an offline cache that stores the first 1,000 rows (`listings-cache.ts`); pull-to-refresh; a filter change mid-scroll (cancel the cursor); guests (anon role) get the same paging.
- **Dependencies:** none technically; do after Wave 1.
- **Verification:** `pnpm --filter @Gezalink/api-server test`; `cd marketplace-app && npx tsc --noEmit && npx jest`; k6 `infra/load/search.js` feed scenario at 50 req/s: p95 under 200 ms with 0 failures on the scratch fixture (`infra/load/seed-load.sql`); state plainly that no device run was done unless one was.
- **Rollback:** the API keeps the old default for requests without the version marker, so rolling the app back is safe.

## Module 10: Retire the compatibility stubs (gated)

- **Wave:** 4
- **Depends on:** M7, and the production usage evidence in the module
- **Resolves:** GAP-005.
- **Gate (do this first, do not skip):** run `infra/scripts/v1-endpoint-usage.sh` against production access logs covering at least the last 30 days and the oldest app version still receiving traffic; write the result (counts per stub RPC, app versions seen) into `docs/nov_30/stage_7_status.md` under S7.3. If any of the 21 stubs was called in the last 14 days by a supported version, stop and report; there is nothing to delete yet. This prompt cannot decide the window; the product owner can.
- **Target files (only after the gate passes):** a new Prisma migration dropping the 21 functions (list in the audit, GAP-005); `apps/api/src/rpc/http-map.ts` (the entries), `packages/api/src/rpc.ts`, `rpc-core.ts` (the matching names), `apps/api/src/errors.ts` (`GONE`), `infra/postgres/extracted/*` (re-extracted, not hand-edited), `infra/postgres/ci/baseline-reference-data.sql` if it names them, `infra/scripts/legacy-sweep-pending.txt` (ratchet down), generated files via `pnpm generate:api`, tests (`registry.test.ts`, `route-surface.test.ts`, `error-contract.test.ts`, `partner-removed.test.ts`).
- **Implementation spec:** follow `docs/nov_30/implementation_plan/stage-7-launch.md` S7.3. Drop the functions in one migration with `DROP FUNCTION IF EXISTS ... ` per full signature; remove the HTTP mapping first so a deploy ordering problem returns 404 (route gone) rather than a 500; regenerate; update the counts in `CLAUDE.md` ("22 compatibility RPCs") to what is true.
- **Edge cases:** `drop function` fails if a view or trigger still depends; the S2.1 dependency analysis (`infra/scripts/v2-sql-dependencies.sh`) lists them. A migration and the code must ship in one window.
- **Dependencies:** the gate; Module 7 (dead app callers gone).
- **Verification:** the fresh-database build (`roles.sql` + `migrate deploy`) passes; `pnpm generate:api` produces no diff after the first run; `infra/scripts/verify-schema-drift.sh`; `verify-legacy-sweep.sh` exits 0 with a smaller pending file.
- **Rollback:** the migration is not reversible by revert; restore from the pre-deploy dump (`docs/ops/backups.md`). This is why the gate exists.

## Module 11: Complexity refactors (deferred, post-launch)

- **Wave:** 5
- **Depends on:** M4, M5, M7
- **Resolves:** COMP-001, COMP-003, COMP-004, OPS-001.
- **Scope, in order, each its own commit and PR:**
  1. Move `geography.ts` (create, update, activate, delete city and sub-city) to `modules/admin/geography.ts` behind `withUser`, `assertCan('geography.manage')` and a SQL door per write that writes its audit row; keep the portal call sites by re-exporting from `modules/admin/actions.ts`.
  2. Move `notifications.ts` (the in-app list, mark-read, delete) to `modules/notifications`; move `account.ts` and `profile.ts` to `modules/identity`.
  3. Delete `listings.ts` (the v1 admin list) after confirming `/admin/listings` uses `modules/admin` or `modules/listings` reads.
  4. Route every remaining `console.*` in `packages/api/src` (non-test) through `logger.ts`.
  5. Split the files in COMP-003 as each is next edited; no standalone PR.
  6. For each JSON fixture in `packages/core-sdk/src/__fixtures__`, assert (a test that greps the repo) that a `core-sdk` test and an `api-client` or app test both read it.
- **Dependencies:** Modules 4, 5, 7 done.
- **Verification per step:** `pnpm test`, plus the module's own `*.db.test.ts` as the real roles (`module-harness.ts`), the permission scanners (`modules-permissions.test.ts`), and the portal build.
- **Rollback:** per commit.
