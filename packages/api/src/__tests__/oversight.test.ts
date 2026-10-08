/**
 * Phase 3.6's no-database half for `domain/oversight.ts` and
 * `domain/requirement-reports.ts`: the scope a filter can never widen, the guards
 * that fire before any query, and the funnel arithmetic.
 *
 * The replica-backed half is `oversight.db.test.ts`.
 */

import { describe, it, expect } from 'vitest';

import { requirementScopeWhere } from '../domain/intake-queues';
import type { Db } from '../domain/customers';
import {
  BULK_REASSIGN_MAX, OVERSIGHT_STATUS_FILTERS, bulkReassignRequirements, getAdvisorLiveRequirements,
  isOversightStatusFilter, listRequirementsOversight, listScopeAdvisors, oversightWhere, statusesFor,
} from '../domain/oversight';
import {
  FUNNEL_STEPS, buildFunnelSteps, dateRangeOf, funnelConditions, getIntakeReport, getRequirementsFunnel, meanRounded, rate,
} from '../domain/requirement-reports';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied, type Actor } from '../domain/permissions';

const CITY = '11111111-1111-4111-8111-111111111111';
const OTHER_CITY = '22222222-2222-4222-8222-222222222222';
const SUB = '33333333-3333-4333-8333-333333333333';
const ADVISOR = '44444444-4444-4444-8444-444444444444';

const actor = (role: Actor['role'], over: Partial<Actor> = {}): Actor => ({
  id: ADVISOR, role, assignmentStatus: 'active', cityIds: [CITY], subCityIds: [SUB], ...over,
});

/** A db that fails the test if any query is attempted — these cases must be refused first. */
const noDb = new Proxy({}, { get: () => { throw new Error('no query expected'); } }) as unknown as Db;

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return '__no_error__';
  } catch (e) {
    if (isDomainError(e)) return e.code;
    if (isPermissionDenied(e)) return e.appError.code;
    throw e;
  }
}

describe('statusesFor', () => {
  it('open and closed are groups; anything else is itself', () => {
    expect(statusesFor(undefined)).toEqual(['new', 'qualifying', 'active', 'paused']);
    expect(statusesFor('open')).toEqual(['new', 'qualifying', 'active', 'paused']);
    expect(statusesFor('closed')).toEqual(['fulfilled', 'cancelled', 'expired']);
    expect(statusesFor('paused')).toEqual(['paused']);
  });

  it('every offered filter resolves to at least one status', () => {
    for (const f of OVERSIGHT_STATUS_FILTERS) expect(statusesFor(f).length).toBeGreaterThan(0);
    expect(isOversightStatusFilter('open')).toBe(true);
    expect(isOversightStatusFilter('everything')).toBe(false);
  });
});

describe('oversightWhere', () => {
  const clauses = (a: Actor, f = {}) => (oversightWhere(a, f).AND as unknown[]);

  it("always starts from the actor's own scope, so a filter can only narrow it", () => {
    const a = actor('city_admin');
    const and = clauses(a, { cityId: OTHER_CITY });
    expect(and[0]).toEqual(requirementScopeWhere(a));
    // The requested city is ANDed on; it never replaces the scope.
    expect(and).toContainEqual({ city_id: OTHER_CITY });
    expect(and[0]).toEqual({ city_id: { in: [CITY] } });
  });

  it('scopes subcity_admin by sub-city and super_admin by nothing', () => {
    expect(clauses(actor('subcity_admin'))[0]).toEqual({ primary_sub_city_id: { in: [SUB] } });
    expect(clauses(actor('super_admin'))[0]).toEqual({});
  });

  it('pins intake to new + qualifying whatever status is asked for', () => {
    const and = clauses(actor('intake_agent'), { status: 'fulfilled' });
    expect(and).toContainEqual({ status: { in: ['new', 'qualifying'] } });
    expect(JSON.stringify(and)).not.toContain('fulfilled');
  });

  it('ages by created_at against the supplied clock', () => {
    const now = new Date('2026-10-10T00:00:00Z');
    const and = oversightWhere(actor('super_admin'), { minAgeDays: 7 }, now).AND as Array<Record<string, unknown>>;
    expect(and).toContainEqual({ created_at: { lte: new Date('2026-10-03T00:00:00Z') } });
  });

  it('needsReassignment restricts to live briefs with an inactive owner', () => {
    const json = JSON.stringify(oversightWhere(actor('super_admin'), { needsReassignment: true }));
    expect(json).toContain('"assignment_status":{"not":"active"}');
    expect(json).toContain('"status":{"in":["new","qualifying","active","paused"]}');
  });

  it('ignores a zero or negative age rather than filtering on it', () => {
    const and = clauses(actor('super_admin'), { minAgeDays: 0 });
    expect(JSON.stringify(and)).not.toContain('created_at');
  });

  it('a role the matrix does not place matches nothing', () => {
    expect(clauses(actor('local_broker'))[0]).toEqual({ id: { in: [] } });
  });
});

