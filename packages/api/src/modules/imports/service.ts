/**
 * `imports` — the Admin's import service (agent inventory import, Phase 1).
 *
 * Every function: `assertCan(actor, 'import.manage')` (Admin only, a `write` key, so a suspended Admin keeps nothing), then the release flag
 * `v2_imports`, then ONE SQL door of migration `20261229100000_v2_imports`. The doors check the role again and own every invariant (the
 * owner's eligibility, the draft-only rule, the limits, idempotency); this layer only turns a refusal into a `DomainError` and gives the
 * result a type. Nothing here writes a table, and nothing here submits, bills or publishes a listing.
 *
 * Refusals (bare codes): `feature_disabled`, `forbidden`, `account_suspended`, `import_batch_not_found`, `import_batch_not_draft`,
 * `import_batch_not_committing`, `import_batch_not_committed`, `import_nothing_to_commit`, `import_media_pending`, `import_rows_pending`,
 * `import_too_many_rows`, `import_row_not_found`, `import_row_not_reviewable`, `import_row_cannot_apply`, `import_row_not_committed`,
 * `import_media_not_found`, `import_media_wrong_state`, `import_media_name_taken`, `import_media_attached`, `unsupported_media_type`,
 * `file_too_large`, `too_many_photos`, `too_many_videos`, `video_exists`, `listing_not_editable`, `owner_not_found`, `owner_is_staff`,
 * `owner_not_active`, `owner_not_agency`, `source_kind_unsupported`, `invalid_input`.
 */

import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { assertImportsOpen, door } from './plumbing';
import type { ImportBatchStatus, ImportMediaState, ImportMediaType, ImportOutcome, ImportRowState } from './rules';

export interface ImportCounts {
  rows: Partial<Record<ImportOutcome, number>>;
  committed: number;
  media: Partial<Record<ImportMediaState, number>>;
}

export interface ImportBatchSummary {
  id: string;
  owner_id: string;
  owner_name: string;
  business_name: string | null;
  status: ImportBatchStatus;
  label: string | null;
  file_name: string | null;
  created_by: string;
  created_at: string;
  confirmed_at: string | null;
  committed_at: string | null;
  rolled_back_at: string | null;
  counts: ImportCounts;
}

export interface ImportBatchDetail {
  id: string;
  owner_id: string;
  owner_name: string;
  business_name: string | null;
  source_kind: string;
  origin: string;
  status: ImportBatchStatus;
  label: string | null;
  file_name: string | null;
  sheet_sha256: string | null;
  created_by: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  committed_at: string | null;
  cancelled_at: string | null;
  rolled_back_at: string | null;
  rollback_summary: { archived: number; kept_not_draft: number; kept_edited: number } | null;
  note: string | null;
  created_at: string;
  owner_eligible: boolean;
  owner_ineligible_reason: string | null;
  counts: ImportCounts;
}

export interface ImportRowMedia {
  id: string;
  kind: 'image' | 'video';
  file_name: string;
  position: number;
  is_cover: boolean;
  state: ImportMediaState;
  staging_key: string;
  size_bytes: number | null;
  width: number | null;
  height: number | null;
  error_code: string | null;
  final_key: string | null;
}

export interface ImportRowView {
  id: string;
  row_number: number;
  external_ref: string;
  outcome: ImportOutcome | null;
  plan_reason: string | null;
  state: ImportRowState;
  error_code: string | null;
  error_detail: string | null;
  errors: unknown[];
  warnings: unknown[];
  content: Record<string, unknown>;
  listing_id: string | null;
  plan_listing_id: string | null;
  decision: 'apply' | 'skip' | null;
  media: ImportRowMedia[];
}

/** One element of `saveImportRows`: what the sheet parse produced for one row. */
export interface ImportRowInput {
  row_number: number;
  external_ref: string;
  /** The listing and metadata columns, plus `i18n` (the English and Amharic text apart). */
  content: Record<string, unknown>;
  /** SHA-256 (hex) of the normalized content; what "unchanged" is decided from. */
  content_hash: string;
  errors?: unknown[];
  warnings?: unknown[];
}

