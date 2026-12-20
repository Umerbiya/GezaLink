# Agent inventory import, Phase 3: the media pipeline and the commit run (server side)

Status: **done and tested against the local scratch database, an in-memory bucket and real `sharp`. Nothing deployed, nothing applied to a shared or production database, `v2_imports` still OFF, nothing committed. No route, Server Action or screen calls any of it yet.** Real R2 is untested (see the gate below).

## What was added

| Where | What |
|---|---|
| `packages/api/src/modules/imports/storage-port.ts` | `ImportStorage`: what the import needs from object storage (single presigned PUT, multipart create / sign part / `ListParts` / complete / abort, head, get, copy to final, remove) and `ImportMediaDeps` (storage plus an injected image decoder) |
| `.../upload.ts` | per-file steps: `startImportUpload`, `signImportParts`, `completeImportUpload`, `abortImportUpload`, `verifyImportMedia`, `attachImportMediaFile`, `discardImportMediaFile` |
| `.../commit.ts` | `runImportCommit(run, actor, deps, batchId, { budget })`: commits each row's listing, attaches each verified file, finishes the batch; resumable |
| `.../r2-storage.ts` | the R2 implementation (own S3 clients from the same `R2_*` variables; a key decides its bucket; `imports/` is private and never falls back to the public bucket) |
| `apps/api/src/imports/deps.ts` | production wiring: R2 plus `sharp` (`inspectImage`, built on the listing photo job's own `analyzeImage`, so an imported photo and a typed one are hashed the same way) |
| migration `20261229100000_v2_imports` (amended; applied nowhere but scratch) | `_import_media_get` (admin-only read of one staged file, including its multipart `upload_id`, which never goes to a browser); `_import_media_discard` now also works while a batch is `committing`, so the commit run can discard a file its listing refused |

`packages/api/package.json` gained the exports `modules/imports/{r2-storage,storage-port,upload,commit}` (with `sheet` from Phase 2).

## How a file moves

1. **declare + upload plan** (`startImportUpload`): the same name and size is the same row. A photo, or a video of one part (8 MiB) or less, gets a single presigned PUT. A larger video gets a multipart upload: a new one, or the existing one with the parts the bucket already holds (`ListParts`), so a dropped connection resumes. An upload that expired is replaced.
2. **sign parts** (`signImportParts`): URLs only for part numbers in range, minted on demand (a URL is never kept after it expires).
3. **close** (`completeImportUpload`): multipart completes from the **bucket's** part list, never the browser's ETags; a missing or short part is reported by number; a missing object or a size that differs from the declared one is not accepted (the browser retries, the PUT overwrites). The size recorded is the bucket's (a HEAD).
4. **verify** (`verifyImportMedia`): SHA-256 of the stored bytes; a photo is decoded (`not_an_image`, `image_type_mismatch` when the real format is not the extension's, so a PNG renamed `.jpg` or an SVG is refused; then size, perceptual hash, blankness); a video's container comes from its first bytes, never its name (`not_a_video`, `video_container_mismatch`); the same bytes twice in a row is `duplicate_media`. Repeating it returns the recorded result.
5. **attach** (`attachImportMediaFile`, after the listing exists): copy staging to the final key (derived from ids, so a retried copy overwrites), then the door. A door refusal removes the copy it made, so a refused attach leaves no public object. Repeating returns the same listing photo.
6. **discard** (`discardImportMediaFile`): the row first, then the staged object and any open multipart. An attached file cannot be discarded.

## The commit run

`runImportCommit` needs a `committing` batch. Each row's listing is committed in **its own transaction** before any of its files is touched; then each verified file of a committed row is attached; then the batch is finished if nothing is left. `budget` (default 200 units) bounds one call and `more: true` says to call again; a call after a crash or a timeout skips whatever is done. A row the commit refuses is reported with its code and stays retryable; a review-required row stays for an Admin's decision; a file the listing will not take (it was submitted meanwhile, the limit, the same bytes already there) is **discarded and reported** in `media_dropped`, and an unexpected failure (storage down) is thrown so the next call retries it instead of recording a refusal.

## Tests

- `@Gezalink/api`: 139 files, 4230 tests passed, 9 skipped. New: `pipeline.db.test.ts` (11: single and multipart upload, resume, expiry, every rejection code, discard and abort, a refused attach, the whole commit run, resuming with budget 1, a dropped file, failed and review rows) and `r2-storage.test.ts` (3: routing and signing offline), plus one more access check in `imports.db.test.ts` (77 tests in the module).
- `apps/api`: `import-media-deps.test.ts` (4, real `sharp`): format, the shared hash, SVG and truncated files refused. One existing test fails there, `generated-freshness.test.ts` "leaves no uncommitted change in a generated file", because `openapi.json` and `contracts.generated.ts` already carry your uncommitted changes; the content-staleness tests next to it pass.
- ESLint clean on `modules/imports`; no `tsc` error in the new code; legacy sweep: no new hits.

## Gates still open

- **Real R2 has not been exercised by this code.** `infra/scripts/r2-import-spike.mjs` on a staging bucket pair (token scope, multipart, CORS) is yours to run before the browser uploader merges, and the private bucket needs CORS for the portal origin (PUT, GET, HEAD; `Content-Type`).
- `upload.ts` imports `storage/video-sniff.ts`, which is your uncommitted video work: the import must not merge before it, as before.

## Not built

The admin Server Actions and routes that call these functions (and bind `run` to `withUser` for the Admin), the dry-run screen, the browser uploader, the cleanup cron for abandoned staging objects (lock 2025), the `/admin/imports` route rule and sidebar entry, `docs/ops/imports.md`.

> Update (Phase 4): the pipeline functions take `run` (one short transaction per step) instead of a `tx`; see `phase_4_status.md`.
