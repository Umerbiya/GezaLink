# Gezalink system audit, 2026-12-08

Scope: the pnpm workspace (`apps/portal`, `apps/api`, `apps/scheduler`, `packages/*`) and `marketplace-app/`, on branch `v2/overnight-20261130` at `8cd4d53`. No production source was changed. This is a static audit: every finding below was read in the code and its callers traced with `git grep`; nothing was run (no test suite, no database), and the one runtime claim that depends on a third-party library (finding BUG-001) was checked against the installed `better-auth@1.7.30` route list.

## 1. Executive summary

**Health: good, with a short list of real defects.** The v2 module code (`packages/api/src/modules/*`, the SQL doors, the contract pipeline) is consistent, heavily tested and free of the usual debt markers: there is not one `TODO`/`FIXME` in production code, no `@ts-ignore`, one empty `catch {}` (`marketplace-app/src/providers/favorites-provider.tsx:103`, a cache write), and every `$queryRawUnsafe` call uses bound parameters. The problems sit in three places: (a) the Redis auth limits added in S7.1 do not cover the endpoints they were meant to protect; (b) two operational paths have no recovery or no UI (the job outbox, reported chat messages); (c) the pre-v2 "root" files in `packages/api/src` and a trail of v1 artefacts are still in the tree and, in places, weaker than the v2 code that replaced them.

| Category | Critical | High | Medium | Low | Total |
|---|---|---|---|---|---|
| Missing gaps and unimplemented operations (GAP) | 0 | 2 | 3 | 0 | 5 |
| Incorrect implementations (BUG) | 0 | 2 | 4 | 2 | 8 |
| Dead code and unused artifacts (DEAD) | 0 | 0 | 2 | 5 | 7 |
| Unnecessary complexity (COMP) | 0 | 0 | 1 | 4 | 5 |
| Security, performance, operations (PERF / OPS) | 0 | 1 | 1 | 1 | 3 |
| **Total** | **0** | **5** | **11** | **12** | **28** |

No finding is rated Critical: nothing here lets an anonymous caller read or move money or another person's data. The High findings are cost and availability risks (SMS pumping, a job queue that can wedge, an unreviewable abuse channel, a 1,000-row feed).

### Top systemic risks

1. **The S7.1 auth limits protect the wrong surface.** The Redis limiter exists only in `apps/api`'s `/v1/auth/*` handler, and its table keys a path (`/forget-password`) that no longer exists in Better Auth 1.7.30 while omitting the SMS-sending `/phone-number/request-password-reset`. The portal exposes the same Better Auth instance at `/api/auth/*` with no Redis limit at all (BUG-001, BUG-002, GAP-004).
2. **Queues and moderation have a happy path only.** A crash between claim and completion strands an outbox row forever (GAP-001); a user can report a chat message, and nothing in the admin console can show it (GAP-002).
3. **Two generations of code coexist in `packages/api`.** The v2 modules use `withUser`, SQL doors and `assertCan`; nine root files still use bare `prisma` as `service_role` with hand-rolled role checks. The root files hold the bugs (BUG-003 to BUG-007) and most of the dead exports (COMP-001, DEAD-001).
4. **Documented open items are still open.** S7.3 (retire the compatibility stubs) is blocked, and S7.2's feed paging and free-text search are open (GAP-005, PERF-001, PERF-002). They are listed here so the remediation plan can sequence them; they are not new discoveries.

### What was checked and found clean

Recorded so nobody repeats the work.

- All 42 notification keys in `modules/notifications/templates.ts` have a sender; all 58 `PERMISSION_MATRIX` keys are referenced in production code (`listing.report` is enforced in SQL by `report_listing`, `20261214100000_v2_security_review`).
- `apps/scheduler/src/schedule.ts` and `apps/api`'s `CRON_JOBS` list the same 13 jobs and distinct lock ids; every job has a `maxGapMinutes`.
- Portal `messages/en.json` and `am.json` have identical key sets (1,968 each).
- Every outbox `kind` enqueued by SQL or TypeScript has a registered handler (`apps/api/src/jobs/handlers.ts`).
- No hard-coded production secrets; the `devpassword` strings are dev/CI compose files and `.env.example`.
- The proxy's `goneCache` (`apps/portal/src/middleware.ts:199-217`) is size-bounded.

## 2. Findings

Severity: Critical, High, Medium, Low. Effort: S (under a day), M (one to three days), L (more than three days).

### 2.1 Missing gaps and unimplemented operations