const iso = (d: Date | string | null): string | null => (d === null ? null : new Date(d).toISOString());

/** The gate every function passes: the matrix key, then the release flag. */
async function open(tx: Tx, actor: Actor): Promise<void> {
  assertCan(actor, 'import.manage');
  await assertImportsOpen(tx, actor);
}

// ---------------------------------------------------------------------------------------------
// batches
// ---------------------------------------------------------------------------------------------

export async function createImportBatch(
  tx: Tx,
  actor: Actor,
  input: { owner_id: string; label?: string | null; file_name?: string | null; sheet_sha256?: string | null },
): Promise<{ id: string }> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<{ id: string }[]>`
      SELECT public._import_create_batch(${input.owner_id}::uuid, ${input.label ?? null}, ${input.file_name ?? null}, ${input.sheet_sha256 ?? null}) AS id`,
  );
  return { id: rows[0]!.id };
}

export async function listImportBatches(
  tx: Tx,
  actor: Actor,
  input: { owner_id?: string; status?: ImportBatchStatus; limit?: number; offset?: number } = {},
): Promise<{ items: ImportBatchSummary[]; total: number }> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<(Omit<ImportBatchSummary, 'created_at' | 'confirmed_at' | 'committed_at' | 'rolled_back_at'> & {
      created_at: Date; confirmed_at: Date | null; committed_at: Date | null; rolled_back_at: Date | null; total_count: bigint;
    })[]>`
      SELECT * FROM public._import_batches_search(${input.owner_id ?? null}::uuid, ${input.status ?? null}, ${input.limit ?? 25}::integer, ${input.offset ?? 0}::integer)`,
  );
  return {
    items: rows.map(({ total_count: _total, ...r }) => ({
      ...r,
      created_at: iso(r.created_at)!,
      confirmed_at: iso(r.confirmed_at),
      committed_at: iso(r.committed_at),
      rolled_back_at: iso(r.rolled_back_at),
    })),
    total: Number(rows[0]?.total_count ?? 0),
  };
}

export interface ImportAgencyHit {
  profile_id: string;
  full_name: string | null;
  business_name: string;
  slug: string;
  status: string;
  /** NULL when an import may write for this account; otherwise the code the batch door would refuse with. */
  ineligible_reason: string | null;
  import_batches: number;
}

/** The picker: agency accounts by business name, person name, slug or exact id. An account that cannot be imported for is listed last, with its reason. */
export async function searchImportAgencies(tx: Tx, actor: Actor, input: { q?: string | null; limit?: number } = {}): Promise<ImportAgencyHit[]> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<(Omit<ImportAgencyHit, 'import_batches'> & { import_batches: bigint })[]>`
      SELECT * FROM public._import_agencies_search(${input.q ?? null}, ${input.limit ?? 10}::integer)`,
  );
  return rows.map((r) => ({ ...r, import_batches: Number(r.import_batches) }));
}

export async function getImportBatch(tx: Tx, actor: Actor, batchId: string): Promise<ImportBatchDetail> {
  await open(tx, actor);
  const rows = await door(tx, () => tx.$queryRaw<{ d: ImportBatchDetail }[]>`SELECT public._import_batch_detail(${batchId}::uuid) AS d`);
  return rows[0]!.d;
}

/** Confirm (`committing`), cancel (`cancelled`), finish (`committed`) and retry (back to `committing`). A repeat is not an error. */
export async function moveImportBatch(
  tx: Tx,
  actor: Actor,
  input: { batch_id: string; to: 'committing' | 'committed' | 'cancelled'; note?: string | null },
): Promise<{ status: ImportBatchStatus; changed: boolean }> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<{ r: { status: ImportBatchStatus; changed: boolean } }[]>`
      SELECT public._import_move_batch(${input.batch_id}::uuid, ${input.to}::"ImportBatchStatus", ${input.note ?? null}) AS r`,
  );
  return rows[0]!.r;
}

