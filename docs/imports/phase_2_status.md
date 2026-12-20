# Agent inventory import, Phase 2: the sheet template, the parser and the media matcher

Status: **done and tested on the local scratch database. Nothing deployed, nothing applied to a shared or production database, `v2_imports` still OFF, nothing committed.** No migration in this phase.

## What was added

| Where | What |
|---|---|
| `packages/core-sdk/src/imports/` (`@Gezalink/core-sdk/imports`) | pure and shared with the browser: `columns.ts` (the one column list: headers, aliases, notes), `parse.ts` (`parseSheetGrid`: cells in, `content` rows and per-cell problems out), `media-match.ts` (`matchMediaFiles`: which file belongs to which listing), `limits.ts` |
| `packages/api/src/modules/imports/sheet.ts` (`@Gezalink/api/modules/imports/sheet`, not in `index.ts`) | `buildTemplate`, `readSheet`, `prepareSheet` (a preview, saves nothing), `stageSheet` (parse, then the Phase 1 `_import_save_rows` door), `contentHash` |
| `packages/api/package.json` | the dependency `exceljs` and the `./modules/imports/sheet` export. `pnpm-lock.yaml` changed with it (pnpm also re-resolved some peer-dependency variants; the diff is larger than one package). The same file also carries your uncommitted `./storage/video-sniff` export line, which I did not touch |

## The sheet

- One Listings sheet, header in row 1, one listing per row. Headers are matched by name after folding case, spaces and dashes, with aliases (`Sub-City`, `Reference`, `Price (ETB)`); order does not matter; unknown columns are only noted.
- Required: `external_ref`, `purpose`, `property_type`, a title (`title_en` or `title_am`), `price`, `sub_city`. The template has Instructions, Example (kept off the Listings sheet so it can never be imported by accident) and Lookups sheets, drop-downs on the choice columns and a note on every header.
- **English and Amharic stay separate fields** (`title_en`, `title_am`, `description_en`, `description_am`) and are stored apart in `content.i18n`. The listing's own `title` / `description` get the **temporary combined text** (title = English, else Amharic; description = English, blank line, Amharic), as decided in Phase 0. This is a limitation, not the architecture.
- **A blank cell means "not in this sheet", never "clear this value"**: the key is left out, and the update door only writes the keys it is given.
- Values: numbers accept `45,000`, `ETB 45000`, `ብር 45000`; yes/no accept English and Amharic words; dates are ISO or real date cells (a day-first date is refused rather than guessed); purpose and type accept the words people use (`For Rent`, `Flat`, `ቪላ`). Bounds repeat SQL's, so a person is told which cell is wrong before anything is saved; SQL still has the last word.
- A row with no usable reference cannot be staged and is returned in `rejected`; blank rows are skipped; a missing required column, an empty sheet or more than 500 rows is `fatal` and saves nothing.
- Reading is bounded: 5 MB file, first sheet only, 502 rows, 60 columns, 20,000 characters a cell, and the zip signature is checked before the parser sees the file. (An .xlsx unpacks larger than it travels; this bounds what is read, not what exceljs decompresses first. Running this in the API behind the admin gate, with the 5 MB cap, is the mitigation; a stricter guard would be a later hardening.)
- The content hash is SHA-256 of canonical JSON (sorted keys), so the column order of a later sheet does not make a row "changed".

## The media matcher

One folder per `external_ref` anywhere in the tree (or a `<ref>_NN.jpg` prefix at the top), case-insensitive; natural order (2 before 10); a file called `cover`, `main` or `primary` is the cover (the first); one video; at most 20 photos; junk (`.DS_Store`, `__MACOSX`, `._*`, `Thumbs.db`) ignored silently; unsupported types, HEIC, empty and oversize files skipped with a reason; the same file name twice kept once. It sees only paths and sizes, so it runs in the browser before any upload, and SQL still enforces the same limits.

## Tests

- `core-sdk`: 413 passed (new: `parse.test.ts`, `media-match.test.ts`: 26 tests).
- `@Gezalink/api`: 137 files, 4216 tests passed, 9 skipped (new: `sheet.test.ts`, 9, the template round trip and the reader; `sheet.db.test.ts`, 5: xlsx to dry run to commit, unchanged, update, blank cells, replace, a fatal sheet, access and flag).
- ESLint clean on `modules/imports` and `core-sdk/src/imports`; no `tsc` error in the new code; legacy sweep: no new hits.

## Not built (next)

The dry-run screen and the upload/commit controls (Phase 3 and later), the browser uploader with multipart and resume, the media verify job (pHash, thumbnails, video container check), the commit job that copies staged media into place, history and cleanup (cron 2025), the `/admin/imports` route rule and sidebar entry, `docs/ops/imports.md`. The Server Action that receives the uploaded sheet is part of the screen phase (`actions.ts` is still empty). The staging R2 run of `r2-import-spike.mjs` is still yours to do before the browser uploader merges.
