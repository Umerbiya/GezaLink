'use server';

/**
 * `imports` — Server Action wrappers for the Admin's import screens (agent inventory import; flag `v2_imports`, OFF).
 *
 * Each action runs a service as the signed-in Admin and returns a `ServerActionResult`; a refusal is `FORBIDDEN` (the matrix), `NOT_FOUND`, or
 * `CONFLICT` with the bare code in `message` (`feature_disabled`, `import_batch_not_draft`, `owner_not_agency`, ...). **Every service asks
 * `assertCan(actor, 'import.manage')` and then the flag before it does anything**, and the SQL doors ask again.
 *
 * **The browser sends the media to the bucket itself** (presigned PUT, or multipart parts), so a file never passes through here: the upload
 * actions only declare a file, sign URLs, close an upload and verify what landed. Those steps talk to the bucket between short transactions
 * (`bindSessionRun`), never inside one. The sheet does come through here (`FormData`, at most `IMPORT_LIMITS.maxSheetBytes`): it is small and
 * the server is what parses it.
 *
 * **Bundling.** `exceljs` (the sheet) and `sharp` (verification) are server-only native or large dependencies. Nothing in the portal imports
 * this file yet; the screens that do must keep both out of the client bundle, and add them to `serverExternalPackages` if the production build
 * asks (see `docs/imports/phase_4_status.md`).
 */

import { revalidatePath } from 'next/cache';

import { IMPORT_LIMITS } from '@Gezalink/core-sdk/imports';

import { domainFailure } from '../../core/errors';
import { appError, type ServerActionResult } from '../../errors';
import { runAsSessionActor } from '../../session-actor';
import { runImportCommit } from './commit';
import type { CommitProgress } from './commit';
import { importMediaDeps } from './runtime';
import { bindSessionRun, type SessionRun } from './session-run';
import type { ImportBatchStatus, ImportMediaType, ImportOutcome } from './rules';
import {
  createImportBatch,
  decideImportRow,
  getImportBatch,
  listImportBatches,
  listImportRows,
  moveImportBatch,
  rollbackImportBatch,
  searchImportAgencies,
} from './service';
import { exportTemplate, stageSheet } from './sheet';
import { abortImportUpload, completeImportUpload, discardImportMediaFile, signImportParts, startImportUpload, verifyImportMedia } from './upload';

const refresh = (batchId?: string) => {
  revalidatePath('/admin/imports');
  if (batchId) revalidatePath(`/admin/imports/${batchId}`);
};

/** Runs `fn` as the signed-in caller with one transaction per step (the bucket is touched between them); never throws. */
async function asSessionRun<T>(context: string, fn: (s: SessionRun) => Promise<T>): Promise<ServerActionResult<T>> {
  try {
    const s = await bindSessionRun();
    if (!s) return { data: null, error: appError('UNAUTHENTICATED', 'You are not signed in.') };
    return { data: await fn(s), error: null };
  } catch (e) {
    return domainFailure(e, context);
  }
}

// ---------------------------------------------------------------------------------------------
// the picker, the batches, the rows
// ---------------------------------------------------------------------------------------------

export async function searchImportAgenciesAction(input: { q?: string | null; limit?: number } = {}) {
  return runAsSessionActor('searchImportAgencies', (tx, actor) => searchImportAgencies(tx, actor, input));
}

export async function createImportBatchAction(input: { owner_id: string; label?: string | null }) {
  const result = await runAsSessionActor('createImportBatch', (tx, actor) => createImportBatch(tx, actor, input));
  if (!result.error) refresh();
  return result;
}

export async function listImportBatchesAction(input: { owner_id?: string; status?: ImportBatchStatus; limit?: number; offset?: number } = {}) {
  return runAsSessionActor('listImportBatches', (tx, actor) => listImportBatches(tx, actor, input));
}

export async function getImportBatchAction(batchId: string) {
  return runAsSessionActor('getImportBatch', (tx, actor) => getImportBatch(tx, actor, batchId));
}

export async function listImportRowsAction(input: { batch_id: string; outcome?: ImportOutcome; limit?: number; offset?: number }) {
  return runAsSessionActor('listImportRows', (tx, actor) => listImportRows(tx, actor, input));
}

export async function decideImportRowAction(input: { batch_id: string; row_id: string; decision: 'apply' | 'skip'; note?: string | null }) {
  const { batch_id, ...rest } = input;
  const result = await runAsSessionActor('decideImportRow', (tx, actor) => decideImportRow(tx, actor, rest));
  if (!result.error) refresh(batch_id);
  return result;
}

