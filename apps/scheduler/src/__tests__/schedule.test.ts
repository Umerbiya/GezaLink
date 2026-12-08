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
  const start = source.indexOf('const CRON_JOBS');
  const body = source.slice(start, source.indexOf('\n};\n', start));
  return [...body.matchAll(/^ {2}(?:'([\w-]+)'|(\w+)):\s*\{/gm)].map((m) => m[1] ?? m[2]);
}

/** S7.2: each job's `maxGapMinutes` in apps/api's CRON_JOBS, read as text like the names above. */
function apiMaxGaps(): Record<string, number> {
  const source = readFileSync(new URL('../../../api/src/routes/internal/index.ts', import.meta.url), 'utf8');
  const start = source.indexOf('const CRON_JOBS');
  const body = source.slice(start, source.indexOf('\n};\n', start));
  const out: Record<string, number> = {};
  for (const m of body.matchAll(/^ {2}(?:'([\w-]+)'|(\w+)):\s*\{\n\s*lockId: \d+,\n\s*maxGapMinutes: (\d+),/gm)) {
    out[m[1] ?? m[2]] = Number(m[3]);
  }
  return out;
}

/** The longest wait between two firings of a cron expression of the shapes SCHEDULE uses, in minutes. */
function intervalMinutes(expr: string): number {
  const [minute, hour] = expr.split(' ');
  if (hour !== '*') return 24 * 60;
  if (minute === '*') return 1;
  const step = minute.match(/\/(\d+)$/);
  if (step) return Number(step[1]);
  const marks = minute.split(',').map(Number).sort((a, b) => a - b);
  if (marks.length === 1) return 60;
  return Math.max(...marks.map((m, i) => (i === 0 ? m + 60 - marks[marks.length - 1] : m - marks[i - 1])));
}

describe('schedule', () => {
  it('gives every job a cron-health gap that one late run cannot trip (S7.2)', () => {
    const gaps = apiMaxGaps();
    expect(Object.keys(gaps).sort()).toEqual([...SCHEDULED_JOB_NAMES].sort());
    for (const entry of SCHEDULE) {
      for (const t of entry.targets) {
        if (t.kind !== 'job') continue;
        // two intervals, or (daily jobs) one interval plus an hour: one missed day alerts, a slow run does not
        const every = intervalMinutes(entry.cron);
        expect(gaps[t.job], t.job).toBeGreaterThanOrEqual(Math.min(2 * every, every + 60));
      }
    }
  });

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
