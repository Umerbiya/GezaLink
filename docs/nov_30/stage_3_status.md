# Stage 3 status: listings core

Updated as each phase lands. Plan: `implementation_plan/stage-3-listings-core.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

> **Production (dec-13 R5.6, 2026-12-17):** Stages 3 to 7 are on production. All 31 migrations through `20261223100000_v2_cfg_member_execute` were applied in the release window and the new images are running (`docs/dec_13/release_runbook.md` Part F). The "not on production" wording in the phase sections below is the state when each phase landed and is kept as history. All nine `v2_*` feature flags are still OFF on production.

## S3.1 `listings` module: lifecycle service

**Built on the S2.5 baseline, not on production.** S2.6 (the production cut-over) is still `Phase-Blocked`, waiting for the operator's go-ahead, so the Stage 2 exit gate has not passed. Nothing in S3.1 touches production: it was developed and proven on a database built the way CI builds one (`infra/postgres/ci/roles.sql` + `prisma migrate deploy`, 2 migrations, `migrate status` clean). The one consequence for S2.6 is the runbook note below.

### Shipped

| Layer | What |
|---|---|
| DB migration | `20261201160000_v2_listing_lifecycle`: `current_actor()`; table `listing_revisions` (enum `ListingRevisionStatus`, one pending per listing) with its guard entity `listing_revision` (3 edges, `enforce`) and door `_move_revision`; `_move_listing`, the status door `authenticated` can run, which also writes `published_at` / `ranked_at` / `activated_at` / `expires_at` / `last_renewed_at` / `rejection_reason` / `archived_at` / `deleted_at` and the `listing_approved` / `_rejected` / `_removed` audit rows; `listings.reviewed_hash` with `_listing_content_hash`, `_stamp_listing_review`; `ensure_lister_account()`; `sub_city_exists()`; the price-history trigger; row security, column grants and policies for `authenticated` on `listings`, `property_metadata`, `listing_media`, `listing_price_history`, `listing_revisions`, `verifications`. |
| Contracts | `packages/core-sdk/src/contracts/listings.ts`: 18 endpoints. `POST /v1/listings`, `PATCH /v1/listings/:id`, `POST /v1/listings/:id/{submit,cancel-submission,pause,resume,close,reopen,renew,archive}`, `GET /v1/me/listings`, `GET /v1/me/listings/:id`, and the media endpoints (`GET|POST /listings/:id/media`, `PUT /listings/:id/media/order`, `PUT /listings/:id/media/:media_id/primary`, `DELETE /listings/:id/media/:media_id`, `POST /listings/:id/video`). `pnpm generate:api` regenerated the client and OpenAPI (20 contract-first endpoints now). |
| Service | `packages/api/src/modules/listings/`: `transitions.ts` (every lister, moderator and system door of the spec table; its header maps each to its matrix key), `service.ts` (create, edit with the material-edit split, reads), `revisions.ts` (propose, apply, reject, withdraw), `media.ts`, `rules.ts` (pure rules), `queries.ts`, `shape.ts`. `modules/billing/entitlements.ts`: the seam, stubbed (`consumeListingSlot` mints a `grant` slot of 30 days; `attachedListingSlot`; `returnListingSlot`). |
| Kernel | `loadSessionActor(tx)` in `core/actor.ts` (the S0.3 gap: `authenticated` cannot read `profiles`). `apps/api/src/routes/v1/contracts.ts` uses it, and carries a `DomainError`'s `data` as `details` in the error envelope (`incomplete_listing` says which fields are missing). |
| Error codes | `phone_not_verified` (403), `revision_not_found`, `media_not_found` (404), `revision_not_pending` (409) mapped in `apps/api/src/errors.ts` and `core/errors.ts`; nine codes added to marketplace-app's `owner-listings-repo` copy map. The portal has no code-to-copy map for these. |
| Tests | 212 in `modules/listings/__tests__` (see below), `apps/api/src/__tests__/listings-contracts.test.ts` (22), the guard-mode assertion in `v2-core-schema.db.test.ts`, and `error-contract.test.ts` now counts the codes module services raise. |
| Docs | `docs/architecture/marketplace.md`, `CLAUDE.md` (doors list, the actor and grants paragraph), the module `README.md`, the S2.6 runbook note. |

Skipped layers, because their phases own them: portal web (S3.5), portal admin (S3.3), marketplace-app screens (S3.6), i18n and the Amharic review sheet (no user-visible string besides the English mobile copy map, which has no Amharic counterpart).

### What the tests prove

Everything runs as the real roles (`SET LOCAL ROLE authenticated` with claims, the way `withUser` does), in a transaction that is rolled back (`src/__tests__/module-harness.ts`).

- **Every door, five ways** (`doors.db.test.ts`, 15 door variants × 6): allowed for the right actor from the legal state, an admin too for the moderator doors, a stranger gets `not_found`, the wrong role `forbidden`, the wrong state `invalid_status`, a suspended lister `account_suspended`. Plus the side effects of the table (dates, reason, audit row, reviewed hash), the system doors, and the expiry cron door.
- **The guard** (`security.db.test.ts`, `guards.db.test.ts`): all 132 `(from, to)` status pairs succeed through the door exactly on the 37 seeded edges and raise `illegal_transition` otherwise; terminal states have no way out; a bare `UPDATE ... SET status` fails; `assertTransitionGuarded` on `listings` and `listing_revisions`.
- **Row security and grants**: a lister sees only their rows, admin and moderator all, finance only `pending_payment`; each lifecycle column is refused to a lister; an insert cannot start anywhere but `draft`, as someone else, or with the map shown; no DELETE; a lister cannot take a staff edge (approve, reject, remove, apply a revision) even through the door.
- **Edits and revisions** (`service.db.test.ts`): minor edits at once, material ones wait while seekers still see the old version (`mobile_listings`), a second edit merges, an edit back inside the threshold drops the revision, apply / reject / withdraw, closing or removing withdraws, one pending per listing.
- **Price history**: written by every writer (service, bare `UPDATE`, the legacy RPC exactly once), not for a price the market never saw, and it drives `price_reduced`.
- **Over HTTP** (`listings-contracts.test.ts`): guests get 401 on all 18, malformed input is 422 before the database, and a lister walks create → edit → photos → gated submit → (moderator moves it) → pause → resume → close, with a stranger and staff refused.

### Verification run (2026-12-01)

| Check | Result |
|---|---|
| `pnpm type-check` | 9 / 9 tasks pass |
| `pnpm lint` | 0 errors (warnings are the existing `any`s; none in the new code) |
| `packages/api` vitest, with `DATABASE_URL` = the S3.1 scratch database | 1208 passed, 9 skipped (the R2 suite, no credentials), 0 failed |
| the same module suites on a database built by `roles.sql` + `migrate deploy` | 212 / 212 |
| `apps/api` vitest, with the database | 312 passed; 1 failure, `generated-freshness` ("leaves no uncommitted change"), which compares against git and passes once the regenerated files are committed |
| `packages/core-sdk` vitest | 88 passed |
| `pnpm generate:api` twice | byte-identical both times |
| `pnpm --filter @Gezalink/api-client type-check:rn` | passes |
| `marketplace-app`: `tsc --noEmit`, `eslint` (the file touched), `npm test` | pass, 140 tests |
| `infra/scripts/verify-legacy-sweep.sh` | no new hits (one test helper had to be renamed: `findMedia` matches the retired `find-me` pattern) |
| `prisma migrate diff` (scratch DB → `schema.prisma`) | nothing from this migration; the remaining lines (`listing_reports`, two index names, the workflow tables) are the drift that was already there |

### Deviations from the plan

1. **A new status door, not just a TypeScript one.** The plan says `transitions.ts` is "the TS door to the SQL guard". The existing SQL doors (`_transition_listing(s)`) are service-role only, and `authenticated`, which every module service runs as, had no grant on any listing table. So S3.1 adds `_move_listing` (and `_move_revision`) and the grants and policies above. The authority is still the matrix in TypeScript; the SQL repeats only that a lister cannot take a staff edge. The cron keeps the old door.
2. **`listing_revisions` has its own guard entity** (`listing_revision`, `enforce`). The plan did not list one; CLAUDE.md requires one for any status column.
3. **Price history is recorded for published listings only.** The spec says "every price change". A draft or a listing in review (never published) is edited freely and records nothing, otherwise a listing corrected before it goes live would wear a "price reduced" badge on day one. Every writer is covered because it is a trigger; the legacy `owner_update_listing` lost its own `INSERT` so there is one row, not two.
4. **Renewal skips review by content hash.** The spec says "no re-review if content is unchanged"; there was nothing to compare against, so `listings.reviewed_hash` (text, type, purpose, location; not price, not photos) is stamped at approval and when a revision is applied, and backfilled for every listing that has been live.
5. **No REST endpoints and no server actions for the moderator doors** (approve, reject, remove, apply or reject a revision). The plan lists only the lister's endpoints. They are service functions, tested, and S3.3's admin console calls them. The portal's admin still approves through the root `listings.ts` until then.
6. **`rejection_reason` holds `code` or `code: note`** (`formatRejection` / `parseRejection`), because the column is text and the spec's reason codes need to reach the lister's UI. A real `rejection_code` column is cheap if S3.3 prefers it.
7. **Finance can read `pending_payment` listings** and take the one edge `pending_payment → pending_review`, so S4.2's order confirmation can call `onOrderConfirmed` under a finance session. Not in the plan; the narrowest thing that makes the seam usable.

### Open

- **Photo replacement over 50 % is not a material edit yet.** `assessMaterialChange` implements it (`photosReplacedRatio`) and is unit-tested, but the media endpoints do not feed it: a photo added to or removed from a live listing applies at once. Replacement is first expressible in the S3.5 wizard; S3.2's duplicate-photo check is the backstop meanwhile.
- **The legacy `owner_update_listing` RPC (shipped mobile builds) edits a live listing without the revision rule**, so an old build can change price, purpose or type of an active listing with no review. It goes when the compatibility window ends (S7.3). Closing it sooner means a new error code old builds cannot render; your call.
- **Seams marked `SEAM` in `transitions.ts`**, to be filled by their phase: automated checks and auto-publish at submit (S3.2), `listing.approved` / `rejected` / `removed` notifications (S3.3), the order and `pending_payment` path (S4.2, S4.4), the real slot and the rejection credit (S4.3), declining open offers and rescinding the accepted one (S5.2).
- **`submitListing` can never reach `pending_payment` today** (the slot stub always succeeds), so `cancelSubmission` and `onOrderConfirmed` are tested from fixtures in that state, not from a submit.
- **Production.** The S3.1 migration is in `migrations/`, so the S2.6 `migrate deploy` will apply it as a fourth migration in the same window. The runbook now says so and asks for a decision at go-ahead 5. It has not been rehearsed on production's data. `infra/postgres/extracted/` has not been re-extracted, so it does not list the new function, policies or table; S2.6's re-extraction step does that.
- **No portal, mobile or i18n work** (above). The mobile copy for the new codes is English only, in `owner-listings-repo.ts`.
- CI could not run (billing lock, see S0.1); verification above is local.

## S3.2 Automated checks

**Built on the S2.5 baseline plus S3.1, not on production** (S2.6 is still `Phase-Blocked`). Migration `20261201180000_v2_listing_checks` applies cleanly on a database built the way CI builds one (`roles.sql` + `migrate deploy`, three migrations, `migrate status` clean) and on the S3.1 scratch database; `prisma migrate diff` shows nothing from it (only the drift that was there before).

### Shipped

| Layer | What |
|---|---|
| DB migration | `listing_moderation_checks` (enums `ListingCheckName`, `ListingCheckStatus`; one run = six rows sharing a `run_id`; written only by `_record_listing_check_run`), `listing_spot_checks` (pending = `reviewed_at IS NULL`, no status column), `listing_media.{phash,width,height,is_blank,analyzed_at}` plus the `trg_listing_media_analyze` trigger that queues a `listing_media.analyze` job for every image insert (and a backfill for existing photos), `system_configuration.{spot_check_rate, banned_words_en/am, flagged_words_en/am}` with defaults, `_cfg('spot_check_rate')`, `moderation_text_policy()`, the cross-owner counters `_photo_duplicate_counts` and `_price_band`, and the auto-publish door `_auto_publish_listing`. `job_outbox` is created `IF NOT EXISTS` (see deviation 1). |
| Contracts | `GET /v1/me/listings/:id/checks` (the newest recorded run) and `POST /v1/listings/:id/checks` (a dry run for the wizard's review step, stores nothing); `doorResult` gains optional `auto_published` and `checks` (set by submit, resubmit and renew). 20 listings contracts now; `pnpm generate:api` regenerated the client and OpenAPI (byte-identical on a second run). |
| Service | `modules/listings/checks/`: `required-fields.ts`, `text-policy.ts`, `duplicate-photos.ts`, `duplicate-listing.ts`, `price-sanity.ts`, `image-quality.ts` (each pure, `{status, details}`), `facts.ts`, `run.ts`, `eligibility.ts` (`autoPublishEligibility`, `shouldSpotCheck`), `review.ts` (`reviewInPending`), `service.ts` (`previewChecks`, `getLatestChecks`, `recheckListing`); `modules/listings/media-analysis.ts` (pHash, Hamming distance, blank test). `submitListing` and a changed-content `renewListing` run the checks and may publish; `updateListing` checks a material edit against its revision. `billing.hasActiveSubscription` is the (stub) subscription seam. |
| Job | `apps/api/src/jobs/analyze-media.ts` (`sharp` decode, 32 x 32 thumbnail, pHash, EXIF-aware size), registered in `JOB_HANDLERS`; `sharp` added to `apps/api` (the portal already ships the same version on the same `node:22-alpine` base, so the Dockerfile is unchanged). |
| Admin | `SystemConfigForm` gets a "Spot-check rate" field; `getSystemConfig` serializes the Decimal; `updateSystemConfig` carries the word lists into each new version. The lists have no editor yet (S6.x). |
| Docs | module README, `docs/architecture/marketplace.md`, `CLAUDE.md` (the auto-publish door, the checks paragraph, `job_outbox` outside the baseline), the S2.6 runbook note, `amharic_review.md` (the six Amharic default words). |

Skipped layers, because nothing is in them yet: `marketplace-app` (no new error code, no screen: the wizard and its review step are S3.6) and the portal's lister screens (S3.5). No new permission-matrix key: running the checks is part of `listing.submit`, the two reads are owner-scoped like `getListing`, and a moderator's re-check is `listing.approve`.

### What the tests prove

| File | Tests | What |
|---|---|---|
| `checks.test.ts` | 88 | A fixture table per check: required fields (incl. the 79/80-character edge), text policy (31 table cases plus the strip suggestion, adjacency and list-override tests: Ethiopian phone formats, Arabic-Indic and full-width digits, URLs, e-mail, @handles, flagged and banned words in en and am, banned beats contact, a price is not a phone), duplicate photos (0 / 1 / 2 / 3 matches, unhashed photos), duplicate listing (similarity edge exactly 0.8), price sanity (band edges, minimum sample), image quality (800 x 600 edges, portrait, blank, pending), and `evaluateChecks`. |
| `eligibility.test.ts` | 18 | The truth table: named rows with their reasons, and an exhaustive loop over 96 combinations of fails, warnings, badge, subscription and take-downs against the spec rule written independently; the sampler at rate 0, 1, the edge, NaN, over 1, and its long-run share. |
| `media-analysis.test.ts` | 12 | The hash survives brightness, contrast and noise, and keeps eight different scenes apart; Hamming distance; the blank test. |
| `checks-sql.db.test.ts` | 36 | As the real roles: the duplicate counter (within 6 bits, not beyond, terminal states and the owner's own listings ignored, only counts come back, stranger forbidden), the price band, who may record and read a run, the second wall (refuses a `fail`, two `warn`s, an incomplete or stale run, a take-down inside 90 days; publishes with the columns of the approve door and its own audit row), `_move_listing` still refusing the lister, the guard still refusing a bare `UPDATE`, spot checks, the enqueue trigger (photo yes, video no), column grants on the analysis, the config defaults pinned to the code defaults, `job_outbox` closed to a lister. |
| `checks-flow.db.test.ts` | 32 | Through the doors: a Verified Owner is published with six passes; Verified Agency; no badge, expired, revoked or merely phone-verified = review; one warning publishes, two do not; a banned word, unanalysed photos, stolen photos (one, three) without the other listing's id leaking, a similar own listing, a price off the market, a recent take-down; resubmit and renew; spot-check at rate 1 and 0; edited word lists; dry run stores nothing; a moderator's re-check; material edits are checked against the revision. |
| `apps/api` | 11 + 1 | `analyze-media.test.ts` runs real `sharp`: the same picture recompressed to JPEG q35, resized to 900 x 675 as WebP and watermarked lands within 6 bits, five different pictures do not, EXIF orientation, blank, tiny, not-an-image; the worker is idempotent and throws (so the drain retries) when the object is missing. `listings-contracts.test.ts` walks the two new endpoints over HTTP. |

### Verification run (2026-12-01)

| Check | Result |
|---|---|
| `pnpm type-check` | 9 / 9 tasks pass |
| `pnpm lint` | 0 errors (warnings are the existing `any`s; none in the new code; the `any` ratchet passes) |
| `packages/api` vitest, `DATABASE_URL` = the S3.2 scratch database | 1402 passed, 9 skipped (the R2 suite, no credentials), 0 failed |
| `packages/api` listings module + settings on a database built by `roles.sql` + `migrate deploy` | 408 / 408 |
| `apps/api` vitest, with the database | all pass except `generated-freshness` "leaves no uncommitted change", which compares against git and passes once the regenerated files are committed (see the commit) |
| `packages/core-sdk` vitest | 88 passed |
| `pnpm generate:api` twice | byte-identical both times; `pnpm --filter @Gezalink/api-client type-check:rn` passes |
| `infra/scripts/verify-legacy-sweep.sh` | clean; a documented exception was added for the word "commission" as data in the moderation lists |
| `prisma migrate diff` (scratch DB -> `schema.prisma`) | nothing from this migration |

### Deviations from the plan

1. **`job_outbox` is not in the Prisma baseline.** The plan says "job queue, `apps/api/src/jobs`" as if it existed on every database. It is created by `infra/postgres/selfhost/10-transform.sql` at provisioning, so production has it and a database built from `roles.sql` + `migrate deploy` does not (an earlier, untracked draft of this migration failed there, which the S2.6 runbook had noted). The migration now creates it `IF NOT EXISTS` with the provisioning script's definition, and it is still not a Prisma model (the drain reads it with raw SQL).
2. **Four columns beyond `phash` on `listing_media`** (`width`, `height`, `is_blank`, `analyzed_at`). The image-quality check needs the pixel size and blankness, and the job already has the bytes; `analyzed_at` is how "not analysed yet" is told from "analysed, nothing wrong".
3. **A second new table, `listing_spot_checks`.** The sampler needs somewhere to put the sample; S3.3 builds the queue screen on it. No status column, on purpose (nothing to write around the guard).
4. **Two read endpoints and `recheckListing`.** Not in the plan; the wizard's review step (S3.5) and the lister's rejection screen need the results, and S3.3's moderator needs a re-check. `recheckListing` has no REST endpoint (it is a moderator door, like approve and reject).
5. **A photo the job has not analysed is a `warn`** in both `duplicate_photos` and `image_quality`, not a pass. A listing submitted within about five minutes of its upload therefore has two warnings and waits for a moderator, who can re-run the checks. Nothing re-evaluates auto-publish when the job finishes. Fail closed was the choice; the alternative (a job that re-runs the checks and publishes for the lister) needs a service-role path into `_auto_publish_listing` and is cheap to add if the five-minute drain turns out to hurt.
6. **One matching photo is one warning**, and one warning is allowed, so a trusted lister with a single stolen photo is auto-published (three stolen photos fail). That is the spec read literally; the spot check is what catches it afterwards. Say if the duplicate-photo warning should count double.
7. **Choices the spec leaves open:** a photo "matches" within 6 of 64 bits; title similarity is `1 - editDistance / longerLength` on normalised titles; "duplicate listing" looks at the owner's `pending_payment`, `pending_review`, `active`, `paused` and `under_offer` listings (not `expired` or `rejected`, which are dormant, and not `draft`); price sanity needs at least 10 comparable live listings in the city, purpose and type before it says anything; a bare 9-digit number with no `+`, `0` or `251` and no separators is a price, not a phone.
8. **The trust condition is TypeScript only.** `_auto_publish_listing` re-checks the run and the 90-day take-down in SQL, but not "subscriber or badge", because the badge derivation (S3.4's `profile_badges`) and the subscription (S4.6) are not in SQL yet. The badge is derived inline from `verifications` the same way `mobile_listings.trust_badges` does (S2.4); S3.4's `badges.ts` becomes the one place, and `loadOwnerStanding` moves onto it. The subscription half is `billing.hasActiveSubscription`, a stub that returns false.
9. **Material edits are checked but never auto-applied.** The spec's auto-publish rule is about listings entering review, not about a revision of a live one.
10. **Config is columns, not keys.** `system_configuration` is a typed-column table, so the rate and the lists are columns (`spot_check_rate numeric(4,3)`, four `text[]`), carried forward by `updateSystemConfig`. A rate is a fraction (0.2), not 20.

### Open

- **S3.3 needs the moderator's duplicate-photo side-by-side.** The stored `details` deliberately carry only this listing's matched photo ids; the other listing and photo come from a staff-only function (`listing_photo_matches`) that S3.3 adds. Reasons are stored for the lister, so nothing about another owner is ever in a row a lister can read.
- **`onOrderConfirmed` (S4.4)** is where the checks belong for a listing that went through `pending_payment` (D14: fee first, then checks). It is a `SEAM` comment in `transitions.ts`; `_record_listing_check_run` admits the owner and staff only, so S4.4 decides who runs it.
- **The word lists have no admin editor** (S6.x), and the Amharic defaults need a native review (`amharic_review.md`).
- **Production.** The migration is the fifth in the S2.6 window, enqueues one job per existing photo (the runbook says so), and has not been rehearsed on production's data. The first hours after the deploy have unanalysed photos on migrated listings. `infra/postgres/extracted/` has not been re-extracted; S2.6's re-extraction does that.
- **Hash quality.** The pHash is the classic DCT one; it survives re-encoding, resizing and a corner watermark in the tests, but a heavy crop or a mirrored photo is a different hash. A real corpus of duplicate listings is the only honest measure; the threshold is one constant (`PHASH_MATCH_DISTANCE`) and the SQL default of `_photo_duplicate_counts`.
- CI could not run (billing lock, see S0.1); verification above is local.

## S3.3 Moderation queue (admin)

**Built on the S2.5 baseline plus S3.1 and S3.2, not on production** (S2.6 is still `Phase-Blocked`). Migration `20261201200000_v2_moderation_console` applies on a database built the way CI builds one (`roles.sql` + `migrate deploy`, four migrations) and on the S3.2 scratch database.

### Shipped

| Layer | What |
|---|---|
| DB migration | `listings.review_queued_at` (stamped by `trg_listings_review_queued` on every move into `pending_review`, backfilled from `updated_at`); staff-only SECURITY DEFINER reads, each opening with `_require_staff({admin, moderator})`: `moderation_queue(tab, limit, offset)`, `moderation_tab_counts()`, `moderation_lister_summary`, `moderation_photo_matches` (the duplicate-photo comparison, same rule as `_photo_duplicate_counts`), `moderation_listing_place`, `moderation_decisions`, `moderation_listing_reports`; the write `_review_spot_check`; and `_enqueue_listing_notification` (queues a `notification.send` job; the key must match the listing's status, the recipient is the listing's lister). |
| Service | `modules/listings/moderation.ts`: `listModerationQueue` (tabs pending, spot_check, rejected, removed), `getModerationCounts`, `getModerationDetail` (listing, photos, newest check run, photo matches, lister history, decisions, reports, pending edit, open spot check, price history), `reviewSpotCheck` (`confirmed`, or `removed` through the removal door). `approveListing`, `rejectListing` and `removeListing` in `transitions.ts` now queue the lister's notice in the same transaction (the three SEAM (S3.3) comments are done). |
| Notifications | `modules/notifications/templates.ts`: `listing.approved`, `listing.rejected` (reason code, note, link to fix), `listing.removed`, in en and am, variables validated per key, copy rules of spec `engagement.md` §5 pinned by test on every rendered string. Job `notification.send` (`apps/api/src/jobs/send-notification.ts`, registered in `JOB_HANDLERS`): renders in `profiles.notification_prefs.locale` (en when unset), writes the in-app row and its `notification_logs` row in one transaction, then the Expo push. |
| Server Actions | `modules/listings/actions.ts` (`'use server'`): queue, counts, detail, approve, reject, remove, re-check, spot-check verdict, via the new `session-actor.ts` (`runAsSessionActor`: one `withUser` as the signed-in staff member, actor from `current_actor()`). Exported as `@Gezalink/api/modules/listings/actions`. |
| Portal admin | `/admin/moderation/listings` (four tabs with counts, check pills, derived trust badges, age in queue tinted past 24 h and 72 h, report count, pagination); `/admin/moderation/listings/[listingId]` (check cards in words, photo gallery with flags, side-by-side duplicate comparison, lister history, activity, reports, pending edit, spot-check card; actions Approve, Reject with the eight reason codes and a note, Remove, Suspend user with the live-listing impact, Re-run checks); `/admin/moderation/reports` (R9, re-skinned: status tabs with counts, linked to the detail view, Mark reviewed / Action taken / Dismiss / Reopen with an optional note). Sidebar: Moderation, Reports, All listings. |
| Docs | module README, `docs/architecture/marketplace.md` §7, `CLAUDE.md`, the S2.6 runbook (the migration is the sixth in the window), `amharic_review.md` (13 rows). |

Skipped layers: **contracts and `apps/api` routes** (the plan lists none for moderation; the console is the portal's, as S3.1 deviation 5 said; `pnpm generate:api` is unchanged), **marketplace-app** (staff only; the notices arrive through the existing Notifications screen and `get_my_notifications`, no new screen or error code).

### What the tests prove

| File | Tests | What |
|---|---|---|
| `moderation.db.test.ts` | 30 | As the real roles: the queue (oldest first, lister, trust kinds with an expired one excluded, check counts, age stamped by the trigger however the listing gets there, rejected and removed tabs with who and why, spot-check tab, tab counts, paging, an unknown tab); who may open it (a lister and finance refused by the matrix **and** by every SQL function, a suspended moderator refused reads and every decision, a guest has no identity, an admin admitted); the detail (the duplicate comparison names only live listings of other owners, the lister's history, decisions, reports, price history, rejection and removal reasons split, pending edit and open spot check, `not_found`); the notices (one job per decision with the right payload, none for a refused decision, a lister or a wrong key cannot queue one, `job_outbox` closed to `authenticated`); spot checks (confirmed, removed with notice, removal without a reason leaves the sample open, closed once, unknown, wrong role). |
| `templates.test.ts` | 46 | Every key and every reason code in both languages against the copy rules (no `!`, no emoji, no all-caps word, listing named, link given, sentence case, length), Amharic in Ethiopic script with nothing of English left, deep links, validation of variables, unknown key. |
| `send-notification.test.ts` (`apps/api`) | 7 | Locale choice and fallback, one transaction for the two rows, push to the `listings` category, a gone recipient is a finished job, a bad payload throws so the drain retries, no push when the write fails. |
| Portal | 25 + 11 | `lib/moderation.test.ts` (tabs, badge names, queue age, every check's wording) and `components/moderation/render.test.ts`: the three views rendered to static HTML for every tab and state (decided listings offer no Approve, a removed one no Remove, sampled listing, suspended lister, no photos, empty tabs). `vitest.config.ts` gets `esbuild.jsx: 'automatic'` for it. |
| Existing | | `write-guard.test.ts` and `admin-authorization.test.ts` lose the three deleted root actions (their allow and deny cells are `doors.db.test.ts` and `permissions.test.ts`); the sidebar and notification-link tests know the new routes. |

### Verification run (2026-12-02)

| Check | Result |
|---|---|
| `pnpm type-check` | 9 / 9 tasks pass |
| `pnpm lint` | 0 errors (warnings are the existing ones; none in the new files) |
| `packages/api` vitest on a database built by `roles.sql` + `migrate deploy` | 1472 passed, 9 skipped (the R2 suite), 0 failed |
| `packages/api` `src/modules` alone on that database | 515 / 515 |
| `packages/core-sdk` vitest | 88 passed |
| `apps/api` vitest on the same database | 333 passed after `jobs-drain.test.ts` (it pinned the handler registry to the one S3.2 kind) was updated for `notification.send` |
| `apps/portal` vitest | 240 passed |
| `pnpm generate:api` | no change to `packages/api-client` or `apps/api` generated files |
| `infra/scripts/verify-legacy-sweep.sh` | no new hits |
| `migrate deploy` on a fresh database | four migrations applied |

### Deviations from the plan

1. **No visual check of the pages was achieved.** The Playwright browser crashed on launch and the portal's dev compile of `/api/auth/session-context` did not finish on the loaded machine, so the pages were verified by the static-render tests above, type-check and lint, not by eye. Someone should open the three routes once against the replica (a moderator session plus `gezalink_s33`-style fixtures) before the Stage 3 gate.
2. **The legacy root `approveListing`, `rejectListing` and `removeListing` were deleted**, not left beside the new doors. They moved a status through the service-role door with none of `_move_listing`'s side effects (reviewed hash, slot expiry) and told the lister in English only. `/admin/listings` stays as a read-only browse table whose rows open the moderation view; `/admin/listings/[id]` and `/admin/listing-reports` redirect to the new routes, and `ListingDetail.tsx` and `ListingReportsTable.tsx` are gone.
3. **Reads use `assertCouldAct(actor, 'listing.approve')`**: the matrix has no read key for the console and the spec fixes it at 52 keys. A suspended moderator is therefore refused the queue as well as the decisions. A `moderation.read` key is a one-cell addition if you prefer them to keep reading.
4. **Reports keep the v1 server actions** (R9: kept as is). `getListingReports` and `updateListingReportStatus` still use the root Prisma path and the `report.resolve` key; only the routes and the UI changed.
5. **The lister's language is `notification_prefs.locale`, and nothing writes it yet.** Until S5.5's preference center (or S3.5's settings) stores it, every notice goes out in English. The Amharic is in the templates and tested, and the mobile Notifications screen shows whatever title and body the row holds.
6. **Not notified: a moderator's decision on an edit to a live listing** (`approveRevision` / `rejectRevision`) and an auto-publish. The plan names three templates and the lister sees an auto-publish in the submit response. Both are one `notifyLister` call plus a template each.
7. **The admin console strings are English only**, as every existing admin page is; only the notices to listers are bilingual.
8. **Added `listings.review_queued_at`** (not in the plan): "age in queue" needs the moment a listing entered review, and neither `updated_at` nor the check run records it.
9. **Photo comparison uses the check's own filter** (live listings of other owners). A previously removed listing's photos reused by someone else is not shown.

### Open

- The pages have not been looked at (deviation 1).
- Email and SMS copies of the notices, and the category preference that switches them off, are S5.5.
- `trustBadges()` in `apps/portal/lib/moderation.ts` is a local three-line mapping until S3.4's `badges.ts` and the shared `TrustBadge` component.
- Production: the migration is the sixth in the S2.6 window (runbook updated); it has not been rehearsed on production's data. `infra/postgres/extracted/` has not been re-extracted.
- CI could not run (billing lock, see S0.1); verification above is local.

## S3.4 Verification and badges

**Built on the S2.5 baseline plus S3.1 to S3.3, not on production** (S2.6 is still `Phase-Blocked`). Migration `20261201220000_v2_verification_badges` applies on a database built the way CI builds one (`roles.sql` + `migrate deploy`, five migrations, `migrate status` clean) and on the S3.3 scratch database; `prisma migrate diff` shows nothing from it (only the drift that was there before: `listing_reports`, two index names, the workflow tables and `job_outbox`).

### Shipped

| Layer | What |
|---|---|
| DB migration | `verifications` gains `name_on_document`, `tin`, `revoked_by` / `revoked_at`, `reminded_30d_at` / `reminded_7d_at`, `evidence_purged_at`, and two CHECKs (document types of decision Q5; a submitted licence needs its renewal date). `authenticated` gets a column INSERT grant and a row-security policy (own row, `submitted`, identity or licence, 1 to 3 evidence keys all under `verifications/<own id>/`, active `user`). The door `_move_verification` (approve, reject, revoke; staff only, not on one's own row) writes the guarded status, the reviewer columns, the audit row and the lister's notice. Service-role functions: `_record_phone_verification`, `_expire_verifications`, `_remind_verification_expiry`, `_refresh_profile_activity_stats`. Staff reads: `verification_queue`, `verification_tab_counts`, `verification_subject`. `my_account_facts()`. **`_profile_trust_badges(profile)`**, the one SQL badge derivation, the `profile_badges` view, and `mobile_listings` replaced (same columns) so `trust_badges` calls the function. Table `profile_activity_stats`, `system_configuration.badge_fast_reply_hours` / `badge_fast_reply_min_threads`, `_cfg()` extended. |
| Contracts | `identity.listMyVerifications`, `.requestEvidenceUpload`, `.submitVerification` (required) and `.getProfileBadges` (public). 26 contracts now; `pnpm generate:api` regenerated the client and OpenAPI (byte-identical on a second run); `type-check:rn` passes. |
| Service | `modules/identity/`: `verification.ts` (upload slot, submit, my list, queue, counts, detail, evidence links; storage injected), `transitions.ts` (`approveVerification`, `rejectVerification`, `revokeVerification`), `badges.ts` (`getTrustBadges`, `hasTrustBadge`, `getProfileBadges`, `getListingBadges`), `rules.ts` (pure), `actions.ts` (`'use server'`). Auto-publish eligibility (`loadOwnerStanding`) now calls `identity.hasTrustBadge` (S3.2 deviation 8 closed). |
| Auth | `@Gezalink/auth`: the phone plugin's `callbackOnVerification` records the phone row; a session start repairs an account whose number is verified but has no row. |
| Crons | `verification-expiry` (lock 2016, daily 03:00 UTC): T-30d and T-7d reminders, expiry revocation, 90-day evidence purge. `badge-refresh` (lock 2015, daily 04:00 UTC): the `responds_quickly` cache. Both registered in `apps/api` and `apps/scheduler`. |
| Notifications | `verification.approved`, `.rejected`, `.revoked`, `.expiring`, `.expired` in `templates.ts` (en and am); the `notification.send` job takes `entity_id` (still reads `listing_id`) and pushes under the `account` category for a verification. |
| Portal admin | `/admin/verifications` (five tabs with counts, kind filter, name-match, age or end date, paging) and `/admin/verifications/[id]` (evidence viewer, document, account and agency, badges held now, history, Approve with a correctable end date, Reject, Revoke). Sidebar entry. The old `/admin/users/[profileId]/verify` page and `IdentityVerificationQueue` are deleted. |
| Portal web | `TrustBadge` / `StatusBadge` in `packages/ui-web/src/badges` (a `trust` colour token pinned by the contrast test); `TrustBadges` / `StatusBadges` (translated) in `components/badges`; used on the listing card, the listing page header, the account page, the admin user detail and the moderation console. Search, map and listing detail read their badges through `public/listing-badges.ts` (`mobile_listings`). |
| marketplace-app | `components/badges/` (`TrustBadge`, `StatusBadge`, `TrustBadges`, `StatusBadges`, `badge-meta`), `trust` colour tokens, `Property.trustBadges` / `listingBadges` read from `mobile_listings`, used on the feed card, the card and the listing screen; 15 verification codes added to the `owner-listings-repo` copy map. |
| i18n | `badges.*` (portal en + am, app en + am), `card.priceReduced`, `listingDetail.priceReduced`, `listing.priceReduced`; 36 Amharic rows in `amharic_review.md`. |
| Docs | module README, `docs/architecture/marketplace.md` §3.3, §6, §7, `CLAUDE.md`, the S2.6 runbook (the migration is the seventh in the window). |

Skipped layers: **marketplace-app screens** (the verification submit screens with camera capture and the phone gate are S3.6; only the badge components, the repo mapping and the copy-map codes landed).

### What the tests prove

| File | Tests | What |
|---|---|---|
| `identity/__tests__/rules.test.ts` | 35 | Accepted documents (Q5), account types per kind, evidence keys (own prefix, path tricks), `compareNames` (order, partial, mismatch, unknown, company suffixes, Ethiopic), dates. |
| `submit.db.test.ts` | 35 | As the real roles: the upload slot, a submit for an ID and a licence, every refusal with its code (wrong account type, no phone, bad document or number or name or TIN, dates, evidence count, foreign key, never uploaded and fail-closed storage, pending, already verified, suspended, staff), and the row-security wall behind the service (no approved row, no other profile, no foreign evidence, no status or reviewer write, no delete). |
| `review.db.test.ts` | 45 | Approve (status, reviewer, audit row, notice, badge, end date correction, missing evidence is refused), reject and revoke (every reason, `other` needs a note), who may (admin yes; finance, lister, stranger, suspended and the moderator on their own row no), the guard (`assertTransitionGuarded` on all eight pairs, exactly three edges, enforce, bare UPDATE refused, `authenticated` cannot run the system functions), the queue (tabs, counts, kind filter, resubmission, paging, closed to lister, finance and guest in the matrix and in every SQL function), the detail view and the evidence links. **Revoke removes the badge from the profile, the listing card and the eligibility rule in the same transaction.** |
| `badges.db.test.ts` | 18 | The derivation (approved only, expired stops counting before any cron, strongest first, no repeats, callable by anon), `profile_badges` visibility (public page, own, never a suspended profile or a guest probe), the activity cache closed to clients, `mobile_listings` carries the document badges and never the phone one, auto-publish eligibility reads the same answer. |
| `cron.db.test.ts` | 22 | The phone row (recorded, no-op for the same number, a new number revokes the old, a migrated row with no number is replaced), expiry (revokes, audits, notifies, idempotent, leaves the rest alone), reminders (T-30d once, T-7d once, a late row gets only T-7d, the day of expiry), the purge (90 days, failed delete keeps the keys, no private bucket changes nothing, not the row revoked this run), "responds quickly" (the two thresholds, the newest configuration, the flag follows the numbers). |
| `verification-templates.test.ts` | 139 | The copy rules (sentence case, no `!`, no emoji, no shouting, length, deep link, nothing internal) on every key, reason and both languages, Amharic in Ethiopic with nothing of English left, "verified" only in the name of a trust badge. |
| `no-verified-flags.test.ts` | 13 | **The schema scan:** no column or field named like a verification flag in `schema.prisma` or in any table of the live database (allow-list: Better Auth's own `emailVerified` / `phoneNumberVerified`), none on `profiles`, `agency_profiles` or `listings`, and the only badge columns are the derived arrays of two views. |
| `listing-badges.db.test.ts` | 3 | The portal's card badges come from the view, and follow a revocation and an end date at the next read. |
| `apps/api` `identity-contracts.test.ts` | 9 | Over HTTP: guests get 401, malformed input 422, a lister walks slot -> submit -> list, an approval and a revocation show at the next read, staff and an agency are refused with the bare codes. |
| Portal | 55 | `badges.test.ts` (26: both catalogs, the status wording rule in en and am, the components drawn apart), `verifications.test.ts` (17: tabs, reasons equal to the service's, labels), `render.test.ts` (12: both views for every tab and state). |
| App | 8 | `badge-meta.test.ts` (the catalog, the wording rule, card versus profile). |
| Existing, updated | | `error-contract` (53 -> 68 client keys; `profile_not_found` is raised again), `route-surface` (six cron jobs, new lock ids), `v2-core-schema.db` (a submitted licence fixture needs its renewal date), `root-actions-permissions` (the deleted root module), `sidebar-nav`, `tokens-contrast` (the `trust` pair), the legacy-sweep (wording of the two cron headers). |

### Verification run (2026-12-02)

| Check | Result |
|---|---|
| `pnpm type-check` | 9 / 9 tasks pass |
| `pnpm lint` | 0 errors (warnings are the existing ones; none in the new files) |
| `packages/api` vitest on a database built by `roles.sql` + `migrate deploy` | 1796 passed, 9 skipped (the R2 suite), 0 failed |
| `packages/api` `src/modules/identity` alone | 155 passed |
| `apps/api` vitest on the same database | 341 passed; 1 failure, `generated-freshness` "leaves no uncommitted change", which compares against git and passes once the regenerated files are committed |
| `apps/portal` vitest | 297 passed |
| `packages/core-sdk`, `packages/auth`, `apps/scheduler` vitest | 88, 27, 5 passed |
| `marketplace-app`: `tsc --noEmit`, `eslint .`, `npm test` | pass (one existing warning), 152 tests |
| `pnpm generate:api` | regenerated (4 contracts added), byte-identical on a second run; `type-check:rn` passes |
| `infra/scripts/verify-legacy-sweep.sh` | no new hits (the two cron headers say "Postgres lock id", because `advisory` matches the retired term `advisor`) |
| `migrate deploy` on a fresh database | five migrations applied, `migrate status` clean |

### Deviations from the plan

1. **A SQL door, not only a TypeScript one.** `_move_verification` is the status door `authenticated` can run (the S3.1 deviation 1 again): the guard needs `gezalink.transition`, which only a SECURITY DEFINER function can set, and the reviewer columns, audit row and notice belong in the same statement. The authority is still `PERMISSION_MATRIX` (`verification.review` / `verification.revoke`), asked before and after the row is loaded.
2. **The three doors are in `transitions.ts`, not `verification.ts`.** The module rule is "status changes only in `transitions.ts`". `verification.ts` holds submit and the reads. Expiry is not a service function: it has no actor, so it is the SQL functions the cron calls.
3. **Submit is column grants plus a row-security check, not a door**, because an INSERT of a `submitted` row does not move a status. A trigger writes the audit row for every writer.
4. **More evidence than the plan lists**, all from the spec: the name on the document and the TIN (spec §3), the 90-day evidence purge after a rejection or a revocation, the end date a moderator may correct from the document, a phone verification before a document is accepted, and the Q5 document types.
5. **Status badges that need later tables are not derivable.** `pro_member` / `agency_member` need subscriptions (S4.6) and `premium` / `featured` need boosts (S4.5). The vocabulary, the components and the view have their places; nobody has those badges yet. `responds_quickly` is a daily cache whose measured inputs arrive with messaging (S5.1), so nobody has it yet either; the thresholds and the rule are in and tested.
6. **`profile_badges` is not world-readable.** It lists a profile only if it owns a live listing, has an agency page, or is the caller, and `getProfileBadges` answers "nothing" for any other, so a guest cannot probe ids. The spec is silent; the alternative leaks which profiles exist and what they have verified.
7. **The portal had its own "verified" in four places** (search, map and detail, the account page, the admin user list and detail) that ignored expiry and licences, and the account page read a column that no longer exists (so it always said "Unverified"). Search, map and detail now read `mobile_listings`; the account page and the user detail read the SQL function; the user list's filter and count (`documentBadgeWhere`, `users.ts`) restate the predicate as a Prisma filter because a list query cannot call a per-profile function. That one restatement is the only second statement of the predicate left in TypeScript.
8. **S3.3's staff reads still return `trust_kinds`.** `moderation_queue` and `moderation_lister_summary` compute the kinds with the same predicate inline and the portal names them (`trustBadgesFromKinds`). Moving them onto `_profile_trust_badges` means replacing both functions and their return types; deferred, cheap.
9. **Two public endpoints beyond the plan:** `GET /v1/profiles/:id/badges` (S3.5's profile and agency pages need it, and a guest may read it) and the upload slot, which the plan implies as "presigned PUT".
10. **The notification job was generalised** (`entity_id`, `entity_type` from the key) rather than adding a second job kind.
11. **Old code removed:** the root `packages/api/src/verifications.ts` (a second door with no notice and a made-up reason code), `/admin/users/[profileId]/verify`, `IdentityVerificationQueue`, and the retired `card.verified` / `listingDetail.verified` / `account.identityVerified` strings.
12. **An existing test had to change:** `v2-core-schema.db.test.ts` inserted a `submitted` licence with no renewal date, which the new `ck_verifications_licence_expiry` refuses.

### Open

- **No visual check of the new pages or the badge components.** The portal pages and both components are covered by static-render tests, the type-check and the lint, not by eye. Someone should open `/admin/verifications` against the replica (a moderator session plus a submitted row) and look at a listing card, the listing page and the app feed once before the Stage 3 gate. The `trust` blue is a design choice for the product owner.
- **The mobile submit screens and the phone gate are S3.6.** Only the contract, the components and the copy are there.
- **The Amharic is a draft** (36 rows in `amharic_review.md`), most urgently the badge names and tooltips (they must not let a paid badge read as a check) and the rejection and revocation clauses.
- **Evidence size is declared, not enforced.** The types (JPG, PNG, WebP, PDF) are signed into the PUT (`Content-Type`), but the 8 MB limit (a constant in `rules.ts`) is checked against the size the client declares when it asks for the slot: `presignR2Put` signs no content length, so a client that lies about it can upload more. The same is true of the listing-photo presign today. Signing a `ContentLength` (the client must then send exactly that) would close it; it is a change to `presignR2Put`, not to this module.
- **Production.** The migration is the seventh in the S2.6 window (the runbook says so, including that it fails if a `submitted` licence with no renewal date exists, which cannot before S3.4). It replaces the `mobile_listings` view with identical columns. Not rehearsed on production's data. `infra/postgres/extracted/` has not been re-extracted.
- CI could not run (billing lock, see S0.1); verification above is local.

## S3.5 Lister experience: web

**Built on the S2.5 baseline plus S3.1 to S3.4, not on production.** Migration `20261202100000_v2_lister_web` applies on a database built the way CI builds one (`roles.sql` + `migrate deploy`, six migrations). The Stage 3 migrations are still not on production (they ship as ordinary releases after S2.6).

### Shipped

| Layer | What |
|---|---|
| DB migration | `become_agency` and `update_agency_profile` (SECURITY DEFINER doors: the agency page and `profiles.account_type` change in one transaction; stable codes `invalid_business_name`, `invalid_slug`, `slug_taken`, `already_agency`, `not_agency`, `invalid_phone`, `invalid_website`, `invalid_about`, `invalid_languages`, `invalid_sub_city`, `invalid_media_key`), `my_agency`, `agency_slug_available`, the public reads `public_agency_page` (licence number only while Verified Agency holds) and `public_lister_page`, and `listings.available_from` (a minor field, column grants for `authenticated`). `agency_profiles` stays closed to `authenticated` and `anon`. |
| Permissions | New matrix key `agency.manage` (53 keys): a user for their own agency page, no staff. Row in `permission-matrix.md`, allow and deny test. |
| Service | `modules/identity/agency.ts`; `saveDraft` and `available_from` in `modules/listings/service.ts`; `listings/dashboard.ts` (`getDashboardOverview`); a title search in `listOwned`; `BULK_*` in `rules.ts`; `public/lister-profile.ts` (agency page, lister page, their discoverable listings). The storage prefix `agencies/` is public. |
| Server Actions | `modules/listings/actions.ts`: dashboard, drafts, edit, `previewChecksAction`, every lister door, `bulkListingAction` (one transaction per listing), photo upload / order / cover / delete. `modules/identity/actions.ts`: `getMyAgencyAction`, `becomeAgencyAction`, `updateAgencyAction`, `isSlugAvailableAction`, `uploadAgencyImageAction`. |
| Portal | `/dashboard` (stats, ending soon, needs attention, phone and verification prompts, status filter chips with counts, title search, paging, table with row actions and bulk pause / resume / renew / delete), the 7-step wizard at `/dashboard/listings/new` and `/dashboard/listings/[id]/edit` (autosave for draft and rejected, live check results on the review step, map pin with maplibre, photo upload with size / type / resolution hints, drag and arrow reorder, cover), `/become-agency` (create and edit, live slug check, logo and cover), `/agencies/[slug]` and `/users/[id]` (badges, live listings, `RealEstateAgent` / `Person` JSON-LD). `/owner` and `/owner/<id>` redirect; the old owner page, `ManageInAppLink`, `public/owner-listings.ts` and `owner-authz.ts` are deleted. Links, middleware, robots and notification deep links moved to `/dashboard`. `JsonLd` now escapes `<`. |
| i18n | `dashboard`, `wizard`, `agencyForm`, `listerPage`, `account.navMyListings`, en and am; 343 Amharic rows in `amharic_review.md`. |
| Docs | module READMEs, `marketplace.md` §3.3a, `CLAUDE.md`, `permission-matrix.md`. |

Skipped layers: **`apps/api` routes and `pnpm generate:api`** (the web screens are Server Actions; the REST endpoints for the agency account and `available_from` come with the mobile screens in S3.6), **marketplace-app** (S3.6).

### What the tests prove

| File | Tests | What |
|---|---|---|
| `identity/__tests__/agency.db.test.ts` | 11 | Become an agency as the real roles (page, account type, audit; upgrade from individual; staff, suspended and second page refused; every validation code; slug availability; the table closed to a signed-in user), edit, and the public pages for a guest (licence number hidden until Verified Agency, hidden for a suspended owner, a person by first name and initial with no contact fields). |
| `listings/__tests__/lister-web.db.test.ts` | 10 | `saveDraft` (creates from three fields, fills in as typed, limits, still not submittable, only draft or rejected and only own, staff and suspended refused, `available_from`), the dashboard overview, the title search. |
| `permissions*.test.ts` | 415 | The 53 keys, allow and deny for `agency.manage`, doc parity. |
| Portal | 338 | `listing-wizard.test.ts` (every step's validation, payloads, photo hints, reorder), `dashboard.test.ts` (filters, bulk eligibility, pinned to the service), `lister-seo.test.ts`, `lister-errors.test.ts` (every code has copy in both languages), `agency.test.ts`, `rejection.test.ts`, `notification-link.test.ts`, and `listing-wizard/render.test.ts`: every wizard step, the table for every status and the agency form rendered in en and am with a missing message key throwing. |

### Verification run (2026-12-02)

| Check | Result |
|---|---|
| `pnpm type-check` | 9 / 9 tasks pass |
| `pnpm lint` | 0 errors (warnings are the existing ones, plus three `react-hooks/set-state-in-effect` warnings in the new form and review step) |
| `packages/api` vitest, database built by `roles.sql` + `migrate deploy` | all pass (the R2 suite is skipped) |
| `apps/api` vitest | 342 passed |
| `apps/portal` vitest | 338 passed |
| `pnpm generate:api` | no change to the generated files |
| `infra/scripts/verify-legacy-sweep.sh` | no new hits (two words reworded: `leads`) |
| `marketplace-app` | not touched |

### Deviations from the plan

1. **A lister's public name is a first name and an initial** ("Abebe K."). `profiles` has only `full_name`, and the spec says "display name"; showing a private person's full legal name was the riskier default. A `display_name` column is the proper fix.
2. **No video upload on the web.** `listing_media.status` is not writable by `authenticated` (the confirm step needs a SQL door) and a browser upload to R2 needs a CORS rule that cannot be checked here. Step 5 says to add a video in the app.
3. **The first draft is saved when the lister leaves the location step**, not at step 1: the row needs a sub-city. Steps 1 and 2 are held in the form until then.
4. **A live listing is saved with a button**, not autosaved: every save is a change to something buyers see, and material changes become a revision.
5. **A new matrix key, `agency.manage`**, so the spec's 52 are now 53. The plan said nothing; CLAUDE.md says every new action needs a key.
6. **`available_from` is a new column** (the spec lists it in step 6; nothing stored it).
7. **Moving a pin or the photos of a live listing is never material yet**: the web wizard saves photos at once (the open item from S3.1 stays open).
8. **The web has no way to verify a phone or to submit an ID or licence.** The dashboard and the review step send the lister to the app for both (S3.4's submit screens are S3.6). The "Become an agency" flow ends with that prompt for the licence.

### Open

- **Nothing was looked at in a browser.** The pages are covered by the static-render tests, the type-check and the lint, not by eye (the playwright MCP server did not connect). Someone should open `/dashboard`, the wizard (with the flag on), `/become-agency`, `/agencies/<slug>` and `/users/<id>` against the replica, in en and am, and in dark mode, before the Stage 3 gate. The map pin and the photo drag are the parts most worth a real click.
- **`v2_listing_wizard` is off by default**: with it off the wizard routes show "create in the app". Turn it on in `feature_flags` to use the wizard.
- **The Amharic is a draft** (343 rows in `amharic_review.md`).
- **R2 CORS and the photo size limit**: photo bytes go through the Server Action (8 MB, the portal allows 11 MB bodies), so no CORS is needed; the size is checked by the action, not by the bucket.
- **Three React compiler warnings** (`set-state-in-effect`) in `agency-form.tsx` (the slug follows the name; the live slug check) and `review-step.tsx` (the checks run on entering the step). They are intended effects.
- **Production**: the S3.5 migration is the sixth after the baseline and ships with the other Stage 3 migrations; not rehearsed on production's data. `infra/postgres/extracted/` has not been re-extracted.
- CI could not run (billing lock, see S0.1); verification above is local.

## S3.6 Lister experience: mobile

**Built on the S2.5 baseline plus S3.1 to S3.5, not on production.** No migration: everything S3.6 needs is already in the S3.5 schema (`listings.available_from` and the draft save). Proved against a database built the way CI builds one (`gezalink_s35_fresh`, six migrations).

### Shipped

| Layer | What |
|---|---|
| Contracts | `listings.saveDraft` (`POST /listings/draft`: the wizard's autosave, creates on the first call and then fills in a draft or rejected listing), `available_from` (`YYYY-MM-DD`, nullable) on `create` / `update` / `saveDraft` and in the listing output, `invalid_date` in the write errors. The handler is a one-liner into the S3.5 `saveDraft` service. `pnpm generate:api` rewrote the client, the contracts file and `openapi.json` (27 contracts, 88 operations). |
| Shared logic | `packages/api-client/src/shared/listing-wizard.ts` (the 7 steps, `validateStep`, `toPayload`, photo hints, reorder), exported as `listingWizard`. The portal keeps its own held-identical copy; `core-sdk/src/__fixtures__/listing-wizard.json` (25 cases, generated from the portal module) is run by both suites. `verification-rules.json` does the same for the document types, photo counts and account types of S3.4. |
| App: My listings | Account tab → **My listings** (`src/app/my-listings/index.tsx`): status filter chips with counts, a card per listing (cover, price, status, "ends in N days", edit-in-review badge), the actions its status allows (edit, submit, pause, resume, renew, mark rented or sold, back to live, delete), pull to refresh, prompts for the phone and for an ID or licence. `my-listings/[id]` is the listing's own screen (status, the moderator's reason and note, a waiting edit, the latest recorded checks, the same actions). The actions are one hook (`use-listing-actions.ts`) so the two screens cannot drift. |
| App: wizard | `my-listings/new` and `my-listings/[id]/edit`: the 7 steps (purpose and type, sub-city with search, neighbourhood and an optional map pin, details, amenities, photos and the one optional video, price and availability, review). The draft is created when the lister leaves the location step and saved on every step after; a live listing is saved with a button (a material change waits for a moderator). Photos upload straight to R2 and attach through `listings.addMedia` (library or camera; cover, reorder with arrows, delete; small and tall photos are flagged, never refused). The review step runs `previewChecks` and shows the six results as the moderator will read them, each missing field linking back to its step. |
| App: phone gate | A submit from an unverified phone is refused (`phone_not_verified`); the review step, the list and the actions all send the lister to `/verify-phone` (number, then the code). The code screen is `VerifyOtpView`, extracted from `(auth)/verify-otp` (which is now a thin wrapper) and run in a third mode, `phone`, that calls `phoneNumber.verify({ updatePhoneNumber: true })` for the signed-in account. |
| App: verification | `verification/index.tsx` (the phone, an ID for an individual, a licence for an agency; status, expiry, the moderator's reason) and `verification/[kind].tsx` (document type, number, name, optional TIN, expiry, **camera capture** or gallery, up to 3 photos for an ID and 2 for a licence). Photos are resized to 2200 px, uploaded to the private bucket through `identity.requestEvidenceUpload`, then `submitVerification` sends the keys. Both screens and the Account row sit behind flag `v2_verification`. |
| Cleanup | Deleted with the owner screens: `owner/boost`, `use-owner-listing-actions`, `use-broker-owner-guard`, `owner-listings-repo`, `boost-repo`, `renewal-banner`, `lib/renewal`, `listing-media-manager`, `photo-picker`, and 65 dead `owner.*` / `renewal.*` message keys. `owner/index`, `owner/new` and `owner/[id]` stay as redirects, because the server still writes `/owner/<id>` in listing-rejected and listing-removed notices (the web maps the same link to its editor). `resolveDeepLink` maps the server's verification link `/account/verification` to `/verification`. `video-upload` and `media-upload` moved from the `owner_*` RPCs to `listings.requestVideo` / `listMedia` / `deleteMedia` / `addMedia`. |
| i18n | `src/i18n/lister-messages.ts` (385 keys, en + am). The wizard wording is the portal's, so the two apps say the same; 222 keys are new and their Amharic drafts are listed in `amharic_review.md`. |
| Docs | `marketplace-app/CLAUDE.md` rewritten (it still described the v1 roles, the anti-leakage rule and the 30/60-day demotion), `marketplace.md` §3.3b, `CLAUDE.md`. |

Skipped layers: **DB migration** (none needed), **portal web and admin** (S3.5 and S3.3 own them), **`packages/api` module** (the service already had `saveDraft` and `available_from`).

### What the tests prove

| File | Tests | What |
|---|---|---|
| `apps/api/src/__tests__/listings-contracts.test.ts` | 26 (3 need a database) | The new route is declared (21 listing endpoints), a guest gets 401, malformed drafts are 422, and over HTTP as the real roles: a first save needs the three fields, a draft is filled in step by step, `available_from` is read back and cleared, a date past two years is `invalid_date`, a stranger cannot save into it (404), PATCH and GET carry the date. |
| `packages/api-client/src/shared/shared.test.ts` + `apps/portal/lib/listing-wizard.test.ts` | 27 on each side (25 fixture cases, plus reading a listing back and the photo, reorder and status helpers) | The wizard rules are identical on both sides: every step's validation, every step's payload, reading a listing back into the form, photo hints, reorder, which statuses autosave. |
| `marketplace-app` jest | 221 (from 181) | `verification.test.ts` (the rules pinned to the service's through the fixture), `listing-status.test.ts` (every status's actions, the filter chips, rejection parsing), `check-messages.test.ts` (a sentence in both languages for every outcome of the six checks), `listing-errors.test.ts` (every code of the 23 contracts the screens call has copy; English in the map equals the catalog; Amharic present), `my-listings-repo.test.ts`, `deep-link.test.ts`. |
| `apps/api` error contract | 14 | Reads the app's copy map from its new home and pins 54 codes (68 before: the deal, boost and v1 owner codes went with the deleted maps; ten dead keys left the pinned list). |
| `identity/rules.test.ts` | 36 | The service's document types, photo counts, account types and size limit equal the fixture the app reads. |

### Verification run (2026-12-02)

| Check | Result |
|---|---|
| `marketplace-app`: `npx tsc --noEmit` | clean |
| `marketplace-app`: `npx eslint .` | 0 errors, 0 warnings in `src` (one warning in the generated `.expo/types/router.d.ts`) |
| `marketplace-app`: `npm test` | 21 suites, 221 tests pass |
| `marketplace-app`: `expo export --platform android` | bundles (Hermes bytecode, 9.7 MB): every new import resolves |
| `pnpm type-check` | 9 / 9 tasks pass |
| `pnpm lint` | 0 errors (warnings are the existing ones) |
| `pnpm test` | api-client 100, core-sdk 88, api 1374 (483 need a database), portal 365, auth 27, scheduler 5; `apps/api` passes once the regenerated files are committed (its freshness test diffs them against git) |
| `apps/api` `listings-contracts.test.ts` against `gezalink_s35_fresh` | 26 passed, including the draft round trip |
| `infra/scripts/verify-legacy-sweep.sh` | no new hits (three pinned hits removed with the deleted files) |

### Deviations from the plan

1. **"Shared zod contract validation" is shared rules plus the server's zod, not zod in the app.** `packages/api-client` has no dependencies by rule and the app cannot import `core-sdk`, so the wizard's limits are restated once in the api-client and held to the portal's by a fixture both suites run. The contract's zod schema validates every call on the server.
2. **`(auth)/verify-otp` is reused as a component, not navigated to.** The `(auth)` group is mounted only while signed out (`Stack.Protected`), so a signed-in lister cannot go to it. The screen's body is now `VerifyOtpView`, used by the `(auth)` route and by `/verify-phone`.
3. **A new contract, `listings.saveDraft`.** The plan lists none. The wizard needs the draft save (a first save with three fields, then partial updates), which `create` (title, price, type, purpose, sub-city required) cannot do; the S3.5 status said the REST routes would come with the app.
4. **`available_from` joined the contracts**, as the S3.5 status said it would. `invalid_date` is a new code in both copy maps.
5. **The owner screens were deleted, not hidden behind a flag**, together with the boost screen, the renewal banner and the v1 deal and boost copy. Their endpoints are the `owner_*` RPCs and the boost RPCs that stay registered for installed builds; those builds are untouched. Boosts return in S4.5 on the v2 module.
6. **Verification is behind `v2_verification`**, the wizard is not behind `v2_listing_wizard`: with that flag off the web wizard sends listers to the app, so the app has to create listings regardless.
7. **No "Become an agency" in the app.** The plan's S3.6 does not list it. A lister who is an agency creates the page on the web, then submits the licence here; an individual who opens the licence screen is told where. A lister whose account is `individual` cannot submit a licence (`wrong_account_type`), and the screens say so before they try.
8. **The step-1 and step-2 values are held in the form until the location step is left** (the web's rule, for the same reason: the row needs a sub-city).
9. **The camera and photo permission texts in `app.json` now also mention ID and licence photos.** A native config change: it reaches users with the next store build, not an OTA update.
10. **Photo reorder is arrows, not drag.** The app has no drag-and-drop library; the web has both.

### Open

- **Nothing was run on a device or an emulator.** The screens are covered by the type-check, the lint, the pure-logic tests and a Metro bundle, not by eye. The camera capture (permission prompt, the resize to 2200 px, the upload to the private bucket), the map picker in the wizard, the photo upload and reorder, the OTP flow in `phone` mode and dark mode are all unlooked-at. This is the one thing to do before the Stage 3 gate; the playwright MCP server did not connect, and it would not drive a native app anyway.
- **`phoneNumber.verify({ updatePhoneNumber: true })` for a signed-in account was not exercised against the running auth server.** It is the documented Better Auth call and the server's `callbackOnVerification` records the approved `phone` row (S3.4), but a real SMS round trip (or the dev provider) has to confirm it, including the number that already belongs to another account.
- **The Amharic is a draft** (222 new rows in `amharic_review.md`; the 163 wizard and filter strings are the portal's, already listed there).
- **The new routes need `expo start` once** to regenerate `.expo/types/router.d.ts` before `tsc` knows them (it is git-ignored). CI's `mobile-ci.yml` runs `tsc` without it, which types every route as a string.
- **The store build is needed** for the new camera and photo permission texts; the screens themselves ship over the air.
- `auth-provider` still calls the legacy `get_broker_status` at sign-in. Nothing in the lister area reads the role; removing the call is an auth-provider clean-up, not S3.6.
- **Stage 3 exit gate** is not run (it needs staging: the full verify, create, submit, auto-check, approve, search, pause, close round trip, the Verified Owner auto-publish, and the three flags on).
- CI could not run (billing lock, see S0.1); verification above is local.