// ---------------------------------------------------------------------------------------------
// the sheet
// ---------------------------------------------------------------------------------------------

/** The .xlsx template, as base64 (a Server Action returns data, not a file). */
export async function downloadImportTemplateAction(): Promise<ServerActionResult<{ file_name: string; base64: string }>> {
  const result = await runAsSessionActor('exportTemplate', (tx, actor) => exportTemplate(tx, actor));
  if (result.error) return result;
  return { data: { file_name: 'gezalink-import-template.xlsx', base64: result.data.toString('base64') }, error: null };
}

/**
 * Reads the uploaded sheet and saves its rows into the draft batch (the dry run; nothing is written to any listing). `FormData`: `batch_id`,
 * `file`, and `replace` (default true: the new sheet replaces the batch's rows).
 */
export async function uploadImportSheetAction(formData: FormData) {
  const batchId = formData.get('batch_id');
  const file = formData.get('file');
  if (typeof batchId !== 'string' || !(file instanceof File)) return { data: null, error: appError('VALIDATION_ERROR', 'invalid_input') } as ServerActionResult<never>;
  if (file.size === 0) return { data: null, error: appError('VALIDATION_ERROR', 'empty_file') } as ServerActionResult<never>;
  if (file.size > IMPORT_LIMITS.maxSheetBytes) return { data: null, error: appError('VALIDATION_ERROR', 'file_too_large') } as ServerActionResult<never>;
  const replace = formData.get('replace') !== 'false';
  const bytes = Buffer.from(await file.arrayBuffer());
  const result = await runAsSessionActor('stageSheet', (tx, actor) => stageSheet(tx, actor, { batch_id: batchId, file: bytes, replace }));
  if (!result.error) refresh(batchId);
  return result;
}

// ---------------------------------------------------------------------------------------------
// the media (the browser uploads to the bucket itself)
// ---------------------------------------------------------------------------------------------

export async function startImportUploadAction(input: {
  row_id: string;
  content_type: ImportMediaType;
  file_name: string;
  size_bytes: number;
  position?: number | null;
  is_cover?: boolean;
}) {
  return asSessionRun('startImportUpload', (s) => startImportUpload(s.run, s.actor, importMediaDeps().storage, input));
}

export async function signImportPartsAction(input: { media_id: string; part_numbers: number[] }) {
  return asSessionRun('signImportParts', (s) => signImportParts(s.run, s.actor, importMediaDeps().storage, input));
}

export async function completeImportUploadAction(mediaId: string) {
  return asSessionRun('completeImportUpload', (s) => completeImportUpload(s.run, s.actor, importMediaDeps().storage, mediaId));
}

export async function abortImportUploadAction(mediaId: string) {
  return asSessionRun('abortImportUpload', (s) => abortImportUpload(s.run, s.actor, importMediaDeps().storage, mediaId));
}

export async function verifyImportMediaAction(mediaId: string) {
  return asSessionRun('verifyImportMedia', (s) => verifyImportMedia(s.run, s.actor, importMediaDeps(), mediaId));
}

export async function discardImportMediaAction(mediaId: string) {
  return asSessionRun('discardImportMedia', (s) => discardImportMediaFile(s.run, s.actor, importMediaDeps().storage, mediaId));
}

// ---------------------------------------------------------------------------------------------
// confirm, commit, cancel, roll back
// ---------------------------------------------------------------------------------------------

/** `committing` (confirm, or retry after a stop), `cancelled` (a draft only). `committed` is reached by the commit run, never asked for here. */
export async function moveImportBatchAction(input: { batch_id: string; to: 'committing' | 'cancelled'; note?: string | null }) {
  const result = await runAsSessionActor('moveImportBatch', (tx, actor) => moveImportBatch(tx, actor, input));
  if (!result.error) refresh(input.batch_id);
  return result;
}

/** One bounded step of the commit run; `more: true` says to call again. Safe to repeat after a crash or a timeout. */
export async function runImportCommitAction(input: { batch_id: string; budget?: number }): Promise<ServerActionResult<CommitProgress>> {
  const result = await asSessionRun('runImportCommit', (s) => runImportCommit(s.run, s.actor, importMediaDeps(), input.batch_id, { budget: input.budget }));
  if (!result.error) refresh(input.batch_id);
  return result;
}

export async function rollbackImportBatchAction(input: { batch_id: string; note?: string | null }) {
  const result = await runAsSessionActor('rollbackImportBatch', (tx, actor) => rollbackImportBatch(tx, actor, input));
  if (!result.error) refresh(input.batch_id);
  return result;
}
