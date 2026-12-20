/**
 * `imports` — status transitions.
 *
 * Three guarded status columns, all in `enforce` mode, and none with a TypeScript writer: the SQL doors (`_import_move_batch`,
 * `_import_commit_row`, `_import_fail_row`, `_import_media_*`, `_import_attach_media`, `_import_rollback_batch`) set the guard's flag around one
 * update each. What is here is the shape of the graphs, which `imports.db.test.ts` pins against `workflow_transitions` row for row.
 */

import type { ImportBatchStatus, ImportMediaState, ImportRowState } from './rules';

export const IMPORT_BATCH_EDGES: ReadonlyArray<readonly [ImportBatchStatus, ImportBatchStatus]> = [
  ['draft', 'committing'],
  ['draft', 'cancelled'],
  ['committing', 'committed'],
  ['committed', 'committing'],
  ['committed', 'rolled_back'],
];
export const IMPORT_BATCH_TERMINAL: readonly ImportBatchStatus[] = ['cancelled', 'rolled_back'];

export const IMPORT_ROW_EDGES: ReadonlyArray<readonly [ImportRowState, ImportRowState]> = [
  ['staged', 'committed'],
  ['staged', 'failed'],
  ['failed', 'committed'],
  ['failed', 'staged'],
];

export const IMPORT_MEDIA_EDGES: ReadonlyArray<readonly [ImportMediaState, ImportMediaState]> = [
  ['declared', 'uploaded'],
  ['declared', 'discarded'],
  ['uploaded', 'verified'],
  ['uploaded', 'rejected'],
  ['uploaded', 'declared'],
  ['uploaded', 'discarded'],
  ['verified', 'attached'],
  ['verified', 'rejected'],
  ['verified', 'discarded'],
  ['rejected', 'declared'],
  ['rejected', 'discarded'],
];
export const IMPORT_MEDIA_TERMINAL: readonly ImportMediaState[] = ['attached', 'discarded'];
