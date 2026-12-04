/**
 * The outbox drain (Oct-19 plan P3.6): claim -> handle -> done, claim -> no handler -> deferred,
 * a failing handler retried and then parked. Against a fake store, so no database is needed;
 * the SQL claim itself is the `FOR UPDATE SKIP LOCKED` statement in routes/internal/index.ts.
 */
import { describe, expect, it, vi } from 'vitest';

import { drain, type ClaimedJob, type DrainStore } from '../jobs/drain.ts';
import { MAX_ATTEMPTS, isDeferredKind, JOB_HANDLERS } from '../jobs/handlers.ts';

function fakeStore(jobs: ClaimedJob[]) {
  const calls = { done: [] as bigint[], deferred: [] as [bigint, string][], released: [] as [bigint, string][] };
  const store: DrainStore = {
    claim: async () => jobs,
    markDone: async (id) => void calls.done.push(id),
    markDeferred: async (id, r) => void calls.deferred.push([id, r]),
    release: async (id, e) => void calls.released.push([id, e]),
  };
  return { store, calls };
}
const job = (id: number, kind: string, attempts = 1): ClaimedJob => ({ id: BigInt(id), kind, payload: { id: 'x' }, attempts });

describe('outbox drain', () => {
  it('runs a registered handler and marks the row done', async () => {
    const handler = vi.fn(async () => undefined);
    const { store, calls } = fakeStore([job(1, 'push.offer')]);
    const r = await drain(store, { 'push.offer': handler }, 50);
    expect(handler).toHaveBeenCalledWith({ id: 'x' }, { jobId: '1' });
    expect(calls.done).toEqual([1n]);
    expect(r).toMatchObject({ claimed: 1, handled: 1, failed: 0, deferred: 0, unhandled: 0, byKind: { 'push.offer': 1 } });
  });

  it('defers erpnext.* once and never marks it done', async () => {
    const { store, calls } = fakeStore([job(2, 'erpnext.invoice'), job(3, 'erpnext.payment')]);
    const r = await drain(store, {}, 50);
    expect(calls.deferred.map(([id]) => id)).toEqual([2n, 3n]);
    expect(calls.done).toEqual([]);
    expect(calls.released).toEqual([]);
    expect(r).toMatchObject({ deferred: 2, handled: 0 });
  });

  it('releases an unknown, non-deferred kind with an error and counts it', async () => {
    const { store, calls } = fakeStore([job(4, 'search_index')]);
    const r = await drain(store, {}, 50);
    expect(calls.released).toEqual([[4n, 'no handler registered for kind search_index']]);
    expect(r).toMatchObject({ unhandled: 1, deferred: 0 });
  });

  it('releases a failing handler for a retry, and parks it after MAX_ATTEMPTS', async () => {
    const boom = vi.fn(async () => {
      throw new Error('gateway down');
    });
    const { store, calls } = fakeStore([job(5, 'push.offer', 1), job(6, 'push.offer', MAX_ATTEMPTS)]);
    const r = await drain(store, { 'push.offer': boom }, 50);
    expect(calls.released).toEqual([[5n, 'gateway down']]);
    expect(calls.deferred).toEqual([[6n, `gave up after ${MAX_ATTEMPTS} attempts: gateway down`]]);
    expect(calls.done).toEqual([]);
    expect(r).toMatchObject({ failed: 2, deferred: 1 });
  });

  it('one failing job does not stop the rest of the batch', async () => {
    const handlers = {
      'push.offer': vi.fn(async () => {
        throw new Error('x');
      }),
      'push.showing_started': vi.fn(async () => undefined),
    };
    const { store, calls } = fakeStore([job(7, 'push.offer'), job(8, 'push.showing_started')]);
    await drain(store, handlers, 50);
    expect(calls.done).toEqual([8n]);
  });

  it('passes the kinds filter to the claim, so the chat pushes can be drained on their own (S5.1)', async () => {
    const seen: Array<string[] | undefined> = [];
    const { store } = fakeStore([]);
    await drain({ ...store, claim: async (_limit, kinds) => (seen.push(kinds), []) }, {}, 50, ['message.push']);
    await drain({ ...store, claim: async (_limit, kinds) => (seen.push(kinds), []) }, {}, 50);
    expect(seen).toEqual([['message.push'], undefined]);
  });

  it('registers only the photo-analysis, notification, listing-review, invoice-render and message-push handlers until S5.2, and treats only erpnext.* as deferred', () => {
    expect(Object.keys(JOB_HANDLERS).sort()).toEqual(['invoice.render', 'listing.review', 'listing_media.analyze', 'message.push', 'notification.send']);
    expect(isDeferredKind('erpnext.invoice')).toBe(true);
    expect(isDeferredKind('push.offer')).toBe(false);
  });
});
