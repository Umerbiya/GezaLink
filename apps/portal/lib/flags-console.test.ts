import { featureFlagAudienceSchema } from '@Gezalink/core-sdk';
import { describe, expect, it } from 'vitest';

import { buildAudience, describeAudience, draftOf, isDirty, parseProfileIds } from './flags-console';

const ID = '123e4567-e89b-42d3-a456-426614174000';
const ID2 = '223e4567-e89b-42d3-a456-426614174000';

describe('buildAudience', () => {
  it('an empty draft is on for everyone', () => {
    expect(buildAudience({ roles: [], percent: '', profileIds: '' })).toEqual({ ok: true, audience: {} });
  });

  it('builds roles, percent and ids, in a stable order', () => {
    const r = buildAudience({ roles: ['user', 'admin'], percent: ' 10 ', profileIds: `${ID}\n${ID2}, ${ID}` });
    expect(r).toEqual({ ok: true, audience: { roles: ['admin', 'user'], percent: 10, profile_ids: [ID, ID2] } });
  });

  it.each([['-1'], ['101'], ['1.5'], ['ten']])('refuses the percentage %s', (percent) => {
    expect(buildAudience({ roles: [], percent, profileIds: '' }).ok).toBe(false);
  });

  it('accepts 0 and 100, refuses a role that is not offered and an id that is not a UUID', () => {
    expect(buildAudience({ roles: [], percent: '0', profileIds: '' }).ok).toBe(true);
    expect(buildAudience({ roles: [], percent: '100', profileIds: '' }).ok).toBe(true);
    expect(buildAudience({ roles: ['owner'], percent: '', profileIds: '' }).ok).toBe(false);
    expect(buildAudience({ roles: [], percent: '', profileIds: 'abc' }).ok).toBe(false);
  });

  it('never builds something the evaluator would read as off for everyone', () => {
    const drafts = [
      { roles: [], percent: '', profileIds: '' },
      { roles: ['moderator'], percent: '', profileIds: '' },
      { roles: [], percent: '0', profileIds: '' },
      { roles: ['admin', 'finance'], percent: '25', profileIds: ID },
    ];
    for (const draft of drafts) {
      const built = buildAudience(draft);
      expect(built.ok).toBe(true);
      if (built.ok) expect(featureFlagAudienceSchema.safeParse(built.audience).success, JSON.stringify(draft)).toBe(true);
    }
  });
});

describe('describeAudience', () => {
  it('says it plainly', () => {
    expect(describeAudience(false, { roles: ['admin'] })).toBe('Off for everyone');
    expect(describeAudience(true, {})).toBe('On for everyone');
    expect(describeAudience(true, { roles: ['admin'] })).toBe('On for Admin');
    expect(describeAudience(true, { roles: ['admin', 'moderator'], percent: 10, profile_ids: [ID, ID2] })).toBe(
      'On for Admin and Moderator, 10% of members and 2 named people',
    );
    expect(describeAudience(true, { profile_ids: [ID] })).toBe('On for 1 named person');
  });
});

describe('the draft', () => {
  it('round trips a saved audience and is not dirty until it changes', () => {
    const saved = { enabled: true, audience: { roles: ['moderator', 'admin'], percent: 5, profile_ids: [ID] } };
    const draft = draftOf(saved.audience);
    expect(isDirty(saved, true, draft)).toBe(false);
    expect(isDirty(saved, false, draft)).toBe(true);
    expect(isDirty(saved, true, { ...draft, percent: '6' })).toBe(true);
    expect(isDirty(saved, true, { ...draft, roles: ['admin'] })).toBe(true);
    expect(isDirty(saved, true, { ...draft, percent: 'x' })).toBe(true);
  });

  it('parses ids split by any separator, once each', () => {
    expect(parseProfileIds(`${ID.toUpperCase()}\n ${ID} ;${ID2}`)).toEqual([ID, ID2]);
  });
});
