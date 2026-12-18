import { describe, expect, it } from 'vitest';

import {
  cronErrorText,
  evaluateCronHealth,
  OUTBOX_MAX_WAIT_MINUTES,
  STUCK_LOCK_MINUTES,
  STUCK_SKIP_STREAK,
  type CronHealthInput,
  type CronRunRow,
} from '../cron-health.ts';

const NOW = new Date('2026-12-08T12:00:00Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const run = (minutesAgo: number, outcome: CronRunRow['outcome'], error: string | null = null): CronRunRow => ({
  job: 'boost-expiry',
  started_at: ago(minutesAgo),
  outcome,
  error,
});

function input(partial: Partial<CronHealthInput> = {}): CronHealthInput {
  return {
    jobs: [{ job: 'boost-expiry', lockId: 2019, maxGapMinutes: 20 }],
    runs: [],
    locks: [],
    logSince: ago(60 * 24),
    oldestPendingOutbox: null,
    staleClaims: { count: 0, oldestClaimedAt: null, leaseMinutes: 10 },
    parked: [],
    isKeptParked: (kind) => kind.startsWith('erpnext.'),
    hasHandler: (kind) => ['invoice.render', 'notification.send'].includes(kind),
    now: NOW,
    ...partial,
  };
}

const job = (report: ReturnType<typeof evaluateCronHealth>) => report.jobs[0];

describe('evaluateCronHealth', () => {
  it('is ok when the job succeeded within its gap', () => {
    const report = evaluateCronHealth(input({ runs: [run(4, 'ok'), run(9, 'ok')] }));
    expect(report.healthy).toBe(true);
    expect(job(report)).toMatchObject({ status: 'ok', consecutive_failures: 0, consecutive_skips: 0, last_ok_at: ago(4).toISOString() });
  });

  it('is stale when the last success is older than the gap', () => {
    const report = evaluateCronHealth(input({ runs: [run(25, 'ok')] }));
    expect(report.healthy).toBe(false);
    expect(job(report).status).toBe('stale');
  });

  it('counts a job with no run from the start of the log, so a fresh deploy does not alert at once', () => {
    expect(job(evaluateCronHealth(input({ logSince: ago(10) }))).status).toBe('ok');
    expect(job(evaluateCronHealth(input({ logSince: ago(30) }))).status).toBe('stale');
    // an empty log is no evidence either way
    expect(job(evaluateCronHealth(input({ logSince: null }))).status).toBe('ok');
  });

  it('is failing when the latest attempted run threw, and keeps the error', () => {
    const report = evaluateCronHealth(input({ runs: [run(1, 'skipped'), run(3, 'failed', 'Error: boom'), run(8, 'failed', 'Error: older'), run(13, 'ok')] }));
    expect(job(report)).toMatchObject({ status: 'failing', consecutive_failures: 2, consecutive_skips: 1, last_error: 'Error: boom' });
  });

  it('recovers once a run succeeds again', () => {
    expect(job(evaluateCronHealth(input({ runs: [run(2, 'ok'), run(7, 'failed', 'x')] }))).status).toBe('ok');
  });

  it(`is stuck after ${STUCK_SKIP_STREAK} skipped runs in a row (the lock is held and nothing finishes)`, () => {
    const skips = Array.from({ length: STUCK_SKIP_STREAK }, (_, i) => run(1 + i * 5, 'skipped'));
    expect(job(evaluateCronHealth(input({ runs: [...skips, run(40, 'ok')] }))).status).toBe('stuck');
    expect(job(evaluateCronHealth(input({ runs: [...skips.slice(1), run(12, 'ok')] }))).status).toBe('ok');
  });

  it(`is stuck when its lock has been held more than ${STUCK_LOCK_MINUTES} minutes, and only its own lock counts`, () => {
    const held = (minutes: number, lock_id = 2019) => [{ lock_id, held_since: ago(minutes) }];
    expect(job(evaluateCronHealth(input({ runs: [run(2, 'ok')], locks: held(STUCK_LOCK_MINUTES + 1) }))).status).toBe('stuck');
    expect(job(evaluateCronHealth(input({ runs: [run(2, 'ok')], locks: held(2) })))).toMatchObject({ status: 'ok', lock_held_minutes: 2 });
    expect(job(evaluateCronHealth(input({ runs: [run(2, 'ok')], locks: held(60, 2001) }))).status).toBe('ok');
  });

  it('does not crash when the holder of a lock cannot be seen (held_since is NULL), the 2026-12-18 production 500', () => {
    const report = evaluateCronHealth(input({ runs: [run(2, 'ok')], locks: [{ lock_id: 2019, held_since: null }] }));
    expect(job(report)).toMatchObject({ status: 'ok', lock_held_minutes: 0 });
  });

  it('reads runs in any order', () => {
    const report = evaluateCronHealth(input({ runs: [run(13, 'ok'), run(3, 'failed', 'late'), run(8, 'ok')] }));
    expect(job(report)).toMatchObject({ status: 'failing', last_run_at: ago(3).toISOString(), last_ok_at: ago(8).toISOString() });
  });

  it('flags an outbox whose oldest waiting row is past the limit', () => {
    const ok = evaluateCronHealth(input({ runs: [run(1, 'ok')], oldestPendingOutbox: ago(OUTBOX_MAX_WAIT_MINUTES) }));
    expect(ok.outbox).toMatchObject({ healthy: true, waiting_minutes: OUTBOX_MAX_WAIT_MINUTES });
    const late = evaluateCronHealth(input({ runs: [run(1, 'ok')], oldestPendingOutbox: ago(OUTBOX_MAX_WAIT_MINUTES + 5) }));
    expect(late.outbox.healthy).toBe(false);
    expect(late.healthy).toBe(false);
  });
});

