# Agent inventory import, Phase 1: the migration, the doors and the tests

Status: **done and tested on a local scratch database. Not deployed, not applied to any shared or production database, the flag `v2_imports` is OFF.**

## What was added

| Where | What |
|---|---|
| `packages/database/prisma/migrations/20261229100000_v2_imports/` | the flag row (OFF), 4 enums, 4 tables (`import_batches`, `import_rows`, `import_media`, `import_events`), 7 columns on `listings` / `listing_media`, 3 guard entities, the doors and reads |
| `packages/database/prisma/schema.prisma` | the same, for the client |
| `packages/api/src/modules/imports/` | `rules.ts`, `transitions.ts`, `plumbing.ts`, `service.ts`, empty `actions.ts`, README, the database test |
| `core/permissions.ts`, `docs/architecture/permission-matrix.md` (note 23) | key `import.manage`, Admin only (62 keys) |
| `core-sdk/feature-flags` | `v2_imports` in `FLAG_KEYS` |

The migration sorts after `20261228100000` and **must not ship before the three video migrations** (`20261227100000/110000/120000`) that are still uncommitted.

## Rules the SQL enforces

- Admin only (an ACTIVE admin), behind the flag, in the service and again in each door. No application role reads or writes the four tables; the helpers are granted to nobody.
- The owner is an active agency account that has an agency profile (`_import_subject_eligible`; `source_kind` and `origin` leave room for owners and other sources). Never staff, never the importing admin.
- A commit makes a **draft** owned by the agency. It uses no entitlement, opens no order, queues no job, runs no check. The agency submits through the normal workflow.
- Matching is `(owner_id, lower(external_ref))`, unique. A listing is "untouched since the import" iff its `updated_at` still equals `imported_at` and its metadata has not moved. Outcomes: new, updated, unchanged, skipped, review_required (plan) and failed (row state). A live, in-review, paused, closed or edited listing is review_required and never written; only an *edited draft* can be applied by an admin decision. A listing missing from a later sheet is never touched.
- The commit re-classifies under the listing's lock, is idempotent on the row id, and fails a row with a code (retryable) instead of stopping the batch.
- Media: staged in the private bucket under `imports/<batch>/<media>.<ext>` (key built from ids, never from the file name); caps from `_import_limits()` (500 rows, 20 photos, 8 MiB per photo, 50 MiB for one video, held equal to the listing wizard's); the same bytes twice in a row are rejected; attach is idempotent, enforces the 20-photo and one-video limits in SQL and only touches a draft or rejected listing of the batch's owner. Photos are attached already analysed.
- Rollback archives only untouched drafts this batch created and frees their reference. Everything else is kept and counted.
- Statuses change only through the helpers under the guard: `import_batch`, `import_row`, `import_media`, all in `enforce`.

## Tests

`packages/api/src/modules/imports/__tests__/imports.db.test.ts`, 52 tests: access and flag, owner eligibility, the dry run, commit (idempotence, no billing or jobs), reconciliation, media doors, attach, rollback, reads, constants against SQL, and the three guard graphs.

Run against the scratch database (local container, port 55433; `roles.sql` then `prisma migrate deploy`, `DIRECT_URL` set inline):

- `pnpm --filter @Gezalink/api test`: 135 files passed, 4202 tests passed, 9 skipped.
- `core-sdk` 388 passed. `packages/database` tests pass. `infra/scripts/verify-legacy-sweep.sh`: no new hits. ESLint clean on `modules/imports` and `core/permissions.ts`.
- `tsc --noEmit` in `packages/api` still reports errors in files this phase did not touch (`notify-saved-searches.db.test.ts`, `conversations.db.test.ts`, `checks.test.ts`, `boost-templates.test.ts`, `landing-seo.db.test.ts`); none is in `modules/imports`.

Bugs the tests found and fixed before this note: the failure path and the commit path set a row's state before its error code (a CHECK fires on one UPDATE); the verify and attach paths set the media state before its facts; a NULL decision made the "force edited" flag NULL; `committed` with no plan slipped through its CHECK (`NULL IN (...)`); and the column `verified_at` tripped the D17 rule against stored verification flags (renamed `checked_at`).

## Not built (next phases)

Sheet template and parser (`exceljs`), the dry-run screen, the browser uploader (multipart, resumable), the media verify job (pHash, thumbnails, video check), the commit job that copies staging to the final key, history and the cleanup cron (lock 2025), `/admin/imports` route rule and sidebar entry, `docs/ops/imports.md`. The real-R2 spike must be run on staging by the user before Phase 4 merges.