#### GAP-001: A claimed outbox row is never reclaimed after a crash
- **Severity / effort:** High / S
- **Location:** `apps/api/src/routes/internal/index.ts:186-203` (claim), `:207-218` (mark done/deferred/release); `apps/api/src/jobs/drain.ts:42-76`; health query at `internal/index.ts:384-385`.
- **Evidence:** `claim()` selects only rows with `claimed_at IS NULL` (line 190) and stamps `claimed_at = now()` in a transaction that commits before any handler runs. The row returns to the queue only through `release()` (line 217) or `markDeferred()`, both of which run in the same request after the handler. If the API process is killed, restarted or loses its database connection between the claim and `markDone`/`release` (a deploy during a drain, an OOM during an invoice PDF render), `claimed_at` stays set and no later drain ever selects the row. Nothing resets `claimed_at` (`git grep claimed_at` finds only these writes). `GET /internal/cron/health` does count such a row as "waiting" (line 385 has no `claimed_at` filter) and will alert after `OUTBOX_MAX_WAIT_MINUTES`, but recovery is a manual `UPDATE`.
- **Impact:** A lost `notification.send` (a moderator's decision, a payment notice), `invoice.render` (the buyer's PDF stays `invoice_pdf_pending`), `listing.review` (a paid listing sits in `pending_review` with no automated check run) or `listing_media.analyze` (a duplicate-photo check that stays `warn`). Probability rises with every deploy, since `/internal/jobs/drain` runs every minute.
- **Fix:** Make a claim a lease: the claim query also takes rows with `claimed_at < now() - interval '10 minutes'` (and counts that as an attempt, so `MAX_ATTEMPTS` still parks a poison job). Add a `stale_claims` count to `/internal/jobs/stats`. Keep `FOR UPDATE SKIP LOCKED`. Handlers are already idempotent by `jobId` (`handlers.ts` header), so a duplicate run after a slow handler is safe.

#### GAP-002: Reported chat messages have no moderation console
- **Severity / effort:** High / M
- **Location:** `packages/api/src/modules/engagement/actions.ts:75-87` (`listReportedConversationsAction`, `readReportedConversationAction`, `resolveReportedConversationAction`; each has zero callers), `modules/engagement/moderation.ts:56,73,119`; SQL `_moderation_reported_conversations`, `_moderation_read_conversation`, `_resolve_conversation_reports` in `migrations/20261206100000_v2_messaging/migration.sql:933,963`; page `apps/portal/src/app/[locale]/admin/moderation/reports/page.tsx:1,14`; nav `apps/portal/lib/sidebar-nav.ts:77`.
- **Evidence:** Users can report a message on the web (`apps/portal/components/inbox/thread-view.tsx:324`) and in the app (`marketplace-app/src/app/inbox/[id].tsx:236`), which inserts a `message_reports` row. The only admin report screen calls `getListingReports()` and renders `ReportsQueue`, which is built on `listing_reports` (`apps/portal/lib/reports.ts`). `git grep -i "reportedConversation"` finds the three actions, the service and the index re-export, and nothing in `apps/portal`, `apps/api` contracts or `marketplace-app`. `CLAUDE.md` (S5.1) states "A moderator reads only a thread with an open report ... audited as `conversation_read_by_staff`": the read is built and tested, but no screen reaches it.
- **Impact:** Harassment, scam and "phone number in chat" reports pile up unseen. The block door is the only remedy a victim has. Reports also never reach the "reports" count the dashboard shows. `report.resolve` has no chat-side use in the UI.
- **Fix:** Add a "Messages" tab to `/admin/moderation/reports` (or `/admin/moderation/conversations`) over the three existing actions: list, read (snapshot body, audited), resolve with outcome and note. No migration, no new matrix key (`report.resolve`, note 11 of `permission-matrix.md`).

#### GAP-003: Feature flags that gate nothing, or gate only one client
- **Severity / effort:** Medium / S
- **Location:** `packages/core-sdk/src/feature-flags/index.ts:16-17,23`; readers listed below.
- **Evidence:** Across `apps`, `packages` and `marketplace-app/src` (excluding tests and migrations): `v2_boosts` has no reader; `v1_partner_sunset_notice` has no reader (the partner app is deleted); `v2_billing` is read only by `marketplace-app/src/app/(tabs)/account.tsx:106` and `invoices.tsx:28`, not by the portal's `/pricing`, `/dashboard/orders`, `/dashboard/invoices`, `/admin/payments`, nor by any `apps/api` billing endpoint. The flags admin page (`/admin/flags`, S6.1) lets Admin toggle all three, with no effect.
- **Impact:** An operator who switches `v2_boosts` or `v2_billing` off during the monetization launch believes billing is dark and it is not. This is the worst possible behaviour for the kill switch S7.5 will rely on.
- **Fix:** Decide per flag: either enforce it in the service layer (preferred: `billing.*` and boost services return `feature_disabled`, the portal pages `notFound()`), or delete the key from `FLAG_KEYS`, the seed and the admin page. See Module 6.

