import { describe, expect, it } from 'vitest';

import { planAlerts, REPEAT_AFTER_MS, type AlertState, type HealthReport } from '../alerts.ts';

type Job = HealthReport['jobs'][number];
const job = (name: string, over: Partial<Job> = {}): Job => ({
  job: name,
  status: 'ok',
  last_ok_at: '2026-12-08T11:55:00.000Z',
  last_error: null,
  consecutive_failures: 0,
  consecutive_skips: 0,
  lock_held_minutes: null,
  ...over,
});
const report = (jobs: Job[], outbox: HealthReport['outbox'] = { healthy: true, waiting_minutes: null }): HealthReport => ({
  healthy: jobs.every((j) => j.status === 'ok') && outbox.healthy,
  jobs,
  outbox,
});

const withParked = (deferred: NonNullable<HealthReport['outbox']['deferred']>): HealthReport => ({
  healthy: deferred.healthy,
  jobs: [job('boost-expiry')],
  outbox: { healthy: true, waiting_minutes: null, deferred },
});

const T0 = Date.parse('2026-12-08T12:00:00Z');

describe('planAlerts', () => {
  it('says nothing while everything is healthy', () => {
    const { alerts, state } = planAlerts(new Map(), report([job('boost-expiry'), job('offer-expiry')]), T0);
    expect(alerts).toEqual([]);
    expect(state.size).toBe(0);
  });

  it('alerts once when a job goes wrong, repeats after the interval, and reports the recovery', () => {
    const failing = report([job('boost-expiry', { status: 'failing', consecutive_failures: 2, last_error: 'Error: boom' })]);
    const first = planAlerts(new Map(), failing, T0);
    expect(first.alerts).toEqual([{ level: 'error', subject: 'boost-expiry', text: '[gezalink cron] boost-expiry failing: 2 failed run(s) in a row (Error: boom)' }]);

    const again = planAlerts(first.state, failing, T0 + 10 * 60_000);
    expect(again.alerts).toEqual([]);

    const later = planAlerts(again.state, failing, T0 + REPEAT_AFTER_MS);
    expect(later.alerts).toHaveLength(1);

    const healed = planAlerts(later.state, report([job('boost-expiry')]), T0 + REPEAT_AFTER_MS + 600_000);
    expect(healed.alerts).toEqual([
      { level: 'info', subject: 'boost-expiry', text: expect.stringMatching(/^\[gezalink cron\] RECOVERED boost-expiry \(was failing/) },
    ]);
    expect(healed.state.size).toBe(0);
  });

  it('alerts again at once when the kind of problem changes', () => {
    const state: AlertState = new Map([['stats-rollup', { problem: 'failing: 1 failed run(s) in a row', alertedAt: T0 }]]);
    const { alerts } = planAlerts(state, report([job('stats-rollup', { status: 'stuck', consecutive_skips: 3 })]), T0 + 60_000);
    expect(alerts.map((a) => a.text)).toEqual(['[gezalink cron] stats-rollup stuck: 3 skipped runs in a row (the lock is held and nothing finishes)']);
  });

  it('alerts on a stale job and on an outbox backlog', () => {
    const { alerts } = planAlerts(new Map(), report([job('listing-lifecycle', { status: 'stale', last_ok_at: '2026-12-06T23:00:00.000Z' })], { healthy: false, waiting_minutes: 42 }), T0);
    expect(alerts.map((a) => a.text)).toEqual([
      '[gezalink cron] listing-lifecycle stale: no successful run since 2026-12-06T23:00:00.000Z',
      '[gezalink cron] jobs/drain backlog: the oldest waiting job is 42 min old',
    ]);
  });

  it('alerts when the health check cannot be read, keeps the jobs as they were, and recovers', () => {
    const before: AlertState = new Map([['boost-expiry', { problem: 'stale: x', alertedAt: T0 }]]);
    const down = planAlerts(before, null, T0 + 60_000, 'HTTP 500');
    expect(down.alerts.map((a) => a.text)).toEqual(['[gezalink cron] cron-health unreachable: HTTP 500']);
    expect(down.state.get('boost-expiry')).toEqual({ problem: 'stale: x', alertedAt: T0 });

    const up = planAlerts(down.state, report([job('boost-expiry')]), T0 + 120_000);
    expect(up.alerts.map((a) => a.subject).sort()).toEqual(['boost-expiry', 'cron-health']);
    expect(up.alerts.every((a) => a.level === 'info')).toBe(true);
  });

  // dec-13 R4.1 (AUD-012): the same once / repeat / recovery rules as a job.
  describe('parked jobs', () => {
    const parked = withParked({ count: 3, oldest_at: '2026-12-08T09:00:00.000Z', by_kind: { 'invoice.render': 1, 'notification.send': 2 }, healthy: false });
    const clear = withParked({ count: 0, oldest_at: null, by_kind: {}, healthy: true });

    it('alerts once with what was lost and where to replay it, stays quiet, repeats after the interval, and reports the recovery', () => {
      const first = planAlerts(new Map(), parked, T0);
      expect(first.alerts).toEqual([
        {
          level: 'error',
          subject: 'jobs/dead-letters',
          text: '[gezalink cron] jobs/dead-letters parked: 3 job(s) gave up after their retries (invoice.render x1, notification.send x2), the oldest since 2026-12-08T09:00:00.000Z; replay or discard them at /admin/system/jobs',
        },
      ]);

      expect(planAlerts(first.state, parked, T0 + 10 * 60_000).alerts).toEqual([]);
      const later = planAlerts(first.state, parked, T0 + REPEAT_AFTER_MS);
      expect(later.alerts).toHaveLength(1);

      const healed = planAlerts(later.state, clear, T0 + REPEAT_AFTER_MS + 600_000);
      expect(healed.alerts).toEqual([
        { level: 'info', subject: 'jobs/dead-letters', text: expect.stringMatching(/^\[gezalink cron\] RECOVERED jobs\/dead-letters \(was parked/) },
      ]);
      expect(healed.state.size).toBe(0);
    });

    it('says nothing when nothing is parked, or when an older apps/api sends no `deferred` at all', () => {
      expect(planAlerts(new Map(), clear, T0).alerts).toEqual([]);
      expect(planAlerts(new Map(), report([job('boost-expiry')]), T0).alerts).toEqual([]);
    });

    it('is its own subject: a backlog and parked jobs alert separately', () => {
      const both: HealthReport = { ...parked, outbox: { ...parked.outbox, healthy: false, waiting_minutes: 42 } };
      expect(planAlerts(new Map(), both, T0).alerts.map((a) => a.subject)).toEqual(['jobs/dead-letters', 'jobs/drain']);
    });
  });
});
