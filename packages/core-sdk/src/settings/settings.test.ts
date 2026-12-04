import { describe, expect, it } from 'vitest';

import {
  SETTING_FIELDS,
  SETTING_GROUPS,
  WORD_LIST_MAX_ENTRIES,
  changedSettings,
  describeChanges,
  fieldsOf,
  formatSettingValue,
  normalizeWordList,
  patchNeedsReason,
  settingField,
  settingsOf,
  validateSetting,
  validateSettingsPatch,
} from './index';

const field = (key: string) => {
  const f = settingField(key);
  if (!f) throw new Error(key);
  return f;
};

describe('the registry', () => {
  it('has unique keys and every field sits in a declared group', () => {
    const keys = SETTING_FIELDS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    const groups = new Set(SETTING_GROUPS.map((g) => g.id));
    for (const f of SETTING_FIELDS) expect(groups.has(f.group), f.key).toBe(true);
  });

  it('every group has at least one field, and numbers carry bounds', () => {
    for (const g of SETTING_GROUPS) expect(fieldsOf(g.id).length, g.id).toBeGreaterThan(0);
    for (const f of SETTING_FIELDS.filter((x) => x.kind === 'int' || x.kind === 'decimal')) {
      expect(f.min, f.key).toBeTypeOf('number');
      expect(f.max, f.key).toBeTypeOf('number');
    }
  });

  it('only the billing switch needs a reason', () => {
    expect(SETTING_FIELDS.filter((f) => f.requiresReason).map((f) => f.key)).toEqual(['billing_enforce']);
  });
});

