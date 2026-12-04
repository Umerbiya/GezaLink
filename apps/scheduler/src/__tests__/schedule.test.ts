import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { SCHEDULE, SCHEDULED_JOB_NAMES } from '../schedule.ts';

// Parity against apps/api's CRON_JOBS, read as text (not imported) so this
// test needs neither a database nor Fastify — the same reasoning
// apps/api/src/__tests__/route-surface.test.ts uses for its lock-id-parity
// check. A name in one list and not the other means either this scheduler
// will 404 against a real job, or apps/api ships a job nothing ever calls.
function apiCronJobNames(): string[] {
  const source = readFileSync(
    new URL('../../../api/src/routes/internal/index.ts', import.meta.url),
    'utf8',
  );
  const body = source.slice(source.indexOf('const CRON_JOBS'), source.indexOf('\n};\n'));
  return [...body.matchAll(/^ {2}(?:'([\w-]+)'|(\w+)):\s*\{/gm)].map((m) => m[1] ?? m[2]);
}

describe('schedule', () => {
  it('dispatches every job apps/api serves, and no others', () => {
    const apiJobs = apiCronJobNames();
    expect(new Set(SCHEDULED_JOB_NAMES)).toEqual(new Set(apiJobs));
  });

  it('does not schedule the crons removed in v2 S1.4', () => {
    for (const name of [
      'advisor-backfill',
      'fomo-closeout',
      'inquiry-expiry',
      'lease-renewal',
      'requirement-expiry',
      'reserve-expiry',
    ]) {
      expect(SCHEDULED_JOB_NAMES, name).not.toContain(name);
    }
  });

  it('schedules each job exactly once', () => {
    expect(new Set(SCHEDULED_JOB_NAMES).size).toBe(SCHEDULED_JOB_NAMES.length);
  });

  it('drains job_outbox on the same five-minute tick as the other fast jobs', () => {
    const fiveMin = SCHEDULE.find((e) => e.cron === '*/5 * * * *');
    expect(fiveMin?.targets.some((t) => t.kind === 'drain')).toBe(true);
  });

  it('drains the chat pushes every minute, on their own (S5.1)', () => {
    const everyMinute = SCHEDULE.find((e) => e.cron === '* * * * *');
    expect(everyMinute?.targets).toEqual([{ kind: 'drain', path: '/jobs/drain?kinds=message.push' }]);
  });

  it('every cron expression is a valid, distinct 5-field pattern', () => {
    const exprs = SCHEDULE.map((e) => e.cron);
    expect(new Set(exprs).size).toBe(exprs.length);
    for (const expr of exprs) {
      expect(expr.split(' ')).toHaveLength(5);
    }
  });
});
