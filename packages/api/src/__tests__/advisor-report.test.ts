/**
 * Phase 3.3's no-database half for `domain/advisor-report.ts`.
 *
 * `firstContactStats` is the one calculation in the report that can be wrong
 * without an error: a contact that happened before the brief reached the advisor
 * is somebody else's response, and counting it flatters the advisor's number.
 */

import { describe, it, expect } from 'vitest';

import { firstContactStats, rate } from '../domain/advisor-report';

const at = (iso: string) => new Date(iso);

describe('rate', () => {
  it('is 0 rather than NaN when there is nothing to divide by', () => {
    expect(rate(0, 0)).toBe(0);
    expect(rate(3, 0)).toBe(0);
    expect(rate(1, 4)).toBe(0.25);
  });
});

describe('firstContactStats', () => {
  it('is empty and null when nothing has been contacted', () => {
    expect(firstContactStats(new Map(), new Map())).toEqual({ contacted: 0, avgHours: null });
    expect(firstContactStats(new Map([['r1', at('2026-10-01T08:00:00Z')]]), new Map())).toEqual({
      contacted: 0,
      avgHours: null,
    });
  });

  it('measures assignment to the earliest contact, not the latest', () => {
    const stats = firstContactStats(
      new Map([['r1', at('2026-10-01T08:00:00Z')]]),
      new Map([['r1', [at('2026-10-01T12:00:00Z'), at('2026-10-01T10:00:00Z'), at('2026-10-02T08:00:00Z')]]]),
    );
    expect(stats).toEqual({ contacted: 1, avgHours: 2 });
  });

  it("ignores a contact made before the brief was the advisor's", () => {
    const stats = firstContactStats(
      new Map([['r1', at('2026-10-01T08:00:00Z')]]),
      new Map([['r1', [at('2026-10-01T07:00:00Z')]]]),
    );
    expect(stats).toEqual({ contacted: 0, avgHours: null });
  });

  it('counts a contact in the very instant of assignment as zero hours, not as missing', () => {
    const stats = firstContactStats(
      new Map([['r1', at('2026-10-01T08:00:00Z')]]),
      new Map([['r1', [at('2026-10-01T08:00:00Z')]]]),
    );
    expect(stats).toEqual({ contacted: 1, avgHours: 0 });
  });

  it('averages over the requirements that were contacted, leaving the rest out', () => {
    const stats = firstContactStats(
      new Map([
        ['r1', at('2026-10-01T08:00:00Z')],
        ['r2', at('2026-10-01T08:00:00Z')],
        ['r3', at('2026-10-01T08:00:00Z')],
      ]),
      new Map([
        ['r1', [at('2026-10-01T09:00:00Z')]],
        ['r2', [at('2026-10-01T13:00:00Z')]],
        // r3 never contacted: not a zero in the mean.
      ]),
    );
    expect(stats).toEqual({ contacted: 2, avgHours: 3 });
  });

  it('ignores contacts on requirements the advisor does not own', () => {
    const stats = firstContactStats(
      new Map([['r1', at('2026-10-01T08:00:00Z')]]),
      new Map([['other', [at('2026-10-01T09:00:00Z')]]]),
    );
    expect(stats.contacted).toBe(0);
  });
});
