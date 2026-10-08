import { describe, expect, it } from 'vitest';

import { describeOutcome, oversightQuery, parseOversightParams } from './oversight-meta';

const ID = '3f0c1f6e-9a4b-4d7e-8f21-0c5b7d9e1a22';

describe('parseOversightParams', () => {
  it('reads valid values', () => {
    expect(parseOversightParams({ status: 'paused', city: ID, advisor: ID, minAge: '7', needsReassignment: '1' })).toMatchObject({
      status: 'paused', cityId: ID, advisorId: ID, minAgeDays: 7, needsReassignment: true,
    });
  });

  it('drops anything malformed instead of throwing', () => {
    const f = parseOversightParams({ status: 'bogus', city: 'not-a-uuid', subCity: "x'; drop", minAge: '-3' });
    expect(f).toMatchObject({ status: null, cityId: null, subCityId: null, minAgeDays: null, needsReassignment: false });
  });

  it('takes the first of a repeated key', () => {
    expect(parseOversightParams({ status: ['active', 'paused'] }).status).toBe('active');
  });
});

describe('oversightQuery', () => {
  it('is empty for the default list, so the clean URL is the default', () => {
    expect(oversightQuery({ status: 'open' })).toBe('');
    expect(oversightQuery({})).toBe('');
  });

  it('round-trips through parseOversightParams', () => {
    const q = oversightQuery({ status: 'active', advisorId: ID, minAgeDays: 14, needsReassignment: true });
    const parsed = parseOversightParams(Object.fromEntries(new URLSearchParams(q)));
    expect(parsed).toMatchObject({ status: 'active', advisorId: ID, minAgeDays: 14, needsReassignment: true });
  });
});

describe('describeOutcome', () => {
  it('explains the known codes and passes unknown ones through verbatim', () => {
    expect(describeOutcome('assignment_conflict')).toMatch(/efresh/);
    expect(describeOutcome('some_new_code')).toBe('some_new_code');
    expect(describeOutcome(null)).toBe('');
  });
});
