# `imports` module

Agent inventory import: an Admin brings an agency account's listings and media in as **drafts owned by that account**.

| | |
|---|---|
| **Owns (tables)** | `import_batches`, `import_rows`, `import_media`, `import_events` (migration `20261229100000_v2_imports`); the columns `listings.external_ref`, `import_batch_id`, `imported_by_id`, `imported_at`, `import_content_hash` and `listing_media.content_sha256`, `import_media_id` |
| **Depends on** | listings (the draft it makes goes through the normal lifecycle), identity (agency accounts), admin (the flag evaluator) |

Source: `docs/nov_30/master_plan.md` §4; the design and the spike are `docs/imports/phase_0_spike.md`.

## Rules

- **Admin only, behind `v2_imports` (OFF).** `assertCan(actor, 'import.manage')` first, then `assertImportsOpen` (the flag). The SQL doors repeat the role check (`_import_actor()`: an *active* admin).
- **No application role reads or writes the tables.** Every access is an `_import_*` SECURITY DEFINER function, called through `door()` in `plumbing.ts` (a savepoint, so a refusal leaves the transaction usable, and the bare code becomes a `DomainError`).
- **The owner is the selected account, never the importing Admin.** `_import_subject_eligible` is the one place that decides which accounts an import may write for (an active agency account today; another kind of source is a new branch there).
- **An import never submits, bills, boosts, reviews or publishes.** It makes `draft` listings; the agency submits them through `submitListing`.
- **Statuses move only through the doors** (guard entities `import_batch`, `import_row`, `import_media`). `transitions.ts` is the shape of the graph, pinned to `workflow_transitions` by `imports.db.test.ts`.
- **Nothing missing from a later sheet is ever changed.** A listing is matched by (owner, `lower(external_ref)`) and only when an import made it; an edited, live, in-review, paused or closed listing is `review_required` and nothing is written.
- Limits live in `rules.ts` and in SQL `_import_limits()`; a test pins the two together.
- Error codes are API (stable snake_case); copy for the console is English only (staff screen).

## The sheet (Phase 2)

`sheet.ts` is the only file that touches `exceljs` and is reachable only as `@Gezalink/api/modules/imports/sheet`. The reading rules, the column list and the media matcher are pure and live in `@Gezalink/core-sdk/imports` so the browser shares them. `stageSheet` = read, parse, then `saveImportRows`. English and Amharic text stay in separate sheet columns and in `content.i18n`; the listing's own `title` and `description` carry the temporary combined text. A blank cell never clears a value.

## The media pipeline and the commit run (Phase 3)

`upload.ts` is one file's path (declare, single or resumable multipart upload, verify, copy, attach, discard), `commit.ts` is `runImportCommit`, the resumable run that makes a batch's listings, attaches the verified files and finishes the batch, and `storage-port.ts` is what they need from storage. The package never touches `sharp` or an S3 client itself: `ImportMediaDeps` is injected (`apps/api/src/imports/deps.ts` for production, an in-memory bucket in the tests). The R2 implementation is `r2-storage.ts`, reachable only as `@Gezalink/api/modules/imports/r2-storage`.

## The server surface (Phase 4)

`actions.ts` is the Admin's Server Actions (every one reaches `assertCan('import.manage')` and the flag through its service). The media steps take a `run` (`run-tx.ts`: one short `withUser` transaction per call, from `session-run.ts`) instead of a `tx`, because they download and copy files between database steps and an interactive transaction times out after five seconds. `inspect-image.ts` (`sharp`) and `runtime.ts` (R2 plus the decoder) are reachable only as subpath exports. `searchImportAgencies` is the account picker.

## The screens (Phase 5)

`/admin/imports` (list), `/admin/imports/new` (the agency picker) and `/admin/imports/[batchId]` (the dry-run table, the sheet, import, cancel, roll back) in the portal, over `actions.ts` (reachable from the portal as `@Gezalink/api/modules/imports/actions`). Admin only in `route-rules.ts`, sidebar entry under People. While `v2_imports` is off every page answers with the "switched off" notice, not an error. The pure rules (the six outcomes in words, which controls a batch offers, the error copy) are `apps/portal/lib/imports-console.ts`. **The import button follows the door, not a stricter rule of its own**: it is offered whenever a row is new or updated; failed rows and rows still waiting for a decision are simply left out, and the confirm step says so. The media uploader and the gallery preview are the next phase.
