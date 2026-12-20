/**
 * S3.2: the auto-publish eligibility truth table (decision D14, spec `listing-lifecycle.md` §2) and the spot-check sampler.
 */
import { describe, expect, it } from 'vitest';

import { autoPublishEligibility, shouldSpotCheck, type EligibilityInput, type IneligibleReason } from '../checks/eligibility';
import type { CheckStatus } from '../checks/types';

const results = (fail: number, warn: number): Array<{ status: CheckStatus }> => {
  const out: Array<{ status: CheckStatus }> = [];
  for (let i = 0; i < 6; i++) out.push({ status: i < fail ? 'fail' : i < fail + warn ? 'warn' : 'pass' });
  return out;
};

const input = (over: Partial<EligibilityInput> = {}): EligibilityInput => ({
  results: results(0, 0), hasTrustBadge: true, hasActiveSubscription: false, removalsInLookback: 0, ...over,
});

describe('autoPublishEligibility: the named rows', () => {
  const rows: Array<[string, EligibilityInput, boolean, IneligibleReason[]]> = [
    ['clean checks, verified owner', input(), true, []],
    ['clean checks, subscriber without a badge', input({ hasTrustBadge: false, hasActiveSubscription: true }), true, []],
    ['clean checks, badge and subscription', input({ hasActiveSubscription: true }), true, []],
    ['one warning is allowed', input({ results: results(0, 1) }), true, []],
    ['two warnings are not', input({ results: results(0, 2) }), false, ['too_many_warnings']],
    ['one fail is not', input({ results: results(1, 0) }), false, ['check_failed']],
    ['one fail and one warning', input({ results: results(1, 1) }), false, ['check_failed']],
    ['no badge and no subscription', input({ hasTrustBadge: false }), false, ['no_trust']],
    ['a take-down in the last 90 days', input({ removalsInLookback: 1 }), false, ['recent_removal']],
    ['several take-downs', input({ removalsInLookback: 3 }), false, ['recent_removal']],
    ['a video: no check can look at one, so a moderator does', input({ hasVideo: true }), false, ['has_video']],
    ['no video is the same as the field being absent', input({ hasVideo: false }), true, []],
    ['everything wrong lists every reason', input({ results: results(2, 2), hasTrustBadge: false, removalsInLookback: 1 }), false,
      ['check_failed', 'too_many_warnings', 'no_trust', 'recent_removal']],
    ['an incomplete run is never enough', input({ results: results(0, 0).slice(0, 5) }), false, ['checks_incomplete']],
    ['no run at all', input({ results: [] }), false, ['checks_incomplete']],
  ];
  it.each(rows)('%s', (_name, i, eligible, reasons) => {
    expect(autoPublishEligibility(i)).toEqual({ eligible, reasons });
  });
});

describe('autoPublishEligibility: the full table', () => {
  it('equals the spec rule for every combination of fails, warnings, trust, subscription and removals', () => {
    let n = 0;
    for (const fail of [0, 1, 2]) {
      for (const warn of [0, 1, 2, 3]) {
        if (fail + warn > 6) continue;
        for (const badge of [false, true]) {
          for (const sub of [false, true]) {
            for (const removed of [0, 1]) {
              // spec: no fail and at most one warn; (active subscription OR trust badge); no removal in 90 days
              const spec = fail === 0 && warn <= 1 && (sub || badge) && removed === 0;
              const got = autoPublishEligibility({
                results: results(fail, warn), hasTrustBadge: badge, hasActiveSubscription: sub, removalsInLookback: removed,
              });
              expect(got.eligible, JSON.stringify({ fail, warn, badge, sub, removed })).toBe(spec);
              expect(got.reasons.length === 0).toBe(spec);
              n++;
            }
          }
        }
      }
    }
    expect(n).toBe(96);
  });
});

describe('shouldSpotCheck', () => {
  it('a rate of 0 never samples and a rate of 1 always does', () => {
    for (const r of [0, 0.3, 0.9999999]) {
      expect(shouldSpotCheck(0, r)).toBe(false);
      expect(shouldSpotCheck(1, r)).toBe(true);
    }
  });

  it('samples when the draw is below the rate', () => {
    expect(shouldSpotCheck(0.2, 0)).toBe(true);
    expect(shouldSpotCheck(0.2, 0.19999)).toBe(true);
    expect(shouldSpotCheck(0.2, 0.2)).toBe(false);
    expect(shouldSpotCheck(0.2, 0.99)).toBe(false);
  });

  it('refuses a rate that is not a positive number, and caps one above 1', () => {
    expect(shouldSpotCheck(-1, 0)).toBe(false);
    expect(shouldSpotCheck(Number.NaN, 0)).toBe(false);
    expect(shouldSpotCheck(5, 0.999)).toBe(true);
  });

  it('over many draws, samples about the configured share', () => {
    // a small deterministic generator, so the test is not flaky
    let seed = 12345;
    const next = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    let hit = 0;
    const draws = 20000;
    for (let i = 0; i < draws; i++) if (shouldSpotCheck(0.2, next())) hit++;
    expect(hit / draws).toBeGreaterThan(0.18);
    expect(hit / draws).toBeLessThan(0.22);
  });
});
