/**
 * `@Gezalink/api/domain` — the authorization surface. The brokerage workflow
 * modules (customers, requirements, showings, offers, deals, …) were deleted in
 * v2 S1.4; what is left are re-exports of the kernel in `../core/`, kept so
 * existing imports resolve until Stage 1 finishes.
 *
 * Nothing here carries `'use server'`, so it can be imported by a Server Action,
 * by `apps/api`, and by the vitest suites alike.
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
