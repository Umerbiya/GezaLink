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
 * The push kinds are the SQL-written alternative P1.4 describes; P1.4 itself shipped the
 * after-commit route (`rpc/after-commit.ts`), so nothing enqueues them yet. They are registered
 * so the first producer needs no drain change.
 */

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

export const MAX_ATTEMPTS = 5;

/** Kinds with no integration yet. Replay later with `UPDATE job_outbox SET deferred_at = NULL`. */
export function isDeferredKind(kind: string): boolean {
  return kind.startsWith('erpnext.');
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || v === '') throw new Error(`payload.${name} is required`);
  return v;
};

export const JOB_HANDLERS: Record<string, JobHandler> = {
  'push.offer': async (payload) => {
    const { notifyOfferParties } = await import('@Gezalink/api/notify-offer');
    await notifyOfferParties(str(payload.id, 'id'));
  },
  'push.showing_started': async (payload) => {
    const { notifyShowingStarted } = await import('@Gezalink/api/notify-showing');
    const res = await notifyShowingStarted(str(payload.id, 'id'), str(payload.actor_id, 'actor_id'));
    if (res.error) throw new Error(String(res.error));
  },
};
