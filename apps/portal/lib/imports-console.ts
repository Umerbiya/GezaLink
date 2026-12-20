/**
 * The agent-import screens' pure rules (flag `v2_imports`): words for the six outcomes, the batch states and the refusals, which controls a batch
 * in a given state offers, and what a staged row says about itself. No React and no server code, so a client component can import it and
 * `imports-console.test.ts` can pin it. The staff console is English only, like the other admin screens.
 *
 * The types are restated (not imported from `@Gezalink/api/modules/imports`) because a client component must not pull in a module's index.
 */

import type { Tone } from '@/lib/finance';

export type BatchStatus = 'draft' | 'committing' | 'committed' | 'cancelled' | 'rolled_back';
export type RowOutcome = 'new' | 'updated' | 'unchanged' | 'skipped' | 'review_required' | 'failed';

export const OUTCOMES: readonly RowOutcome[] = ['new', 'updated', 'unchanged', 'review_required', 'skipped', 'failed'];

export const OUTCOME_LABEL: Record<RowOutcome, string> = {
  new: 'New',
  updated: 'Updated',
  unchanged: 'Unchanged',
  skipped: 'Skipped',
  review_required: 'Needs a decision',
  failed: 'Failed',
};

export const OUTCOME_TONE: Record<RowOutcome, Tone> = {
  new: 'success',
  updated: 'info',
  unchanged: 'neutral',
  skipped: 'neutral',
  review_required: 'warning',
  failed: 'danger',
};

export const OUTCOME_HELP: Record<RowOutcome, string> = {
  new: 'A listing that does not exist yet. It is created as a draft owned by the agency.',
  updated: 'The agency already has this listing from an earlier import and nobody has touched it since. The sheet’s values replace the draft’s.',
  unchanged: 'The listing already holds exactly these values. Nothing is written.',
  skipped: 'Left out on purpose. Nothing is written.',
  review_required: 'The listing exists but is not an untouched draft. It is never overwritten without a decision.',
  failed: 'The row cannot be imported as it stands. Fix the sheet and upload it again.',
};

export const BATCH_STATUS_LABEL: Record<BatchStatus, string> = {
  draft: 'Draft',
  committing: 'Importing',
  committed: 'Imported',
  cancelled: 'Cancelled',
  rolled_back: 'Rolled back',
};

export const BATCH_STATUS_TONE: Record<BatchStatus, Tone> = {
  draft: 'info',
  committing: 'warning',
  committed: 'success',
  cancelled: 'neutral',
  rolled_back: 'neutral',
};

/** Why a row needs a decision, in words. Only the first can be applied; the others can only be skipped. */
export const REVIEW_REASON_LABEL: Record<string, string> = {
  edited_since_import: 'The agency edited this listing after the last import.',
  listing_not_editable: 'The listing is no longer a draft (it was submitted or is live).',
  listing_closed: 'The listing is closed (rented, sold, expired or removed).',
};

export function reviewReasonText(reason: string | null | undefined): string {
  if (!reason) return 'Needs a decision.';
  return REVIEW_REASON_LABEL[reason] ?? 'Needs a decision.';
}

/** Whether the Admin may choose "apply" for a review-required row (the same rule as the service: only an edit by the agency can be overwritten). */
export function canApply(reason: string | null | undefined): boolean {
  return reason === 'edited_since_import';
}

/** The bare code a refusal carries (`message` on a service refusal), in words. A code with no entry is shown as a generic failure, never as the code. */
const ERROR_COPY: Record<string, string> = {
  feature_disabled: 'Agent imports are switched off. An Admin turns them on with the v2_imports flag.',
  import_batch_not_draft: 'This import is no longer a draft, so it cannot be changed.',
  import_batch_not_found: 'That import no longer exists.',
  import_batch_not_committing: 'This import is not running.',
  import_batch_not_committed: 'Only an import that has finished can be rolled back.',
  import_row_not_found: 'That row no longer exists.',
  import_row_committed: 'That row has already been imported.',
  import_row_not_reviewable: 'That row does not need a decision.',
  import_row_cannot_apply: 'That listing cannot be overwritten. It can only be skipped.',
  import_nothing_to_commit: 'There is nothing to import. No row is new or updated.',
  import_media_pending: 'Some photos or videos have not finished uploading, or were rejected. Finish or discard them first.',
  import_too_many_rows: 'The sheet has too many rows. Split it into smaller sheets.',
  owner_not_found: 'That account no longer exists.',
  owner_is_staff: 'Nothing can be imported for a staff account.',
  owner_not_active: 'That account is not active, so nothing can be imported for it.',
  owner_not_agency: 'That account is not an agency account.',
  account_suspended: 'That account is suspended.',
  invalid_input: 'Choose a file first.',
  empty_file: 'That file is empty.',
  file_too_large: 'That file is too large. A sheet is at most 5 MB.',
  FORBIDDEN: 'Only an Admin can use agent imports.',
  UNAUTHENTICATED: 'Your session has ended. Sign in again.',
  NOT_FOUND: 'That import no longer exists.',
};

