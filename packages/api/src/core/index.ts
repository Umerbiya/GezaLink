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

export * from './permissions';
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
