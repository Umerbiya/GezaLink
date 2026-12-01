/**
 * `job_outbox` handlers: kind -> function (Oct-19 plan P3.6).
 *
 * The drain (`./drain.ts`) claims rows and looks the kind up here. Three outcomes for a kind:
 *   - registered         the handler runs; success marks the row done, a throw releases it for
 *                        a retry (and parks it after MAX_ATTEMPTS, with its last error);
 *   - `erpnext.*`        no integration exists yet: the row is stamped `deferred_at` once and is
 *                        never claimed again, so it waits for replay instead of churning every
 *                        five minutes;
 *   - anything else      released unclaimed with an error, so a build that adds the handler
 *                        picks it up. It is counted in `/internal/jobs/stats`.
 *
 * No kind is registered at the moment (S2.3); the v2 push kinds arrive with S5.x.
 */

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

export const MAX_ATTEMPTS = 5;

/** Kinds with no integration yet. Replay later with `UPDATE job_outbox SET deferred_at = NULL`. */
export function isDeferredKind(kind: string): boolean {
  return kind.startsWith('erpnext.');
}

// No producer is left (the v1 offer and showing pushes went with their tables in S2.2). The v2 kinds (chat, offers,
// viewings, S5.x) register here.
export const JOB_HANDLERS: Record<string, JobHandler> = {};