export function importErrorText(error: { code: string; message: string } | null | undefined): string {
  if (!error) return 'Something went wrong. Try again.';
  return ERROR_COPY[error.message] ?? ERROR_COPY[error.code] ?? 'That could not be done. Try again in a moment.';
}

/** True for the refusal every action returns while the release flag is off. */
export function isFeatureOff(error: { code: string; message: string } | null | undefined): boolean {
  return error?.message === 'feature_disabled';
}

export interface BatchControls {
  /** The sheet can be (re)uploaded and rows decided. */
  canEditSheet: boolean;
  /** "Import now" is offered: at least one row is new or updated (the door's own rule). */
  canCommit: boolean;
  /** "Continue the import" is offered (an earlier run stopped part-way). */
  canResume: boolean;
  canCancel: boolean;
  canRollback: boolean;
}

const writableRows = (rows: Partial<Record<RowOutcome, number>>) => (rows.new ?? 0) + (rows.updated ?? 0);

/** What a batch in `status`, with these counts, offers the Admin. The doors decide again; this only decides which buttons are drawn. */
export function batchControls(status: BatchStatus, counts: { rows: Partial<Record<RowOutcome, number>>; committed: number }): BatchControls {
  return {
    canEditSheet: status === 'draft',
    canCommit: status === 'draft' && writableRows(counts.rows) > 0,
    canResume: status === 'committing',
    canCancel: status === 'draft',
    canRollback: status === 'committed' && counts.committed > 0,
  };
}

/** Why "Import now" is not offered, for a draft batch; null when it is (or the batch is not a draft). */
export function commitBlocker(status: BatchStatus, counts: { rows: Partial<Record<RowOutcome, number>> }): string | null {
  if (status !== 'draft') return null;
  const total = Object.values(counts.rows).reduce((a, b) => a + (b ?? 0), 0);
  if (total === 0) return 'Upload a sheet to see what would be imported.';
  if (writableRows(counts.rows) === 0) return 'No row is new or updated, so there is nothing to import.';
  return null;
}

/** What the import will leave out, said before the Admin confirms: rows that failed and rows still waiting for a decision. */
export function leftOutNotice(counts: { rows: Partial<Record<RowOutcome, number>> }): string | null {
  const failed = counts.rows.failed ?? 0;
  const waiting = counts.rows.review_required ?? 0;
  const parts: string[] = [];
  if (failed > 0) parts.push(`${failed} failed row${failed === 1 ? '' : 's'}`);
  if (waiting > 0) parts.push(`${waiting} row${waiting === 1 ? '' : 's'} waiting for a decision`);
  if (parts.length === 0) return null;
  return `Not imported: ${parts.join(' and ')}. They stay as they are, and a later sheet can fix them.`;
}

export interface RowPreview {
  title_en: string | null;
  title_am: string | null;
  summary: string;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** The line a row shows in the dry-run table: both titles (kept apart, as the sheet gave them) and a short facts line. */
export function previewRow(content: Record<string, unknown>): RowPreview {
  const i18n = (content.i18n ?? {}) as { title?: { en?: unknown; am?: unknown } };
  const facts: string[] = [];
  const purpose = str(content.purpose);
  const type = str(content.property_type);
  if (type) facts.push(type.replace(/_/g, ' '));
  if (purpose) facts.push(`for ${purpose}`);
  if (typeof content.price === 'number') facts.push(`${new Intl.NumberFormat('en-US').format(content.price)} ETB${purpose === 'rent' ? ' / month' : ''}`);
  if (typeof content.bedrooms === 'number') facts.push(`${content.bedrooms} bed`);
  if (typeof content.area_sqm === 'number') facts.push(`${content.area_sqm} m²`);
  const place = str(content.neighborhood);
  if (place) facts.push(place);
  return { title_en: str(i18n.title?.en), title_am: str(i18n.title?.am), summary: facts.join(' · ') };
}

/** One problem the parser attached to a row or the sheet, as the SQL `jsonb` holds it. */
export interface RowProblem {
  field?: string;
  code?: string;
  message?: string;
}

export function problemText(p: unknown): string {
  const x = (p ?? {}) as RowProblem;
  const where = x.field ? `${x.field}: ` : '';
  return `${where}${x.message ?? x.code ?? 'Problem'}`;
}

/** How many rows a page of the dry-run table shows. */
export const ROWS_PAGE_SIZE = 50;

export function parseOutcome(value: string | string[] | undefined): RowOutcome | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return OUTCOMES.find((o) => o === v);
}
