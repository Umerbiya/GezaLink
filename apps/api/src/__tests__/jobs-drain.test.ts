/**
 * The outbox drain (Oct-19 plan P3.6): claim -> handle -> done, claim -> no handler -> deferred,
 * a failing handler retried and then parked. Against a fake store, so no database is needed;
 * the SQL claim itself is the `FOR UPDATE SKIP LOCKED` statement in routes/internal/index.ts.
 */
import { describe, expect, it, vi } from 'vitest';

import { drain, type ClaimedJob, type DrainStore } from '../jobs/drain.ts';
import { OUTBOX_HANDLED_KINDS } from '@Gezalink/api/modules/admin';
import { MAX_ATTEMPTS, OUTBOX_LEASE_MINUTES, isDeferredKind, JOB_HANDLERS } from '../jobs/handlers.ts';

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

  it('registers only the photo-analysis, notification, listing-review, invoice-render, message-push and account-purge handlers, and treats only erpnext.* as deferred', () => {
    expect(Object.keys(JOB_HANDLERS).sort()).toEqual(['account.purge_auth', 'invoice.render', 'listing.review', 'listing_media.analyze', 'message.push', 'notification.send']);
    expect(isDeferredKind('erpnext.invoice')).toBe(true);
    expect(isDeferredKind('push.offer')).toBe(false);
  });

  it('the admin console knows exactly the kinds that have a handler (R4.1: it offers Replay only for those)', () => {
    expect([...OUTBOX_HANDLED_KINDS].sort()).toEqual(Object.keys(JOB_HANDLERS).sort());
    expect(OUTBOX_HANDLED_KINDS.some((kind) => isDeferredKind(kind))).toBe(false);
  });
});

/**
 * A fake of the claim's contract on a clock (dec-8 M2): a row is claimable when it is unclaimed or its claim is past the lease the drain passed,
 * and a claim counts as an attempt. The SQL itself is exercised against a real database in route-surface.test.ts.
 */
function leaseStore(rows: Array<{ id: bigint; kind: string; claimedMinutesAgo: number | null; attempts: number }>) {
  const state = rows.map((r) => ({ ...r, done: false, deferred: null as string | null }));
  const handled: bigint[] = [];
  const store: DrainStore = {
    claim: async (_limit, _kinds, leaseMinutes = 0) => {
      const taken = state.filter((r) => !r.done && r.deferred === null && (r.claimedMinutesAgo === null || r.claimedMinutesAgo > leaseMinutes));
      for (const r of taken) {
        r.claimedMinutesAgo = 0;
        r.attempts += 1;
      }
      return taken.map((r) => ({ id: r.id, kind: r.kind, payload: {}, attempts: r.attempts }));
    },
    markDone: async (id) => void (state.find((r) => r.id === id)!.done = true),
    markDeferred: async (id, reason) => void (state.find((r) => r.id === id)!.deferred = reason),
    release: async (id) => void (state.find((r) => r.id === id)!.claimedMinutesAgo = null),
  };
  const handlers = { 'x.job': vi.fn(async (_p: Record<string, unknown>, ctx?: { jobId: string }) => void handled.push(BigInt(ctx!.jobId))) };
  return { store, state, handlers, handled };
}

describe('outbox claim is a lease (dec-8 M2)', () => {
  it(`is ${OUTBOX_LEASE_MINUTES} minutes, and passed to every claim`, async () => {
    const seen: Array<number | undefined> = [];
    await drain({ ...fakeStore([]).store, claim: async (_l, _k, lease) => (seen.push(lease), []) }, {}, 50);
    expect(OUTBOX_LEASE_MINUTES).toBe(10);
    expect(seen).toEqual([OUTBOX_LEASE_MINUTES]);
  });

  it('takes a row claimed 11 minutes ago again and finishes it, and leaves one claimed 2 minutes ago alone', async () => {
    const { store, state, handlers, handled } = leaseStore([
      { id: 1n, kind: 'x.job', claimedMinutesAgo: 11, attempts: 1 },
      { id: 2n, kind: 'x.job', claimedMinutesAgo: 2, attempts: 1 },
    ]);
    const r = await drain(store, handlers, 50);
    expect(handled).toEqual([1n]);
    expect(r).toMatchObject({ claimed: 1, handled: 1 });
    expect(state[0]).toMatchObject({ done: true, attempts: 2 });
    expect(state[1]).toMatchObject({ done: false, attempts: 1 });
  });

  it('parks the sixth claim of a row with the lease message and does not run its handler', async () => {
    const { store, state, handlers } = leaseStore([{ id: 3n, kind: 'x.job', claimedMinutesAgo: 30, attempts: MAX_ATTEMPTS }]);
    const r = await drain(store, handlers, 50);
    expect(handlers['x.job']).not.toHaveBeenCalled();
    expect(state[0]).toMatchObject({ done: false, deferred: `lease expired ${MAX_ATTEMPTS} times` });
    expect(r).toMatchObject({ claimed: 1, handled: 0, failed: 0, deferred: 1 });
    // parked rows are never claimed again
    expect(await drain(store, handlers, 50)).toMatchObject({ claimed: 0 });
  });

  it('still runs the fifth claim', async () => {
    const { store, handlers, handled } = leaseStore([{ id: 4n, kind: 'x.job', claimedMinutesAgo: 30, attempts: MAX_ATTEMPTS - 1 }]);
    await drain(store, handlers, 50);
    expect(handled).toEqual([4n]);
  });

  it('leaves a row of an unknown kind waiting, however often it was released, for the build that handles it', async () => {
    const { store, state } = leaseStore([{ id: 5n, kind: 'later.kind', claimedMinutesAgo: null, attempts: MAX_ATTEMPTS + 3 }]);
    const r = await drain(store, {}, 50);
    expect(r).toMatchObject({ unhandled: 1, deferred: 0 });
    expect(state[0].deferred).toBeNull();
  });
});
