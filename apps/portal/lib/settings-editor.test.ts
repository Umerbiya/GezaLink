import { SETTING_GROUPS, SETTING_FIELDS, settingField, validateSettingsPatch } from '@Gezalink/core-sdk/settings';
import { describe, expect, it } from 'vitest';

import { fromDraftValue, parseDraft, settingsErrorText, toDraft, toDraftValue } from './settings-editor';

const values = {
  billing_enforce: false, free_window_duration_days: 30, vat_rate: 0.15, premium_slots_per_page: 3, featured_slots_per_city: 4,
  spot_check_rate: 0.2, banned_words_en: ['western union', 'bitcoin'], banned_words_am: [], flagged_words_en: ['processing fee'], flagged_words_am: ['ኮሚሽን'],
  offer_counter_cap: 3, offer_response_hours: 72, reveal_daily_limit: 20, badge_fast_reply_hours: 4, badge_fast_reply_min_threads: 5,
  call_center_phone: '+251960010010', company_whatsapp: null, company_telegram: '@gezalink',
};

describe('the draft', () => {
  it('shows each saved value as editable text', () => {
    const draft = toDraft('moderation', values);
    expect(draft).toEqual({
      spot_check_rate: '0.2',
      banned_words_en: 'western union\nbitcoin',
      banned_words_am: '',
      flagged_words_en: 'processing fee',
      flagged_words_am: 'ኮሚሽን',
    });
    expect(toDraft('billing', values).billing_enforce).toBe(false);
    expect(toDraft('contact', values)).toEqual({ call_center_phone: '+251960010010', company_whatsapp: '', company_telegram: '@gezalink' });
  });

  it('a draft built from the saved values parses back to exactly them, for every group', () => {
    for (const group of SETTING_GROUPS) {
      const { values: parsed, errors } = parseDraft(group.id, toDraft(group.id, values));
      expect(errors, group.id).toEqual({});
      for (const field of SETTING_FIELDS.filter((f) => f.group === group.id)) {
        expect(parsed[field.key], field.key).toEqual(values[field.key as keyof typeof values]);
      }
    }
  });
});

describe('parseDraft', () => {
  it('names every field that is wrong, with the field label in the sentence', () => {
    const { errors } = parseDraft('offers', { offer_counter_cap: '0', offer_response_hours: '' });
    expect(errors).toEqual({
      offer_counter_cap: 'Counter-offers per side must be a whole number between 1 and 50.',
      offer_response_hours: 'Offer response time (hours) must be a whole number between 1 and 720.',
    });
  });

  it('cleans a word list the way the server will', () => {
    const { values: parsed } = parseDraft('moderation', { spot_check_rate: '0.25', banned_words_en: ' a \n\nA\nb', banned_words_am: '', flagged_words_en: '', flagged_words_am: '' });
    expect(parsed.banned_words_en).toEqual(['a', 'b']);
    expect(parsed.spot_check_rate).toBe(0.25);
  });

  it('a blank contact field clears it', () => {
    expect(parseDraft('contact', { call_center_phone: '', company_whatsapp: ' ', company_telegram: '' }).values).toEqual({
      call_center_phone: null, company_whatsapp: null, company_telegram: null,
    });
  });

  it('what the form accepts is what the action accepts (one validator, two callers)', () => {
    const { values: parsed } = parseDraft('billing', { billing_enforce: true, free_window_duration_days: '45', vat_rate: '0.15', premium_slots_per_page: '3', featured_slots_per_city: '4' });
    expect(validateSettingsPatch(parsed)).toEqual({ ok: true, data: parsed });
  });

  it('reads text as a number only after trimming, and never reads a switch from text', () => {
    const cap = settingField('offer_counter_cap')!;
    expect(fromDraftValue(cap, ' 4 ')).toBe(4);
    expect(fromDraftValue(cap, '')).toBeNaN();
    expect(fromDraftValue(settingField('billing_enforce')!, 'true')).toBe(false);
    expect(toDraftValue(cap, 4)).toBe('4');
  });
});

describe('settingsErrorText', () => {
  it('has a sentence for every code the door can raise', () => {
    for (const code of ['no_change', 'reason_required', 'unknown_setting', 'forbidden', 'anything else']) expect(settingsErrorText(code).length, code).toBeGreaterThan(10);
  });
});
