/**
 * The outbox drain: claim -> handle -> done / retry / defer (Oct-19 plan P3.6).
 *
 * Pure of Fastify and Prisma: the route supplies a `Store`, tests supply a fake. Claiming
 * (`FOR UPDATE SKIP LOCKED`, which is what makes two schedulers safe) stays in the store.
 *
 * A claim is a lease (dec-8 M2): the store also hands out rows whose claim is older than `OUTBOX_LEASE_MINUTES`, so a drain that died
 * between the claim and `markDone` / `release` loses nothing. The claim counts as an attempt either way.
 */
import { isDeferredKind, MAX_ATTEMPTS, OUTBOX_LEASE_MINUTES, type JobHandler } from './handlers.ts';

export interface ClaimedJob {
  id: bigint;
  kind: string;
  payload: Record<string, unknown>;
  /** Already incremented by the claim. */
  attempts: number;
}

export interface DrainStore {
  /**
   * `kinds` limits the claim to those job kinds (NULL / undefined: every kind). A row claimed more than `leaseMinutes` ago and never
   * finished is claimable again (judged by the database clock, never the API's).
   */
  claim(limit: number, kinds?: string[], leaseMinutes?: number): Promise<ClaimedJob[]>;
  markDone(id: bigint): Promise<void>;
  /** Park the row: `deferred_at = now()`, never claimed again until replayed. */
  markDeferred(id: bigint, reason: string): Promise<void>;
  /** Give the claim back with an error so the next drain retries it. */
  release(id: bigint, error: string): Promise<void>;
}

export interface DrainResult {
  claimed: number;
  handled: number;
  failed: number;
  deferred: number;
  /** Unknown, non-deferred kinds: released and waiting for a build that handles them. */
  unhandled: number;
  byKind: Record<string, number>;
}

export async function drain(
  store: DrainStore,
  handlers: Record<string, JobHandler>,
  limit: number,
  kinds?: string[],
): Promise<DrainResult> {
  const jobs = await store.claim(limit, kinds, OUTBOX_LEASE_MINUTES);
  const out: DrainResult = { claimed: jobs.length, handled: 0, failed: 0, deferred: 0, unhandled: 0, byKind: {} };

  for (const job of jobs) {
    out.byKind[job.kind] = (out.byKind[job.kind] ?? 0) + 1;
    const handler = handlers[job.kind];

    if (!handler) {
      if (isDeferredKind(job.kind)) {
        await store.markDeferred(job.id, 'no integration for this kind yet; kept for replay');
        out.deferred++;
      } else {
        await store.release(job.id, `no handler registered for kind ${job.kind}`);
        out.unhandled++;
      }
      continue;
    }

    // More claims than MAX_ATTEMPTS can only come from leases that ran out (a failed handler is parked at MAX_ATTEMPTS below), so a
    // process that dies on this row every time stops here instead of being run for ever. Only a row with a handler: an unknown kind is
    // released on every drain (its attempts climb) and must keep waiting for the build that handles it.
    if (job.attempts > MAX_ATTEMPTS) {
      await store.markDeferred(job.id, `lease expired ${job.attempts - 1} times`);
      out.deferred++;
      continue;
    }

    try {
      await handler(job.payload, { jobId: String(job.id) });
      await store.markDone(job.id);
      out.handled++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (job.attempts >= MAX_ATTEMPTS) {
        await store.markDeferred(job.id, `gave up after ${job.attempts} attempts: ${message}`);
        out.deferred++;
      } else {
        await store.release(job.id, message);
      }
      out.failed++;
    }
  }
  return out;
}