describe('validateSetting', () => {
  it('accepts the bounds and refuses just outside them', () => {
    expect(validateSetting(field('offer_counter_cap'), 1).ok).toBe(true);
    expect(validateSetting(field('offer_counter_cap'), 50).ok).toBe(true);
    expect(validateSetting(field('offer_counter_cap'), 0).ok).toBe(false);
    expect(validateSetting(field('offer_counter_cap'), 51).ok).toBe(false);
    expect(validateSetting(field('offer_response_hours'), 720).ok).toBe(true);
    expect(validateSetting(field('offer_response_hours'), 721).ok).toBe(false);
  });

  it('refuses a fraction where a whole number is wanted, and a string, NaN and Infinity', () => {
    expect(validateSetting(field('offer_counter_cap'), 2.5)).toEqual({ ok: false, error: 'Counter-offers per side must be a whole number between 1 and 50.' });
    for (const v of ['3', Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
      expect(validateSetting(field('offer_counter_cap'), v).ok, String(v)).toBe(false);
    }
  });

  it('refuses more decimals than the column stores instead of rounding', () => {
    expect(validateSetting(field('spot_check_rate'), 0.125).ok).toBe(true);
    expect(validateSetting(field('spot_check_rate'), 0.1255).ok).toBe(false);
    expect(validateSetting(field('vat_rate'), 0.1525).ok).toBe(true);
    expect(validateSetting(field('vat_rate'), 0.15251).ok).toBe(false);
    expect(validateSetting(field('badge_fast_reply_hours'), 0.5).ok).toBe(true);
    expect(validateSetting(field('badge_fast_reply_hours'), 0).ok).toBe(false);
    expect(validateSetting(field('badge_fast_reply_hours'), 4.123).ok).toBe(false);
  });

  it('takes only a real boolean for a switch', () => {
    expect(validateSetting(field('billing_enforce'), true)).toEqual({ ok: true, value: true });
    expect(validateSetting(field('billing_enforce'), 'true').ok).toBe(false);
    expect(validateSetting(field('billing_enforce'), 1).ok).toBe(false);
  });

  it('cleans a word list: trims, drops blanks, and drops repeats in any letter case', () => {
    expect(validateSetting(field('banned_words_en'), ['  Western   Union ', '', 'western union', 'Bitcoin'])).toEqual({
      ok: true,
      value: ['Western Union', 'Bitcoin'],
    });
    expect(validateSetting(field('banned_words_am'), []).ok).toBe(true);
  });

  it('bounds a word list', () => {
    const many = Array.from({ length: WORD_LIST_MAX_ENTRIES + 1 }, (_, i) => `word ${i}`);
    expect(validateSetting(field('banned_words_en'), many).ok).toBe(false);
    expect(validateSetting(field('banned_words_en'), ['x'.repeat(81)]).ok).toBe(false);
    expect(validateSetting(field('banned_words_en'), 'a, b').ok).toBe(false);
  });

  it('treats blank contact text as cleared, and checks the phone shape', () => {
    expect(validateSetting(field('company_whatsapp'), '   ')).toEqual({ ok: true, value: null });
    expect(validateSetting(field('company_whatsapp'), ' wa.me/251911234567 ')).toEqual({ ok: true, value: 'wa.me/251911234567' });
    expect(validateSetting(field('company_whatsapp'), 'a\u0000b').ok).toBe(false);
    expect(validateSetting(field('call_center_phone'), '+251960010010').ok).toBe(true);
    expect(validateSetting(field('call_center_phone'), 'call me').ok).toBe(false);
    expect(validateSetting(field('call_center_phone'), '')).toEqual({ ok: true, value: null });
  });
});

describe('validateSettingsPatch', () => {
  it('returns the normalized values when all pass', () => {
    expect(validateSettingsPatch({ offer_counter_cap: 4, company_telegram: ' @gezalink ' })).toEqual({
      ok: true,
      data: { offer_counter_cap: 4, company_telegram: '@gezalink' },
    });
  });

  it('collects every error, and names a key that is not a setting', () => {
    const r = validateSettingsPatch({ offer_counter_cap: 0, vat_rate: 2, id: 'x', boost_cap_per_subcity: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual(['boost_cap_per_subcity', 'id', 'offer_counter_cap', 'vat_rate']);
      expect(r.errors.id).toBe('unknown_setting');
    }
  });
});

describe('changes', () => {
  it('changedSettings keeps only the differences, comparing lists by content', () => {
    const current = { offer_counter_cap: 3, banned_words_en: ['a', 'b'], company_telegram: null };
    expect(changedSettings(current, { offer_counter_cap: 3, banned_words_en: ['a', 'b'], company_telegram: null })).toEqual({});
    expect(changedSettings(current, { offer_counter_cap: 4, banned_words_en: ['a', 'b'], company_telegram: '@x' })).toEqual({
      offer_counter_cap: 4,
      company_telegram: '@x',
    });
    expect(changedSettings(current, { banned_words_en: ['b', 'a'] })).toEqual({ banned_words_en: ['b', 'a'] });
  });

  it('patchNeedsReason is true only when the billing switch really flips', () => {
    expect(patchNeedsReason({ billing_enforce: false }, { billing_enforce: true })).toBe(true);
    expect(patchNeedsReason({ billing_enforce: false }, { billing_enforce: false })).toBe(false);
    expect(patchNeedsReason({ billing_enforce: false }, { offer_counter_cap: 5 })).toBe(false);
  });

  it('describeChanges words the change in the registry order, with the words added and removed', () => {
    const changes = describeChanges(
      { vat_rate: 0.15, billing_enforce: false, banned_words_en: ['a', 'b'], offer_counter_cap: 3 },
      { vat_rate: 0.2, billing_enforce: true, banned_words_en: ['b', 'c'], offer_counter_cap: 3 },
    );
    expect(changes.map((c) => c.key)).toEqual(['billing_enforce', 'vat_rate', 'banned_words_en']);
    expect(changes[0]).toMatchObject({ from: 'off', to: 'on' });
    expect(changes[1]).toMatchObject({ from: '15%', to: '20%' });
    expect(changes[2]).toMatchObject({ added: ['c'], removed: ['a'] });
  });

  it('formatSettingValue', () => {
    expect(formatSettingValue(field('vat_rate'), 0.1525)).toBe('15.25%');
    expect(formatSettingValue(field('company_telegram'), null)).toBe('not set');
    expect(formatSettingValue(field('banned_words_en'), [])).toBe('empty');
    expect(formatSettingValue(field('banned_words_en'), ['x'])).toBe('1 entry');
    expect(formatSettingValue(field('offer_counter_cap'), 3)).toBe('3');
  });

  it('settingsOf keeps only settings and reads numeric strings as numbers', () => {
    expect(settingsOf({ id: 'x', vat_rate: '0.1500', offer_counter_cap: 3, company_telegram: null, created_at: 'now' })).toEqual({
      vat_rate: 0.15,
      offer_counter_cap: 3,
      company_telegram: null,
    });
  });

  it('normalizeWordList accepts a textarea', () => {
    expect(normalizeWordList('a\r\n\n B \nb')).toEqual(['a', 'B']);
  });
});
