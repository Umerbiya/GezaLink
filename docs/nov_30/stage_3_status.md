# Stage 3 status: listings core

Updated as each phase lands. Plan: `implementation_plan/stage-3-listings-core.md`. Where the plan and the code disagree, the code wins and the deviation is recorded here.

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
