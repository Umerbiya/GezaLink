/**
 * `@Gezalink/api/domain` — the workflow domain layer (implementation plan
 * Stage 2). Pure, dependency-light modules: authorization, orchestration and
 * read models. Server Actions are thin wrappers in `../actions/*.ts`.
 *
 * Nothing here carries `'use server'`, so these modules can be imported by a
 * Server Action, by `apps/api`, and by the vitest suites alike. Workflow-state
 * writes go through the Phase 1.7 SQL core functions inside one Prisma
 * transaction (Stage 2 architecture rule 2), never through a direct status
 * write (rule 3).
 *
 * Phase 2.1 shipped `permissions.ts`. Phase 2.2 adds `customers.ts`, plus two
 * modules stage-2.md's thirteen do not name but all of them assume — `actor.ts`
 * (loading the `Actor` the pure matrix decides on) and `errors.ts` (the bare
 * wire code a domain function raises, and its mapping to `AppError`). Both
 * deviations are recorded in `runbook.md` §Phase 2.2. The remaining feature
 * modules land in Phases 2.3–2.8.
 *
 * `permissions.ts` and `customers.ts` are re-exported wholesale; `actor.ts` and
 * `errors.ts` export named surfaces, so adding to them cannot silently widen
 * this barrel. `Db` — "the Prisma client or an open transaction", which every
 * domain write takes — lives in `customers.ts` because that is where it was
 * first needed; a later phase should re-home it rather than declare a second one.
 *
 * Phase 2.3 adds `inquiries.ts` (the staff half of inquiry handling; the
 * customer-facing half is `public/inquiries.ts`) and `requirement-criteria.ts`,
 * which is `find-me-requirement.ts` moved here unchanged.
 *
 * Phase 2.4 adds `requirements.ts` (the brief's whole lifecycle: create,
 * amend, qualify, cancel, merge, move a listing) and `intake-queues.ts` (the
 * inbox, the dashboard and the one derived SLA). `requirements.ts` also takes
 * over `RequirementCriteriaInput` and the `_create_requirement` wrapper from
 * `inquiries.ts`, so the create path and the patch path share one SQL rulebook
 * (`_normalize_requirement_criteria`) — `inquiries.ts` re-exports the type for
 * its own callers.
 *
 * Phase 2.5 adds the advisor's operations: `assignment.ts` (reassign, the
 * candidate picker, the revoke reaction), `activities.ts` and `follow-ups.ts`
 * (the narrative and the task table), `shortlist.ts`, `listing-availability.ts`
 * and `advisor-queues.ts`.
 *
 * Phase 2.6 adds `showings.ts`: booking, executor choice and reassignment,
 * reschedule, cancel, execution (the same SQL partner-app calls), bypass, the
 * oversight reads and the actor's own calendar.
 *
 * Phase 2.7 adds `offers.ts`: the offer loader and scope (re-homed from
 * `activities.ts`), the one offers queue and the offer detail, drafting and
 * submitting or answering on a party's behalf (the matrix's D4: never the property
 * side for an advisor), and the ghost ladder's three writers and its one terminal
 * exit.
 *
 * Phase 2.8 adds `deals.ts`: the agreement-code boundary at close (the bound code,
 * D10) and the finance boundary's one hook, fulfilling the requirement a verified
 * deal served.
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
export * from './customers';
export * from './requirements';
export * from './inquiries';
export * from './intake-queues';
export * from './requirement-criteria';
export * from './assignment';
export * from './activities';
export * from './follow-ups';
export * from './shortlist';
export * from './listing-availability';
export * from './advisor-queues';
export * from './showings';
export * from './agreement-capture';
export * from './offers';
export * from './deals';
