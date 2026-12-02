import { describe, expect, it } from 'vitest';

import {
  checkSummaryLabel,
  decisionLabel,
  describeCheck,
  MODERATION_TABS,
  parsePage,
  parseTab,
  queueAge,
  rejectionLabel,
  splitRejection,
  REJECTION_REASONS,
  trustBadges,
} from './moderation';

describe('tabs', () => {
  it('are the four of the plan, in order', () => {
    expect(MODERATION_TABS.map((t) => t.label)).toEqual(['Pending', 'Spot-check', 'Rejected', 'Removed']);
  });
  it('parse the query, falling back to Pending for anything else', () => {
    expect(parseTab('removed')).toBe('removed');
    expect(parseTab(['rejected', 'pending'])).toBe('rejected');
    for (const bad of [undefined, '', 'all', 'REMOVED', "pending'; DROP TABLE listings"]) expect(parseTab(bad)).toBe('pending');
  });
  it('parse a page number, falling back to 1', () => {
    expect(parsePage('3')).toBe(3);
    for (const bad of [undefined, '0', '-2', '1.5', 'x', '99999999']) expect(parsePage(bad)).toBe(1);
  });
});

describe('rejection reasons', () => {
  it('are the spec codes (listing-lifecycle §2), `other` last', () => {
    expect(REJECTION_REASONS.map((r) => r.code)).toEqual([
      'incomplete_info', 'poor_photos', 'duplicate', 'misleading_price', 'prohibited_content', 'wrong_category', 'suspected_fraud', 'other',
    ]);
  });
  it('have a label, and an unknown code is shown readable rather than blank', () => {
    expect(rejectionLabel('poor_photos')).toBe('Poor photos');
    expect(rejectionLabel('some_new_code')).toBe('some new code');
  });
});

describe('splitRejection', () => {
  it('splits `code: note` at the first separator only', () => {
    expect(splitRejection('poor_photos')).toEqual({ code: 'poor_photos', note: null });
    expect(splitRejection('other: Add: a floor plan')).toEqual({ code: 'other', note: 'Add: a floor plan' });
    expect(splitRejection('')).toBeNull();
    expect(splitRejection(null)).toBeNull();
  });
});

describe('trust badges', () => {
  it('are derived from the verified kinds, by the names of the spec', () => {
    expect(trustBadges([])).toEqual([]);
    expect(trustBadges(['phone'])).toEqual(['phone_verified']);
    expect(trustBadges(['phone', 'identity'])).toEqual(['verified_owner', 'phone_verified']);
    expect(trustBadges(['business_license'])).toEqual(['verified_agency']);
    expect(trustBadges(['phone', 'identity', 'business_license'])).toEqual(['verified_agency', 'verified_owner', 'phone_verified']);
    expect(trustBadges(['something_new'])).toEqual([]);
  });
});

describe('queueAge', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  it.each([
    [10_000, 'just now', 'ok'],
    [5 * 60_000, '5m', 'ok'],
    [3 * 3_600_000, '3h', 'ok'],
    [23.9 * 3_600_000, '23h', 'ok'],
    [26 * 3_600_000, '1d 2h', 'slow'],
    [3 * 86_400_000, '3d', 'slow'],
    [3.1 * 86_400_000, '3d 2h', 'late'],
    [9 * 86_400_000 + 5 * 3_600_000, '9d', 'late'],
  ])('%d ms is %s (%s)', (ms, label, tone) => {
    expect(queueAge(ago(ms), now)).toEqual({ label, tone });
  });
  it('never goes negative when the clocks disagree', () => {
    expect(queueAge(new Date(now + 60_000), now)).toEqual({ label: 'just now', tone: 'ok' });
  });
});

describe('describeCheck', () => {
  it('says nothing for a pass', () => {
    for (const n of ['required_fields', 'text_policy', 'duplicate_photos', 'duplicate_listing', 'image_quality']) {
      expect(describeCheck(n, 'pass', {})).toEqual([]);
    }
  });
  it('names the missing fields', () => {
    expect(describeCheck('required_fields', 'fail', { missing: ['photos', 'sub_city'] })).toEqual(['Missing: photos, sub city']);
  });
  it('lists blocked words, flagged words and contacts', () => {
    const lines = describeCheck('text_policy', 'fail', {
      banned: ['western union'], flagged: ['guaranteed'], contacts: [{ kind: 'phone', text: '0911223344' }],
    });
    expect(lines).toEqual([
      'Blocked wording: western union', 'Flagged wording: guaranteed', 'Contact details in the text: "0911223344"',
    ]);
  });
  it('counts matched and unanalysed photos', () => {
    expect(describeCheck('duplicate_photos', 'warn', { matched_media_ids: ['a'], pending_media_ids: ['b', 'c'] })).toEqual([
      "1 photo also on another owner's live listing (compared below)",
      '2 photos not analysed yet. Re-run the checks in a few minutes.',
    ]);
  });
  it('shows the similar listing of the same owner', () => {
    expect(describeCheck('duplicate_listing', 'warn', { matches: [{ title: 'Bole 2 bed', similarity: 0.91 }] })).toEqual([
      'Looks like the lister\'s other listing "Bole 2 bed" (91% similar title)',
    ]);
  });
  it('explains a price outside the band, and a market too small to judge', () => {
    expect(describeCheck('price_sanity', 'warn', { below_market: true, band: { low: 5000, high: 270000 } })).toEqual([
      'Price is below the usual range (5000 to 270000 ETB)',
    ]);
    expect(describeCheck('price_sanity', 'warn', { below_market: false })).toEqual(['Price is above the usual range']);
    expect(describeCheck('price_sanity', 'pass', { insufficient_data: true, sample: 4 })).toEqual([
      'Not enough comparable listings to judge (4 found)',
    ]);
    expect(describeCheck('price_sanity', 'pass', {})).toEqual([]);
  });
  it('reports small, blank and unanalysed photos', () => {
    expect(describeCheck('image_quality', 'warn', {
      low_resolution_media_ids: ['a', 'b'], blank_media_ids: ['c'], pending_media_ids: ['d'], min_resolution: '800x600',
    })).toEqual(['2 photos below 800 x 600', '1 blank photo', '1 photo not analysed yet']);
  });
  it('does not throw on a check it does not know, or on malformed details', () => {
    expect(describeCheck('something_new', 'warn', {})).toEqual([]);
    expect(() => describeCheck('text_policy', 'fail', { banned: 'x', contacts: 5 })).not.toThrow();
  });
});

describe('labels', () => {
  it('summarize a run, and say so when there is none', () => {
    expect(checkSummaryLabel({ pass: 0, warn: 0, fail: 0 })).toBe('Not checked');
    expect(checkSummaryLabel({ pass: 4, warn: 1, fail: 1 })).toBe('1 fail, 1 warn, 4 pass');
    expect(checkSummaryLabel({ pass: 6, warn: 0, fail: 0 })).toBe('6 pass');
  });
  it('word the audit actions of the activity list', () => {
    expect(decisionLabel('listing_auto_published')).toBe('Published automatically');
    expect(decisionLabel('listing_price_changed')).toBe('listing price changed');
  });
});
