# `listings` module (M2)

The listing lifecycle, media, moderation checks and user reports.

| | |
|---|---|
| **Owns (tables)** | `listings`, `property_metadata`, `listing_media`, `listing_price_history`, `listing_revisions`, `listing_moderation_checks` (S3.2), `listing_reports` |
| **Depends on** | identity, billing (`billing.consumeListingSlot`, a stub until S4.3) |

Source: `docs/nov_30/master_plan.md` §4. Decision R6 (TypeScript domain services) and R7 (contract-first endpoints).

## Rules

- **Only this module touches its tables.** Other modules call the functions exported from `index.ts`, never the tables and never `queries.ts` directly.
- **No bare `prisma`.** Every function takes the `Tx` from `withUser(identity, tx => …)` (`../../core/tx.ts`). A bare call runs as `service_role` and bypasses RLS without an error.
- **`assertCan(actor, '<key>', resource)` first** in every `service.ts` function, with one allow and one deny test per matrix key. A public read carries `// permissions: n/a — <reason>` instead.
- **Status changes only through `transitions.ts`**, the TS door to the SQL transition guard. Never a bare `UPDATE … SET status`.
- **Error codes are API**: stable snake_case, listed on the contract in `packages/core-sdk/src/contracts/` and added to both apps' copy maps in the same PR.
- Import the kernel from `../../core`, not from `../../domain/*` (retired in Stage 1).

## Files

| File | Purpose |
|---|---|
| `rules.ts` | The pure rules: status sets, what counts as a material edit, the submit gate, rejection reasons. Unit-tested without a database. |
| `service.ts` | Create, edit and read. Authorization (`assertCan`) and orchestration. `(tx, actor, input) => output`. What a Fastify contract handler and a Server Action both call. |
| `queries.ts` | Read models. No authorization of its own; called from `service.ts`. |
| `transitions.ts` | One function per door of the listing transition table (its header lists each with its matrix key). |
| `revisions.ts` | The review of a material edit to a live listing: propose (called by `updateListing`), apply, reject, withdraw. |
| `media.ts` | Photo and video rows: add, delete, cover, order, the video slot. The bytes go to R2 through `apps/api`'s `/v1/media/*`. |
| `checks/` | The six automated checks of spec §2 (S3.2), one file each, plus `facts.ts` (their inputs), `run.ts` (evaluate and record), `eligibility.ts` (auto-publish rule, spot-check sampler), `review.ts` (what happens when a listing enters review) and `service.ts` (dry run, latest run, a moderator's re-check). |
| `media-analysis.ts` | The pHash and the blank test (pure arithmetic on a 32 x 32 thumbnail). The image decoding is the `listing_media.analyze` job in `apps/api/src/jobs`. |
| `shape.ts` | What the service returns (money as strings, times as ISO strings). |
| `actions.ts` | `'use server'` wrappers for the portal. Thin: resolve the actor, open `withUser`, call the service. |
| `index.ts` | The module's public surface. |
| `__tests__/` | Allow and deny tests, service tests. `*.db.test.ts` for anything that needs Postgres. |

Contracts for this module live in `packages/core-sdk/src/contracts/` and its routes in `apps/api/src/routes/v1/contracts.ts`.

## How a write reaches the database (S3.1)

The service runs as `authenticated`, so the migration `20261201160000_v2_listing_lifecycle` is part of the module: row security (a lister's own rows; admin and moderator read all), column grants (content columns only), `_move_listing` (the door for the status and the columns it implies), `_move_revision`, the price-history trigger and `current_actor()`. A new write to a `listings` column outside the granted content columns is a change to that migration's successor, not a workaround in the service. Tests that prove it run as the real roles: `src/__tests__/module-harness.ts` and `__tests__/*.db.test.ts`.

## Automated checks and auto-publish (S3.2)

`submitListing` (and a `renewListing` whose content changed) moves the listing into `pending_review`, then `checks/review.ts` runs the six checks, records them (`listing_moderation_checks`, one run = six rows) and, for an eligible lister, publishes through `_auto_publish_listing`. A material edit of a live listing is checked too (recorded against its revision, never auto-applied). The migration `20261201180000_v2_listing_checks` is part of the module:

- **Cross-owner questions are counts, never rows.** `_photo_duplicate_counts` (per own photo, how many photos of other owners' non-terminal listings are within 6 bits) and `_price_band` (n, p5, p95) are SECURITY DEFINER because `authenticated` cannot read other owners' listings. A check's `details` never names another owner's listing; the moderator's side-by-side view (S3.3) asks for the matches itself.
- **A lister cannot write a result.** `_record_listing_check_run` is the only way a run gets in (owner or moderator/admin). **A lister cannot publish.** `_auto_publish_listing` is the only other door for `pending_review -> active`, and it re-reads the run in SQL: complete (six rows), the listing's newest, no `fail`, at most one `warn`, no take-down of the owner in 90 days. The trust condition (subscriber or Verified Owner / Agency) is TypeScript only, because its inputs are not in SQL yet (S3.4, S4.6).
- **Photos not yet analysed are a warning, not a pass.** The pHash arrives by the `listing_media.analyze` job (`job_outbox`, drained every five minutes), so a listing submitted straight after its upload has two warnings (`duplicate_photos`, `image_quality`) and waits for a moderator, who can re-run the checks (`recheckListing`) once the job has caught up. Fail closed.
- **Config.** `system_configuration.spot_check_rate` (0..1, `_cfg('spot_check_rate')`) and the four word lists (`banned_words_en/am` fail, `flagged_words_en/am` warn), read by `moderation_text_policy()`. `updateSystemConfig` carries the lists into every new version.
- **Spot checks** are `listing_spot_checks` rows (pending = `reviewed_at IS NULL`; S3.3 builds the queue).