describe('outbox stale claims (dec-8 M2)', () => {
  const claims = (count: number, minutesAgo: number | null) => ({ count, oldestClaimedAt: minutesAgo === null ? null : ago(minutesAgo), leaseMinutes: 10 });

  it('reports the count and the oldest claim, and is healthy while there are none', () => {
    const none = evaluateCronHealth(input({ runs: [run(1, 'ok')] }));
    expect(none.outbox).toMatchObject({ stale_claims: 0, oldest_stale_claim_at: null, healthy: true });
  });

  it('is healthy for a claim past its lease that the next drain has not yet had a chance to take', () => {
    const report = evaluateCronHealth(input({ runs: [run(1, 'ok')], staleClaims: claims(2, 15) }));
    expect(report.outbox).toMatchObject({ stale_claims: 2, oldest_stale_claim_at: ago(15).toISOString(), healthy: true });
    expect(report.healthy).toBe(true);
    // exactly two leases is still not "more than one lease" stale
    expect(evaluateCronHealth(input({ runs: [run(1, 'ok')], staleClaims: claims(1, 20) })).outbox.healthy).toBe(true);
  });

  it('is unhealthy when a claim has stood stale for more than one lease (no drain took it again)', () => {
    const report = evaluateCronHealth(input({ runs: [run(1, 'ok')], staleClaims: claims(1, 21) }));
    expect(report.outbox).toMatchObject({ stale_claims: 1, healthy: false });
    expect(report.healthy).toBe(false);
  });
});

describe('parked jobs (dec-13 R4.1, AUD-012)', () => {
  const parked = (kind: string, count: number, minutesAgo: number) => ({ kind, count, oldest: ago(minutesAgo) });

  it('reports none, and is healthy, when nothing is parked', () => {
    const report = evaluateCronHealth(input({ runs: [run(1, 'ok')] }));
    expect(report.outbox.deferred).toEqual({ count: 0, oldest_at: null, by_kind: {}, healthy: true });
    expect(report.healthy).toBe(true);
  });

  it('counts parked rows per kind with the oldest, and is unhealthy while a kind with a handler has any', () => {
    const report = evaluateCronHealth(
      input({ runs: [run(1, 'ok')], parked: [parked('notification.send', 2, 30), parked('invoice.render', 1, 90)] }),
    );
    expect(report.outbox.deferred).toEqual({
      count: 3,
      oldest_at: ago(90).toISOString(),
      by_kind: { 'invoice.render': 1, 'notification.send': 2 },
      healthy: false,
    });
    expect(report.healthy).toBe(false);
    // the backlog verdict is its own: nothing is waiting
    expect(report.outbox.healthy).toBe(true);
  });

  it('ignores a kind the drain keeps parked on purpose (erpnext.*): not counted, not a problem', () => {
    const report = evaluateCronHealth(input({ runs: [run(1, 'ok')], parked: [parked('erpnext.invoice', 40, 600 * 24)] }));
    expect(report.outbox.deferred).toEqual({ count: 0, oldest_at: null, by_kind: {}, healthy: true });
    expect(report.healthy).toBe(true);
    // ...but it does not hide a real one beside it
    const both = evaluateCronHealth(input({ runs: [run(1, 'ok')], parked: [parked('erpnext.invoice', 40, 600), parked('invoice.render', 1, 5)] }));
    expect(both.outbox.deferred).toMatchObject({ count: 1, by_kind: { 'invoice.render': 1 }, healthy: false });
  });

  it('counts a parked kind that has no handler (a removed one) but does not call it unhealthy: nothing can replay it', () => {
    const report = evaluateCronHealth(input({ runs: [run(1, 'ok')], parked: [parked('legacy.thing', 1, 5)] }));
    expect(report.outbox.deferred).toMatchObject({ count: 1, healthy: true });
  });
});

describe('cronErrorText', () => {
  it('keeps one line of at most 500 characters', () => {
    expect(cronErrorText(new TypeError('bad\n  thing'))).toBe('TypeError: bad thing');
    expect(cronErrorText('x'.repeat(900))).toHaveLength(500);
  });
});