#### GAP-004: The auth rate limits fail open, and `REDIS_URL` is optional where it matters
- **Severity / effort:** Medium / S
- **Location:** `apps/api/src/env.ts:85-91`; `apps/api/src/auth-limits.ts:11,87-98`; `packages/api/src/redis.ts:119-137,153-168`.
- **Evidence:** `loadEnv` warns, and does not fail, when `REDIS_URL` is unset in production; `slidingWindowAllow` returns `true` on a missing client, a failed `eval`, and (because `enableOfflineQueue: false`, line 90) any call made before the first connection is ready. The portal refuses to boot without Redis (`apps/portal/src/boot-env.ts`); `apps/api`, which now owns the SMS-pumping defence, does not. The S7.1 comment (auth-limits.ts:11) calls the in-memory Better Auth limiter "the backstop", but that limiter has no per-phone key, is per process, and (for the phone plugin) allows 10 requests a minute per IP and path.
- **Impact:** A Redis restart, a mis-set `REDIS_URL`, or a deploy where Redis is not yet up silently removes the only per-phone SMS cap. The sender pays per text.
- **Fix:** Make `REDIS_URL` fatal in production for `apps/api` (as the portal does); for the OTP-send paths only, fail closed on a Redis error (the cost of a refused sign-in is lower than the cost of unmetered SMS); alert via the existing health route when the limiter has failed open.

#### GAP-005: The compatibility stubs and their callers are still in the tree (S7.3 blocked)
- **Severity / effort:** Medium / M, gated on usage evidence
- **Location:** 21 `RAISE EXCEPTION 'gone_upgrade_required'` functions in `infra/postgres/extracted/functions.sql` (`become_owner`, `cancel_my_requirement`, `cancel_showing`, `confirm_offer_draft`, `confirm_showing`, `create_find_me_request`, `create_inquiry`, `get_boost_options`, `get_my_appointments`, `get_my_boost_requests`, `get_my_offers`, `get_my_requirements`, `get_offer_contact`, `get_offer_thread`, `owner_clear_deal`, `owner_list_offers`, `report_fall_through`, `request_boost`, `respond_offer`, `submit_offer`, `withdraw_offer`; `CLAUDE.md` says 22, one is probably declared on two lines); `apps/api/src/rpc/http-map.ts` (26 pending legacy-sweep hits); `apps/api/src/errors.ts:240,332`; `packages/api/src/rpc.ts`, `rpc-core.ts`; `infra/scripts/legacy-sweep-pending.txt` (about 190 pinned hits).
- **Evidence:** `docs/nov_30/STATUS.md` records S7.3 as blocked ("compatibility window not proven closed"). Callers still exist in the app, none reachable: see DEAD-002.
- **Impact:** A fixed cost on every schema change, 21 SQL functions the security review has to keep reasoning about, and 190 allow-listed legacy-vocabulary hits that mask a real new one.
- **Fix:** Module 10: run `infra/scripts/v1-endpoint-usage.sh` against production logs over the app-version window, record the evidence, then delete.

### 2.2 Incorrect implementations

#### BUG-001: The rate-limit tables name a dead path and miss the SMS and reset endpoints
- **Severity / effort:** High / S
- **Location:** `apps/api/src/auth-limits.ts:59-63`; `packages/auth/src/index.ts:470-475`.
- **Evidence:** Both tables key `/forget-password`. In `better-auth@1.7.30` the core route is `/request-password-reset` (`dist/api/routes/*.mjs` lists `/request-password-reset`, `/reset-password`, `/send-verification-email`, `/change-email`, and no `/forget-password`; the portal's own `forgot-password/page.tsx:73-76` and `packages/auth/src/client.ts:37-39` already know this). So the "3 per 15 minutes per email" rule and the 3 per minute in-memory rule never match a request. Also absent from `AUTH_LIMITS`: `/phone-number/request-password-reset` (calls `sendPasswordResetOTP`, which sends an SMS, `packages/auth/src/index.ts:279`), `/email-otp/request-password-reset`, `/forget-password/email-otp`, `/email-otp/request-email-change`, `/sign-in/phone-number`, `/sign-in/email-otp`, `/email-otp/verify-email`, `/email-otp/check-verification-otp`, `/phone-number/reset-password`, `/email-otp/reset-password`. `authRequestAllowed` also matches the path exactly (`AUTH_LIMITS[path]`), so `skipTrailingSlashes: false` (Better Auth's default, `dist/api/index.mjs:167`) is the only thing keeping a trailing-slash variant from bypassing it; this is an accident, not a control.
- **Impact:** The S7.1 finding F2 ("SMS pumping") is closed for `/phone-number/send-otp` and reopened through `/phone-number/request-password-reset`: one IP, texts to chosen numbers, bounded only by the phone plugin's built-in rule (10 requests a minute per IP and path, in memory, per process: `better-auth/dist/plugins/phone-number/index.mjs:61-67`), with no per-number cap and no shared state across API replicas. Password-reset email flooding and OTP guessing on the uncovered verify endpoints (3 attempts per code, but unbounded codes) are the other two.
- **Fix:** Replace the exact-path table with a deny-by-default rule: every `POST` under the auth base path gets at least the per-IP window, and every path that sends a message or checks a code gets its per-identifier window. Correct the key to `/request-password-reset`. Add a test that enumerates the instance's real endpoint paths (`auth.api` keys / `auth.options.plugins` endpoints) and fails when a path that sends or verifies a code has no rule.

