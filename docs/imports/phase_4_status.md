# Agent inventory import, Phase 4: the server surface (Server Actions, the agency picker, per-step transactions)

Status: **done and tested against the local scratch database, an in-memory bucket and real `sharp`. Nothing deployed, nothing applied to a shared or production database, `v2_imports` still OFF, nothing committed.** No screen calls the actions yet.

## What changed

| Where | What |
|---|---|
| `modules/imports/actions.ts` (`'use server'`) | 18 Server Actions for the Admin: `searchImportAgencies`, `createImportBatch`, `listImportBatches`, `getImportBatch`, `listImportRows`, `decideImportRow`, `downloadImportTemplate` (base64), `uploadImportSheet` (FormData; at most `IMPORT_LIMITS.maxSheetBytes`), `startImportUpload`, `signImportParts`, `completeImportUpload`, `abortImportUpload`, `verifyImportMedia`, `discardImportMedia`, `moveImportBatch` (confirm, retry, cancel), `runImportCommit` (one bounded step; call again while `more`), `rollbackImportBatch`. Each returns `ServerActionResult`; a refusal keeps its bare code. |
| `session-run.ts` | `bindSessionRun()`: the signed-in Admin plus a `run(fn)` that opens one `withUser` transaction per step |
| `run-tx.ts`, `upload.ts`, `commit.ts` | **The media steps now take `run` instead of a `tx`.** They talk to the bucket (download to hash and decode, copy up to 50 MB) between short transactions, never inside one, because Prisma's interactive transactions time out after five seconds. A failed copy therefore cannot hold a row lock, and a crash between steps is just a resume. |
| `inspect-image.ts`, `runtime.ts` | the `sharp` decoder (loaded on first use) and the R2 + decoder builder, in the package so the portal and `apps/api` share one. `apps/api/src/imports/deps.ts` re-exports them. `sharp` is now a dependency of `@Gezalink/api` too. |
| migration `20261229100000_v2_imports` (still applied nowhere but scratch) | `_import_agencies_search(q, limit)`: the picker (business name, person name, slug or exact id; `%` and `_` are text; an account that cannot be imported for is listed last with the reason the batch door would give). Admin only. |
| `service.ts` | `searchImportAgencies` |
| `sheet.ts` | `exportTemplate(tx, actor)`: the gated template |

## Tests

- `@Gezalink/api`: 140 files, 4274 tests passed, 9 skipped (new: `actions.db.test.ts` 2, the picker test, the pipeline tests moved to `run`). The permission scanner (`modules-permissions.test.ts`) sees every action reach `assertCan`.
- `actions.db.test.ts` replaces only the session, `withUser` (the test's transaction, acting as the caller) and the bucket. It proves: signed out is UNAUTHENTICATED, a non-Admin FORBIDDEN, the flag off is `feature_disabled`, and a whole import works through the actions alone (pick, template, sheet, declare, upload, verify, confirm, commit): the draft is the agency's, the batch is `committed`.
- `apps/api` `import-media-deps.test.ts` 4 passed; ESLint clean on `modules/imports`; no `tsc` error in the new code; legacy sweep: no new hits.

## Open before the screens

- **Bundling.** `actions.ts` pulls `exceljs` and `sharp` (via `runtime.ts`). Nothing in the portal imports it yet. When the screens do, run `next build`; if the bundler complains, add both to `serverExternalPackages` in `apps/portal/next.config.ts`. I did not touch that file: it carries your uncommitted video work.
- **Sheet upload size.** The sheet comes through a Server Action (limit 5 MB in the service). If the portal's `serverActions.bodySizeLimit` is lower, the upload fails before the action runs; check it when the screen is built.
- Real R2, private-bucket CORS and `video-sniff.ts` are unchanged from `phase_3_status.md`.

## Not built

The screens (`/admin/imports`, the `ROUTE_RULES` entry and sidebar item, the dry-run preview reusing the real gallery components), the browser uploader (multipart, resume, folder or ZIP matching with `matchMediaFiles`), the cleanup cron for abandoned staging objects (lock 2025), `docs/ops/imports.md`.

## Update (Phase 5)

The two "open before the screens" items are settled: the portal's production build passes with `exceljs` in a server chunk only and `sharp` traced into the standalone output, so `next.config.ts` needed no change; and `serverActions.bodySizeLimit` is already 11 MB. See `phase_5_status.md`.