export async function rollbackImportBatch(
  tx: Tx,
  actor: Actor,
  input: { batch_id: string; note?: string | null },
): Promise<{ archived: number; kept_not_draft: number; kept_edited: number }> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<{ r: { archived: number; kept_not_draft: number; kept_edited: number } }[]>`
      SELECT public._import_rollback_batch(${input.batch_id}::uuid, ${input.note ?? null}) AS r`,
  );
  return rows[0]!.r;
}

// ---------------------------------------------------------------------------------------------
// rows
// ---------------------------------------------------------------------------------------------

/** The dry run: stores the parsed rows in a DRAFT batch and classifies each. Returns the batch's counts. */
export async function saveImportRows(
  tx: Tx,
  actor: Actor,
  input: { batch_id: string; rows: ImportRowInput[]; replace?: boolean },
): Promise<ImportCounts> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<{ c: ImportCounts }[]>`
      SELECT public._import_save_rows(${input.batch_id}::uuid, ${JSON.stringify(input.rows)}::jsonb, ${input.replace ?? false}) AS c`,
  );
  return rows[0]!.c;
}

export async function listImportRows(
  tx: Tx,
  actor: Actor,
  input: { batch_id: string; outcome?: ImportOutcome; limit?: number; offset?: number },
): Promise<{ items: ImportRowView[]; total: number }> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<(Omit<ImportRowView, 'media'> & { media: ImportRowMedia[]; total_count: bigint })[]>`
      SELECT * FROM public._import_rows_page(${input.batch_id}::uuid, ${input.outcome ?? null}, ${input.limit ?? 50}::integer, ${input.offset ?? 0}::integer)`,
  );
  return { items: rows.map(({ total_count: _total, ...r }) => r), total: Number(rows[0]?.total_count ?? 0) };
}

export async function decideImportRow(
  tx: Tx,
  actor: Actor,
  input: { row_id: string; decision: 'apply' | 'skip'; note?: string | null },
): Promise<{ decision: 'apply' | 'skip' }> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<{ r: { decision: 'apply' | 'skip' } }[]>`SELECT public._import_decide_row(${input.row_id}::uuid, ${input.decision}, ${input.note ?? null}) AS r`,
  );
  return rows[0]!.r;
}

export interface CommitRowResult {
  outcome: ImportOutcome;
  listing_id: string | null;
  repeated?: boolean;
  code?: string;
  reason?: string;
}

/** Commits one row of a `committing` batch. Idempotent on the row id. An expected refusal comes back as `outcome: 'failed'` with a `code`. */
export async function commitImportRow(tx: Tx, actor: Actor, rowId: string): Promise<CommitRowResult> {
  await open(tx, actor);
  const rows = await door(tx, () => tx.$queryRaw<{ r: CommitRowResult }[]>`SELECT public._import_commit_row(${rowId}::uuid) AS r`);
  return rows[0]!.r;
}

/** Records a failure the caller caught (the row stays retryable). */
export async function failImportRow(tx: Tx, actor: Actor, input: { row_id: string; code: string; detail?: string | null }): Promise<void> {
  await open(tx, actor);
  await door(tx, () => tx.$executeRaw`SELECT public._import_fail_row(${input.row_id}::uuid, ${input.code}, ${input.detail ?? null})`);
}

// ---------------------------------------------------------------------------------------------
// media
// ---------------------------------------------------------------------------------------------

export async function declareImportMedia(
  tx: Tx,
  actor: Actor,
  input: { row_id: string; content_type: ImportMediaType; file_name: string; size_bytes: number; position?: number | null; is_cover?: boolean },
): Promise<{ media_id: string; staging_key: string; state: ImportMediaState; existing: boolean }> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<{ o_media: string; o_staging_key: string; o_state: ImportMediaState; o_existing: boolean }[]>`
      SELECT * FROM public._import_media_declare(${input.row_id}::uuid, ${input.content_type}, ${input.file_name}, ${input.size_bytes}::bigint,
                                                 ${input.position ?? null}::integer, ${input.is_cover ?? false})`,
  );
  const r = rows[0]!;
  return { media_id: r.o_media, staging_key: r.o_staging_key, state: r.o_state, existing: r.o_existing };
}

