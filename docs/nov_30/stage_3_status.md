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
