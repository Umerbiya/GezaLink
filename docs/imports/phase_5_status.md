# Agent inventory import: Phase 5 status (the Admin's screens)

Date: 2026-12-20. Flag `v2_imports` stays OFF. Nothing committed, deployed or enabled. Production untouched.

## What was built

| Where | What |
|---|---|
| `/admin/imports` | the batches, newest first, with agency, status in words and row counts; "Start an import" |
| `/admin/imports/new` | the agency picker (`searchImportAgenciesAction`), a label, then `createImportBatchAction`. An account that cannot be imported for is listed last, greyed, with the reason, and cannot be chosen |
| `/admin/imports/[batchId]` | the batch header with the six outcomes as filter links (new, updated, unchanged, needs a decision, skipped, failed), the sheet panel, the **dry-run table**, and the import controls |
| the sheet panel | download the template, read a sheet (the dry run: it classifies every row and writes nothing to any listing). Sheet-wide problems and rows that could not be read at all are listed |
| the dry-run table | one line per row: both titles kept apart (English, Amharic), a facts line, the outcome in words, why, problems and warnings with their column. A `review_required` row says why and offers **Leave it alone**, plus **Overwrite with the sheet** only where the agency edited a draft (the same rule as the service) |
| the import controls | *Review and import* (a confirm step that says what will be created and what is left out), *Continue the import*, *Cancel the import*, *Roll back*. Import runs as repeated bounded `runImportCommitAction` calls, so closing the tab only pauses it, and a resume never makes a listing or attaches a file twice |
| `route-rules.ts`, `sidebar-nav.ts` | `/admin/imports` is Admin only; "Imports" sits under People. The sidebar and route-table tests pin both |
| `apps/portal/lib/imports-console.ts` | the pure rules: words for outcomes, states and refusals, which controls a state offers, the row preview |
| `packages/api/package.json` | new subpath export `./modules/imports/actions` |

While `v2_imports` is off every page shows a "switched off" notice that points to Feature flags; it is not an error page. The staff console is English only, like the other admin screens, so no message catalog changed.

## A rule I followed instead of inventing one

The Import button follows the SQL door, not a stricter rule of its own. `_import_move_batch(committing)` refuses only when no row is new or updated, or a file is still pending. A failed row or a row still waiting for a decision does **not** block it; those rows are simply left out. So the screen offers the import whenever a row is new or updated, and its confirm step says "Not imported: N failed rows and M rows waiting for a decision. They stay as they are, and a later sheet can fix them." Nothing missing from the sheet is ever deactivated or deleted.

## Checks

- Portal: 76 files, 881 tests passed (new: `imports-console.test.ts` 16, `components/imports/render.test.ts` 14; the route and sidebar tests extended).
- `tsc --noEmit` in the portal: 0 errors.
- **Production build** (`next build`, run against the scratch DB with a pooler-shaped URL on a closed port and Redis blank, so nothing was read from production): passes. The three new routes are in the route table. **`exceljs` is in a server chunk only and in no client chunk; `sharp` is traced into `.next/standalone`.** So the bundling risk from Phase 4 did not materialise and `apps/portal/next.config.ts` needed no edit (it still carries only your video changes).
- The portal's `serverActions.bodySizeLimit` is already 11 MB, above the 5 MB sheet limit.
- Legacy sweep: no new hits.
- Not verified: the screens in a browser (no browser run; the actions need a signed-in Admin and the flag on, on a database with the migration), and the real-R2 path.
- ESLint could not run in the portal at all: `eslint-plugin-import` is missing from this checkout (it fails the same way on an untouched file). Not caused by this change.

## Side effect to know about

The production build rewrote `apps/portal/.next` (gitignored). It was left in the state of the successful build above.

## Not built

- The media: the browser uploader (folder or ZIP picked in the browser, matched with `matchMediaFiles`, multipart and resumable PUTs straight to the private bucket, per-file progress and retry) and the gallery preview that reuses the real marketplace gallery components. Until then a sheet imports with no media, which is a complete import.
- The cleanup cron for abandoned staging objects (lock 2025), `docs/ops/imports.md`, the `imports/` pin in `storage-routing.test.ts`.
- Your steps are unchanged: run `infra/scripts/r2-import-spike.mjs` on staging and set CORS on the private bucket before the uploader merges; the import migration must not ship before your three video migrations.
