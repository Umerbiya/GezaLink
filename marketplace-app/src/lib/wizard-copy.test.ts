import { describe, expect, it } from '@jest/globals';

import { messages } from '@/i18n/messages';
import { emptyValues, validateStep, WIZARD_STEPS } from '@/lib/listing-wizard';
import { fieldLabelKey } from '@/lib/wizard-copy';

describe('fieldLabelKey', () => {
  it('has a real label for every field a step can flag', () => {
    const found = new Set<string>();
    const v = { ...emptyValues(), lat: 1 };
    for (const s of WIZARD_STEPS) for (const f of Object.keys(validateStep(s, v, { photoCount: 0 }))) found.add(f);
    expect(found.size).toBeGreaterThan(0);
    for (const f of found) expect(messages.en[fieldLabelKey(f, 'rent')]).toBeTruthy();
  });

  it('names the price by purpose', () => {
    expect(fieldLabelKey('price', 'sale')).toBe('wizard.field.priceSale');
    expect(fieldLabelKey('price', 'rent')).toBe('wizard.field.priceRent');
  });
});