export async function setImportMediaUploadId(tx: Tx, actor: Actor, input: { media_id: string; upload_id: string | null }): Promise<void> {
  await open(tx, actor);
  await door(tx, () => tx.$executeRaw`SELECT public._import_media_set_upload_id(${input.media_id}::uuid, ${input.upload_id})`);
}

/** `size_bytes` is what the bucket holds (a HEAD), never what the browser says. Returns `uploaded`, or `rejected` for a file over its limit. */
export async function markImportMediaUploaded(tx: Tx, actor: Actor, input: { media_id: string; size_bytes: number }): Promise<'uploaded' | 'rejected'> {
  await open(tx, actor);
  const rows = await door(tx, () => tx.$queryRaw<{ s: 'uploaded' | 'rejected' }[]>`SELECT public._import_media_mark_uploaded(${input.media_id}::uuid, ${input.size_bytes}::bigint) AS s`);
  return rows[0]!.s;
}

export interface MediaVerification {
  media_id: string;
  sha256: string;
  size_bytes: number;
  phash?: string | null;
  width?: number | null;
  height?: number | null;
  is_blank?: boolean | null;
  container?: 'mp4' | 'webm' | null;
  /** A failed verification: the media is `rejected` with this code. */
  error?: string | null;
}

export async function recordImportMediaVerification(tx: Tx, actor: Actor, v: MediaVerification): Promise<'verified' | 'rejected'> {
  await open(tx, actor);
  const rows = await door(
    tx,
    () => tx.$queryRaw<{ s: 'verified' | 'rejected' }[]>`
      SELECT public._import_media_record_verification(${v.media_id}::uuid, ${v.sha256}, ${v.size_bytes}::bigint, ${v.phash ?? null}, ${v.width ?? null}::integer,
                                                      ${v.height ?? null}::integer, ${v.is_blank ?? null}, ${v.container ?? null}, ${v.error ?? null}) AS s`,
  );
  return rows[0]!.s;
}

export async function discardImportMedia(tx: Tx, actor: Actor, mediaId: string): Promise<void> {
  await open(tx, actor);
  await door(tx, () => tx.$executeRaw`SELECT public._import_media_discard(${mediaId}::uuid)`);
}

/** The key to copy a verified file to before `attachImportMedia` (derived from ids only, so a retried copy overwrites the same object). */
export async function getImportMediaFinalKey(tx: Tx, actor: Actor, mediaId: string): Promise<string> {
  await open(tx, actor);
  const rows = await door(tx, () => tx.$queryRaw<{ k: string }[]>`SELECT public._import_media_final_key(${mediaId}::uuid) AS k`);
  return rows[0]!.k;
}

export async function attachImportMedia(tx: Tx, actor: Actor, mediaId: string): Promise<{ listing_media_id: string }> {
  await open(tx, actor);
  const rows = await door(tx, () => tx.$queryRaw<{ id: string }[]>`SELECT public._import_attach_media(${mediaId}::uuid) AS id`);
  return { listing_media_id: rows[0]!.id };
}

/** One staged file's facts for the upload and verification code. `upload_id` is for the server only: never send it to a browser. */
export interface ImportMediaFacts {
  id: string;
  batch_id: string;
  row_id: string;
  kind: 'image' | 'video';
  state: ImportMediaState;
  file_name: string;
  ext: string;
  content_type: ImportMediaType;
  staging_key: string;
  declared_bytes: number;
  upload_id: string | null;
  size_bytes: number | null;
  sha256: string | null;
  error_code: string | null;
  final_key: string | null;
  listing_id: string | null;
  batch_status: ImportBatchStatus;
}

export async function getImportMedia(tx: Tx, actor: Actor, mediaId: string): Promise<ImportMediaFacts> {
  await open(tx, actor);
  const rows = await door(tx, () => tx.$queryRaw<{ m: ImportMediaFacts }[]>`SELECT public._import_media_get(${mediaId}::uuid) AS m`);
  return rows[0]!.m;
}
