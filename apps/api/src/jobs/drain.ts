/**
 * The outbox drain: claim -> handle -> done / retry / defer (Oct-19 plan P3.6).
 *
 * Pure of Fastify and Prisma: the route supplies a `Store`, tests supply a fake. Claiming
 * (`FOR UPDATE SKIP LOCKED`, which is what makes two schedulers safe) stays in the store.
 */
import { isDeferredKind, MAX_ATTEMPTS, type JobHandler } from './handlers.ts';

export interface ClaimedJob {
  id: bigint;
  kind: string;
  payload: Record<string, unknown>;
  /** Already incremented by the claim. */
  attempts: number;
}

export interface DrainStore {
  /** `kinds` limits the claim to those job kinds (NULL / undefined: every kind). */
  claim(limit: number, kinds?: string[]): Promise<ClaimedJob[]>;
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
  const jobs = await store.claim(limit, kinds);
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