#### BUG-002: The portal exposes Better Auth without the Redis limits
- **Severity / effort:** High / S
- **Location:** `apps/portal/src/app/api/auth/[...all]/route.ts:24-25`.
- **Evidence:** The handler is `auth.handler(request)` and nothing else. `authRequestAllowed` is called only from `apps/api/src/server.ts:132`. The portal and the API build the same `auth` instance (`@Gezalink/api/auth-server`), so every sign-up, OTP, reset and sign-in endpoint the API protects is also served, unprotected, at `https://<portal>/api/auth/*`. The portal's Server Actions (`public/auth.ts`) are limited by `public/rate-limit.ts`, but a client may skip them and call the HTTP route directly.
- **Impact:** The limit a determined abuser meets depends on which host they choose. S7.1's work is bypassed by changing the URL.
- **Fix:** Move the table and `authRequestAllowed` into `packages/api` (one definition, also removing the duplicated windows in `public/rate-limit.ts`, COMP-002) and call it from both entry points, using `clientIpFrom` for the key.

#### BUG-003: An orphaned upload route bypasses the listing module's checks
- **Severity / effort:** Medium / S
- **Location:** `apps/portal/src/app/api/listings/[id]/media/route.ts:19-82`; `packages/api/src/media.ts:39-98` (`uploadProcessedMedia`).
- **Evidence:** No code in `apps/portal`, `marketplace-app` or the wizard calls `/api/listings/<id>/media` (`git grep` for the path and for `uploadProcessedMedia` finds only the route itself). The wizard uses the module path (`modules/listings/media.ts` `addMedia`, via presigned PUT). The legacy path differs in four ways: no `MAX_PHOTOS` cap (`rules.ts:122`, 20), no status check (`loadEditable`, `media.ts:44-50`, refuses a listing that is not editable), the row is written with bare `prisma` as `service_role` (so no row security), and `req.formData()` buffers the whole body before the 5 MB check on line 28. A lister can add photos to a live listing without the material-edit revision the module enforces.
- **Impact:** A way around moderation re-review and the 20-photo cap, plus an unauthenticated-looking route that reads arbitrary request bodies into memory (authorization happens only inside the server action, after `sharp` has already decoded the file).
- **Fix:** Delete the route and `uploadProcessedMedia`; `sharp` and its `package.json` entry then go with it (the API's `analyze-media` job has its own).

#### BUG-004: `setPrimaryMedia` (legacy) updates a media row without checking its listing
- **Severity / effort:** Medium (latent) / S
- **Location:** `packages/api/src/media.ts:136-165`, the update at `:157`.
- **Evidence:** `authorizeListing('listing.update', listingId)` authorizes `listingId`, then `tx.listingMedia.update({ where: { id: mediaId } })` writes the row `mediaId` whatever its `listing_id`. `deleteMedia` (line 187) does check `media.listing_id !== listingId`; `reorderMedia` checks membership; `setPrimaryMedia` does not. The v2 `modules/listings/media.ts:109-117` does. The function has no caller, but `packages/api/src/index.ts:6-7` re-exports `media.ts` from a barrel that dozens of client components import, so whether it is reachable as a Server Action depends on the bundler's unused-action elimination, which should be verified rather than assumed.
- **Impact:** If reachable: an owner of any listing could mark (and implicitly un-star) another listing's photo by id. The same `'use server'` exposure applies to `reorderMedia`, `getListingMedia`, `requestVideoUpload`, `confirmVideoUpload`, `getListingVideo`, all superseded by contracts.
- **Fix:** Delete the file's superseded exports (Module 4); nothing to patch.

#### BUG-005: Report triage updates the report and writes its audit row in two separate statements
- **Severity / effort:** Medium / S
- **Location:** `packages/api/src/listing-reports.ts:107-131`.
- **Evidence:** `prisma.listingReport.update` (line 107) and `prisma.auditLog.create` (line 118) are two independent statements on a `service_role` connection with no `$transaction`. If the second fails (constraint, pool timeout), the status is already changed and no audit row exists, and the function returns `INTERNAL` so the moderator retries a change that has taken effect. The v2 rule is that a staff decision and its audit row commit together (SQL doors write both, e.g. `_set_profile_status`, `_set_feature_flag`).
- **Impact:** An unaudited staff decision. Audit completeness is a stated property of the console (`audit.read`).
- **Fix:** Wrap both writes in `prisma.$transaction`, or move the action into `modules/listings/moderation.ts` behind a `_resolve_listing_report` door (preferred; also gives it `assertCan('report.resolve')` instead of the role list below).

#### BUG-006: The audit log's actor-role filter loads every profile, and its date range uses server time
- **Severity / effort:** Medium / S
- **Location:** `packages/api/src/audit.ts:67-72` and `:53`.
- **Evidence:** Filtering by `actor_role` runs `prisma.profile.findMany({ where: { role } , select: { id } })` and passes the resulting id array as an `IN` list. For `role = user` that is every user in the database. The "inclusive end of day" is `to.setHours(23,59,59,999)` in the server's local zone; the platform's day is Addis Ababa (`+03:00`) everywhere else (`invoices` numbering, `stats-rollup`). A container in UTC ends the day at 02:59 Addis time the next morning.
- **Impact:** At launch scale (tens of thousands of users) the filter is a multi-megabyte query and an `IN` list near Postgres' parameter limit; the date range can drop or include the wrong hours of audit entries.
- **Fix:** Filter with a join (`actor: { role }`) or a SQL function; compute day bounds with an explicit `Africa/Addis_Ababa` helper shared with `modules/admin/rules.ts`.

#### BUG-007: The report list is unbounded and authorizes by role string, outside the matrix
- **Severity / effort:** Low / S
- **Location:** `packages/api/src/listing-reports.ts:11,33-85`.
- **Evidence:** `getListingReports` calls `findMany` with no `take`, and its guard is `REVIEW_ROLES = ['admin','moderator']` (line 11) compared to `actor.role`, not `assertCan('report.resolve')`. `CLAUDE.md` makes `PERMISSION_MATRIX` the one authorization source; this and `getAuditLogs` (`isStaffRole`) bypass it, and `root-actions-permissions.test.ts` allow-lists them.
- **Fix:** Cursor-paginate; ask the matrix. Folded into Module 5.

#### BUG-008: `GET /v1/listings/media?ids=` has no cap on the number of ids
- **Severity / effort:** Low / S
- **Location:** `apps/api/src/routes/v1/direct-reads.ts:114-123`.
- **Evidence:** The ids are split on `,` and validated as uuids, but not counted; the query is `listing_id = ANY($1::uuid[])` over `mobile_listing_media`. It is guest-callable. The URL length limit is the only bound (about 8 KB, around 200 ids), which is acceptable but accidental.
- **Fix:** `z.string().max(...)` and `ids.length <= 100`; return 422 above.

### 2.3 Dead code and unused artifacts

#### DEAD-001: Unreferenced exports in the root files of `packages/api`
- **Severity / effort:** Medium (because several are weaker duplicates of v2 code, see BUG-003/004) / S
- **Verified method:** each name occurs exactly once in the repository (its definition), including tests and generated files.
- **Location:**
  - `packages/api/src/media.ts:100` `reorderMedia`, and (with BUG-003/004) `uploadProcessedMedia:39`, `setPrimaryMedia:136`, `deleteMedia:171`, `requestVideoUpload:225`, `confirmVideoUpload:291`, `getListingVideo:332`, `getListingMedia:12` (the last referenced only by an allow-list line in `root-actions-permissions.test.ts:65`). Together `media.ts` is 344 lines, none of which a screen calls.
  - `packages/api/src/role-assignment.ts:68` `removeUserAccess` (duplicates `modules/identity/actions.ts`, which holds the live reauth check).
  - `packages/api/src/validate-input.ts` (whole file, `validateInput`).
  - `packages/api/src/public/submit-media.ts:44` `uploadPublicSubmissionFile` (whole file; the v1 "/submit" guest flow).
  - `packages/api/src/public/images.ts:3` `getPublicImageUrl`; `public/map.ts:24` `getListingsInBounds` (the map uses `getMapViewListings`); `public/rate-limit.ts:77` `getInquirySubmitLimit` ("inquiry" is a banned legacy word).
  - `packages/api/src/modules/billing/actions.ts:109` `listFinanceQueueAction`; `modules/engagement/actions.ts:108` `getOfferAction`.
  - `packages/api/src/core/authorize.ts:84` `authorizeCould`; `types.ts:16` `ADMIN_ROLES`; `logger.ts:24` `hashUserId`; `modules/identity/rules.ts:46` `REMINDER_DAYS`; `modules/notifications/templates.ts:1107-1108` `BOOST_DEEP_LINK` (points at `/owner/<id>`, a route that now only redirects) and `SUBSCRIPTION_DEEP_LINK`; `storage/r2.ts:301` `listR2ObjectsWithSize`, `:184` `__resetR2ClientsForTests`; `redis.ts:180` `__resetRedisForTests`.
- **Not dead, do not remove:** the three reported-conversation actions (`engagement/actions.ts:75-87`); they are GAP-002's missing wiring.
- **Fix:** delete, then run `pnpm type-check` and the permission-scan tests.

#### DEAD-002: Orphaned files in `marketplace-app`
- **Severity / effort:** Low / S
- **Location:** `src/services/contact.ts` (+ `contact.test.ts`; calls the stubbed `create_inquiry`, only the test imports it); `src/services/api/showings-repo.ts` (calls stubbed `confirm_showing` / `cancel_showing`; no importer); `src/services/api/deals-repo.ts` (calls `get_public_offer_counts`; no importer); `src/components/advisor-card.tsx` (v1 advisor; no importer).
- **Note:** `marketplace-app/package.json`, `package-lock.json` and several `src` files carry someone else's uncommitted changes (see git status). A module touching this directory must not stage those.

#### DEAD-003: Orphaned files in the portal and `ui-web`
- **Severity / effort:** Low / S
- **Location:** `apps/portal/components/documents/DocumentsTable.tsx` (v1 lease documents); `apps/portal/components/ui/{aspect-ratio,scroll-area,searchable-select}.tsx`; `packages/ui-web/src/web/useSearchFilters.ts` and its `exports` entry in `packages/ui-web/package.json:12`; the `appointments` namespace in `apps/portal/messages/{en,am}.json` (16 keys each, no `useTranslations('appointments')` anywhere; `/appointments` now redirects to `/viewings`).

#### DEAD-004: A feature flag for a deleted app
- **Severity / effort:** Low / S
- **Location:** `packages/core-sdk/src/feature-flags/index.ts:23` `v1_partner_sunset_notice`; the `partner-app` was deleted in S1.2 and nothing reads the flag. (The unread `v2_boosts` and half-read `v2_billing` are GAP-003.)

#### DEAD-005: Unreferenced dependencies
- **Severity / effort:** Low / S
- **Method:** the package name occurs nowhere in the package's files except its `package.json` (config files included).
- **Location:** `apps/portal/package.json`: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` (storage lives in `packages/api`), `@radix-ui/react-slot`, `@tiptap/react`, `@tiptap/starter-kit`, `qrcode.react`; `apps/api/package.json`: `ioredis` (declared by `packages/api`, which is the only importer); `packages/ui-web/package.json`: `class-variance-authority` (and `autoprefixer`, `postcss`, `tailwindcss` if no CSS entry lives there; verify); `marketplace-app/package.json`: `@expo/ui`, `base64-arraybuffer`, `expo-glass-effect`, `expo-symbols`. `expo-system-ui`, `expo-updates`, `react-dom`, `react-native-screens` and `react-native-worklets` are probably required by Expo Router, Reanimated or `app.json` plugins and must be checked against `expo-doctor` before removal. After BUG-003, `sharp` stays (the API job uses it) but its portal entry goes.

#### DEAD-006: v1 artefacts and a credential list in the repository root and scripts
- **Severity / effort:** Medium (the first item) / S
- **Location:**
  - `data.md`: a table of test accounts for the retired roles (`super_admin`, `city_admin`, ...) with their shared password `Gezalink@2025`. `scripts/sync-auth-users.ts:34-37` says that password "sits in git history, so it is public". The file is still tracked; delete it, and confirm no environment still holds those accounts.
  - `scripts/sync-auth-users.ts`: reads `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` (Supabase is gone) and creates v1 roles (`super_admin`, `local_broker`, `tenant`) that `parseRole` now refuses. It cannot work.
  - `overnight.out`, `logs/overnight_*/blocked.txt`, `scripts/overnight-v2.sh`, `docs/nov_30/**/*.out`: run output committed to the tree.
  - `todo_v2.md`, `temporary-development-bypass.md`: written for the v1 roles; the latter keeps "Partner Mobile App" and "Public Web App" headings.
  - `packages/database/prisma/2026-07-10-commission-rules.sql`, `2026-07-10-listing-high-value.sql`, `prisma/patches/`: hand-applied v1 SQL (commission rules). `marketplace-app/db/` (84 files; its own README says "do not add to it").
  - `infra/postgres/extracted/storage-objects.tsv`: a listing of production object keys (35 lines, including avatar paths that embed profile ids).
- **Fix:** delete or move to `docs/archive/`; keep what the runbooks cite.

#### DEAD-007: Stale narrative comments about systems that no longer exist
- **Severity / effort:** Low / S
- **Location:** `apps/portal/src/middleware.ts:38,112,122` (describes a Supabase REST lookup the code no longer makes), `packages/api/src/auth.ts:18-56`, `packages/api/src/cron/media-reconcile.ts:47,57,172,212`, `packages/api/src/redis.ts:40-47` (Cloudflare Workers history), `apps/api/src/routes/internal/index.ts:2-32,150-170` (Phase 3 and Phase 9 migration history), `apps/portal/src/app/api/listings/[id]/media/route.ts:13-17`. They describe past states, not behaviour, and `CLAUDE.md` already warns that old docs "disagree with the code".

### 2.4 Unnecessary complexity and over-engineering

#### COMP-001: Two data-access styles in `packages/api`
- **Severity / effort:** Medium / L
- **Location:** root files `account.ts` (189 lines), `audit.ts` (109), `geography.ts` (401, 19 `prisma.` calls), `listings.ts` (206), `listing-reports.ts` (137), `media.ts` (344, 21 calls), `notifications.ts` (187), `profile.ts` (45), `session-security.ts` (177) against `modules/*`.
- **Evidence:** the module style (`withUser`, `assertCan`, SQL doors, `*.db.test.ts` as the real roles) is the documented standard (`CLAUDE.md`, S0.3). The root files call bare `prisma` as `service_role` (BYPASSRLS) and authorize in TypeScript, which is exactly the silent failure mode the `apps/api` section of `CLAUDE.md` warns about; they also carry 86 of the package's `console.*` calls (OPS-001) and a catch-all `err('INTERNAL', ...)`. Every real defect in sections 2.2 other than the auth limits lives here.
- **Fix:** Retire in stages: delete the dead parts now (Modules 4, 7), move report triage and the audit read into `modules/listings` / `modules/admin` (Module 5), and migrate geography, account and notifications as their screens are next touched (Module 11).

#### COMP-002: Rate-limit windows defined twice
- **Severity / effort:** Low / S
- **Location:** `packages/api/src/public/rate-limit.ts:66-72` and `apps/api/src/auth-limits.ts:29-69`. The same keys (`otp-request`, `otp-verify`, `account-create`, `password-signin`, `password-reset`) share Redis windows with different numbers (portal `otp-request` is 3 per 10 minutes and so is the API's; `account-create` is 2 per hour in one and 3 per hour in the other, on the same key).
- **Fix:** One table (Module 1).

#### COMP-003: Oversized single-file components and services
- **Severity / effort:** Low / M
- **Location:** `marketplace-app/src/app/listing/[id].tsx` (780 lines), `packages/api/src/public/search.ts` (681), `modules/engagement/conversations.ts` (640), `apps/portal/components/moderation/ModerationDetailView.tsx` (614), `components/marketplace/listing-gallery.tsx` (613), `components/marketplace/auth-modal-host.tsx` (563), `auth/reset-password/page.tsx` (493), `packages/auth/src/admin.ts` (490) and `index.ts` (485). `templates.ts` (1,156) and the i18n catalogs are data and not counted.
- **Fix:** Split by concern when next edited; no standalone work item.

#### COMP-004: Pure rules copied into up to four places
- **Severity / effort:** Low / accepted
- **Location:** `packages/core-sdk` -> `packages/api-client/src/shared/*` (13 files) -> `apps/portal/lib/{dashboard,rejection,agency}.ts`, held equal by 11 JSON fixtures in `packages/core-sdk/src/__fixtures__`.
- **Evidence:** deliberate (the Expo app cannot import `core-sdk`) and guarded by tests that both suites run. Recorded so it is not mistaken for an oversight; the remaining risk is a fixture that exists but is not run by one side.
- **Fix:** none now; in Module 11 confirm each fixture is consumed by both a `core-sdk` and an `api-client`/app test.

#### COMP-005: History in comments
- **Severity / effort:** Low / S
- Several files carry 20 to 40 line headers recounting migration phases (`apps/api/src/routes/internal/index.ts:2-32,150-170`, `apps/scheduler/src/schedule.ts:1-14`, `packages/api/src/index.ts:7-30`). Each is accurate but makes the live rule harder to find. Covered with DEAD-007.

### 2.5 Security, performance and operations (secondary)

#### PERF-001: The app feed asks for up to 1,000 rows per request
- **Severity / effort:** High / M (known: `docs/nov_30/stage_7_status.md` S7.2 finding 4)
- **Location:** `apps/api/src/routes/v1/direct-reads.ts:71` (`limit ... default(1000)`); `marketplace-app/src/services/api/listings-repo.ts` (calls with no limit, filters on the phone).
- **Evidence (from S7.2's measurement):** one API process saturates near 15 feeds a second; 20/s gave p95 3.25 s and 28% failures; a 50-row page does 50/s at p95 57 ms. The default is guest-callable.
- **Fix:** default to 50 with a cursor; the app pages and pushes its filters to the server. App and API change together (Module 9).

#### PERF-002: Free-text search is four ORed `ILIKE`s across joins
- **Severity / effort:** Medium / L (known: S7.2 "Open")
- **Location:** `packages/api/src/public/search.ts`. p50 313 to 546 ms, p95 up to 725 ms against a 400 ms target. Needs `pg_trgm` or a `tsvector` column (a migration plus an `infra/postgres` extension). Outside this plan's scope; recorded for sequencing.

#### OPS-001: Unstructured error logging in the root files
- **Severity / effort:** Low / S
- **Location:** 86 `console.error|warn|log` calls in non-test `packages/api/src` (`media.ts` 8, `geography.ts` 8, `notifications.ts` 5, ...); `packages/api/src/logger.ts` and `apps/api`'s Pino request logger exist and carry request ids.
- **Evidence:** every root action ends `catch (e) { console.error('[Error]', e); return err('INTERNAL', ...) }`: no actor, no request id, and the failing action is not named in six of eight sites in `media.ts`. The module path (`runAsSessionActor(name, ...)`) logs the action name.
- **Fix:** disappears as the root files go (COMP-001); until then route them through `logger.ts`.

## 3. Summary matrix

| ID | Category | Severity | Module / domain | Target fix |
|---|---|---|---|---|
| BUG-001 | Incorrect | High | Auth / `apps/api`, `packages/auth` | Module 1 |
| BUG-002 | Incorrect | High | Auth / portal | Module 1 |
| GAP-004 | Gap | Medium | Auth / `apps/api` env, redis | Module 1 |
| COMP-002 | Complexity | Low | Auth / rate limits | Module 1 |
| GAP-001 | Gap | High | Jobs / outbox drain | Module 2 |
| GAP-002 | Gap | High | Engagement / moderation | Module 3 |
| BUG-003 | Incorrect | Medium | Listings / media | Module 4 |
| BUG-004 | Incorrect | Medium | Listings / media | Module 4 |
| BUG-005 | Incorrect | Medium | Moderation / reports | Module 5 |
| BUG-006 | Incorrect | Medium | Admin / audit | Module 5 |
| BUG-007 | Incorrect | Low | Moderation / reports | Module 5 |
| GAP-003 | Gap | Medium | Flags / billing | Module 6 |
| DEAD-004 | Dead | Low | Flags | Module 6 |
| DEAD-001 | Dead | Medium | `packages/api` root | Module 7 |
| DEAD-002 | Dead | Low | `marketplace-app` | Module 7 |
| DEAD-003 | Dead | Low | Portal, `ui-web`, i18n | Module 7 |
| DEAD-005 | Dead | Low | Dependencies | Module 7 |
| DEAD-006 | Dead | Medium | Repo root, scripts | Module 8 |
| DEAD-007 | Dead | Low | Comments | Module 8 |
| COMP-005 | Complexity | Low | Comments | Module 8 |
| PERF-001 | Performance | High | Feed / app + API | Module 9 |
| BUG-008 | Incorrect | Low | `apps/api` reads | Module 9 |
| GAP-005 | Gap | Medium | Compat stubs (S7.3) | Module 10 (gated) |
| COMP-001 | Complexity | Medium | `packages/api` root | Module 11 |
| COMP-003 | Complexity | Low | Large files | Module 11 |
| COMP-004 | Complexity | Low | Shared rules | Module 11 |
| OPS-001 | Operations | Low | Logging | Module 11 |
| PERF-002 | Performance | Medium | Search | Out of plan (S7.2 open) |
