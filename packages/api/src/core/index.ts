/**
 * `@Gezalink/api/core` — the cross-module kernel (S0.3, decision R6).
 *
 * The permission matrix, the one-call authorization door, the actor loader and
 * the domain error type. Every module under `../modules/*` imports from here and
 * never from `../domain/*`, which is being retired in Stage 1.
 *
 * `domain/{permissions,authorize,actor,errors}.ts` are one-line re-exports of
 * these files so existing importers (and their `vi.mock` paths) keep working.
 */

// Named, not `export *`. Under plain Node (tsx, which is how apps/api runs) a static
// `import { isPermissionDenied } from '@Gezalink/api/core'` cannot see names that arrive
// through `export *` of a transpiled module: it throws "does not provide an export named"
// at start-up, while vitest and the Next bundler resolve it fine. apps/api failed to boot
// from S0.3 until this was spelled out; verify-v2-stage.sh now boots it.
export {
  ACTIONS,
  COLUMNS,
  PERMISSION_MATRIX,
  PermissionDeniedError,
  STAFF_COLUMNS,
  USER_COLUMNS,
  actorFromProfile,
  assertCan,
  assertCouldAct,
  can,
  columnsFor,
  couldAct,
  couldActDenialReason,
  denialReason,
  forbidden,
  isPermissionDenied,
  toV2Role,
  toV2Status,
} from './permissions';
export type {
  Action,
  Actor,
  ActorRole,
  ActorStatus,
  Column,
  DenialReason,
  MatrixRow,
  ResourceScope,
  Rule,
  RuleKind,
} from './permissions';
export { loadActor, resolveActor } from './actor';
export {
  DomainError,
  isDomainError,
  domainAppError,
  domainErrorData,
  domainFailure,
  toAppError,
} from './errors';
export type { Tx } from './tx';