describe('listRequirementsOversight guards', () => {
  it("refuses an advisor — their own list is getMyRequirements", async () => {
    expect(await code(listRequirementsOversight(actor('advisor'), {}, {}, noDb))).toBe('forbidden');
  });

  it('refuses a revoked actor before any query', async () => {
    expect(await code(listRequirementsOversight(actor('city_admin', { assignmentStatus: 'revoked' }), {}, {}, noDb))).toBe('FORBIDDEN');
  });
});

describe('bulkReassignRequirements guards', () => {
  const item = { requirementId: '55555555-5555-4555-8555-555555555555' };

  it('needs a note, checked once up front', async () => {
    for (const note of [undefined, null, '', '   ']) {
      expect(await code(bulkReassignRequirements([item], ADVISOR, note, actor('city_admin'), noDb))).toBe('reassignment_note_required');
    }
  });

  it('refuses an empty selection and an oversized one', async () => {
    expect(await code(bulkReassignRequirements([], ADVISOR, 'why', actor('city_admin'), noDb))).toBe('invalid_input');
    const many = Array.from({ length: BULK_REASSIGN_MAX + 1 }, (_, i) => ({ requirementId: `id-${i}` }));
    expect(await code(bulkReassignRequirements(many, ADVISOR, 'why', actor('city_admin'), noDb))).toBe('invalid_input');
  });

  it('is refused outright for a role with no reassign grant', async () => {
    expect(await code(bulkReassignRequirements([item], ADVISOR, 'why', actor('advisor'), noDb))).toBe('FORBIDDEN');
    expect(await code(bulkReassignRequirements([item], ADVISOR, 'why', actor('city_finance'), noDb))).toBe('FORBIDDEN');
  });
});

describe('advisor roster reads', () => {
  it('listScopeAdvisors and getAdvisorLiveRequirements refuse an advisor', async () => {
    expect(await code(listScopeAdvisors(actor('advisor'), noDb))).toBe('FORBIDDEN');
    expect(await code(getAdvisorLiveRequirements(ADVISOR, actor('advisor'), noDb))).toBe('FORBIDDEN');
  });
});

describe('report guards', () => {
  it('the funnel is for super_admin and city_admin only', async () => {
    expect(await code(getRequirementsFunnel(actor('subcity_admin'), {}, noDb))).toBe('forbidden');
    expect(await code(getRequirementsFunnel(actor('intake_agent'), {}, noDb))).toBe('forbidden');
    expect(await code(getRequirementsFunnel(actor('advisor'), {}, noDb))).toBe('forbidden');
  });

  it('the intake report refuses roles that are neither management nor intake', async () => {
    expect(await code(getIntakeReport(actor('subcity_admin'), {}, noDb))).toBe('forbidden');
    expect(await code(getIntakeReport(actor('advisor'), {}, noDb))).toBe('forbidden');
  });
});

describe('funnel arithmetic', () => {
  const counts = (n: number[]) => Object.fromEntries(FUNNEL_STEPS.map((k, i) => [k, n[i]])) as Record<(typeof FUNNEL_STEPS)[number], number>;

  it('reports a conversion against the previous step and a share of the cohort', () => {
    const steps = buildFunnelSteps(counts([100, 80, 60, 30, 15, 6, 3]));
    expect(steps.map((s) => s.conversionFromPrev)).toEqual([null, 80, 75, 50, 50, 40, 50]);
    expect(steps.map((s) => s.shareOfCohort)).toEqual([100, 80, 60, 30, 15, 6, 3]);
  });

  it('is 0, never NaN or Infinity, when a step has nothing before it', () => {
    const steps = buildFunnelSteps(counts([0, 0, 0, 0, 0, 0, 0]));
    for (const s of steps) {
      expect(Number.isFinite(s.shareOfCohort)).toBe(true);
      if (s.conversionFromPrev !== null) expect(s.conversionFromPrev).toBe(0);
    }
  });

  it('has a condition for every step, and the first narrows nothing', () => {
    const c = funnelConditions();
    expect(Object.keys(c)).toEqual([...FUNNEL_STEPS]);
    expect(c.created).toEqual({});
  });

  it('rounds the rate to one decimal in the percentage', () => {
    expect(buildFunnelSteps(counts([3, 1, 1, 1, 1, 1, 1]))[1].conversionFromPrev).toBe(33.3);
  });
});

describe('helpers', () => {
  it('rate guards a zero denominator', () => {
    expect(rate(1, 0)).toBe(0);
    expect(rate(1, 4)).toBe(0.25);
  });

  it('meanRounded is null for none and rounds otherwise', () => {
    expect(meanRounded([])).toBeNull();
    expect(meanRounded([1, 2])).toBe(2);
    expect(meanRounded([10, 20, 30])).toBe(20);
  });

  it('dateRangeOf spans the whole of the end day and rejects garbage', () => {
    expect(dateRangeOf(null, null)).toBeUndefined();
    const r = dateRangeOf('2026-10-01', '2026-10-02')!;
    expect(r.gte).toEqual(new Date('2026-10-01'));
    expect(r.lte!.getHours()).toBe(23);
    expect(() => dateRangeOf('not-a-date', null)).toThrowError();
    try { dateRangeOf('nope', null); } catch (e) { expect(isDomainError(e) && e.code).toBe('invalid_input'); }
  });
});
