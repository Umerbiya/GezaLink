import { describe, expect, it } from '@jest/globals';

import { checkMessage, missingFields } from '@/lib/check-messages';
import { messages } from '@/i18n/messages';

const label = (f: string) => `<${f}>`;
const row = (check: string, status: 'pass' | 'warn' | 'fail', details: Record<string, unknown> = {}) => ({ check, status, details });

describe('checkMessage', () => {
  it('names the missing fields', () => {
    expect(checkMessage(row('required_fields', 'fail', { missing: ['title', 'photos'] }), label)).toEqual({
      key: 'wizard.review.msg.required_fields_fail',
      params: { fields: '<title>, <photos>' },
    });
    expect(missingFields(row('required_fields', 'fail', { missing: ['price'] }))).toEqual(['price']);
    expect(missingFields(row('text_policy', 'warn'))).toEqual([]);
  });

  it('says how many photos match, one or many', () => {
    expect(checkMessage(row('duplicate_photos', 'warn', { match_count: 1 }), label).key).toBe('wizard.review.msg.duplicate_photos_warn_one');
    expect(checkMessage(row('duplicate_photos', 'warn', { match_count: 3 }), label)).toEqual({
      key: 'wizard.review.msg.duplicate_photos_warn_many',
      params: { count: 3 },
    });
  });

  it('says whether the price is low or high', () => {
    expect(checkMessage(row('price_sanity', 'warn', { below_market: true }), label).key).toBe('wizard.review.msg.price_sanity_warn_low');
    expect(checkMessage(row('price_sanity', 'warn', { below_market: false }), label).key).toBe('wizard.review.msg.price_sanity_warn_high');
  });

  it('has a sentence, in both languages, for every outcome the six checks can give', () => {
    const outcomes: [string, 'pass' | 'warn' | 'fail', Record<string, unknown>][] = [
      ['required_fields', 'pass', {}],
      ['required_fields', 'fail', { missing: ['title'] }],
      ['text_policy', 'pass', {}],
      ['text_policy', 'warn', {}],
      ['text_policy', 'fail', {}],
      ['duplicate_photos', 'pass', {}],
      ['duplicate_photos', 'warn', { match_count: 2 }],
      ['duplicate_photos', 'fail', {}],
      ['duplicate_listing', 'pass', {}],
      ['duplicate_listing', 'warn', {}],
      ['price_sanity', 'pass', {}],
      ['price_sanity', 'warn', { below_market: true }],
      ['price_sanity', 'warn', { below_market: false }],
      ['image_quality', 'pass', {}],
      ['image_quality', 'warn', {}],
    ];
    for (const [check, status, details] of outcomes) {
      const { key } = checkMessage(row(check, status, details), label);
      expect(messages.en).toHaveProperty([key]);
      expect(messages.am).toHaveProperty([key]);
    }
  });
});
