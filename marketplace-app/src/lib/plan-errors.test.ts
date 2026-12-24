import { CONTRACTS } from '@Gezalink/api-client';
import { describe, expect, it } from '@jest/globals';

import { messages, type MessageKey } from '@/i18n/messages';
import { PLAN_ERROR_MESSAGES, planErrorMessage } from '@/lib/plan-errors';

const NAMES = [
  'billing.getPricing',
  'billing.getMyPlan',
  'billing.subscribe',
  'billing.renewPlan',
  'billing.upgradePlan',
  'billing.downgradePlan',
  'billing.cancelPlan',
  'billing.listMyInvoices',
  'billing.getInvoiceDownload',
  'billing.getBillingDetails',
  'billing.saveBillingDetails',
  'identity.getMyAgency',
  'identity.isAgencySlugAvailable',
  'identity.becomeAgency',
  'identity.updateAgency',
  'identity.requestAgencyImageUpload',
] as const;
const GENERIC = new Set(['invalid_input', 'internal_error']);

describe('plan, invoice and agency error copy', () => {
  const codes: string[] = [...new Set(NAMES.flatMap((n): string[] => [...CONTRACTS[n].errors]))].filter((c) => !GENERIC.has(c)).sort();

  it('names every code these contracts can answer, and nothing else (unauthenticated is the universal one)', () => {
    const wanted = [...codes, 'unauthenticated'].filter((c, i, a) => a.indexOf(c) === i);
    expect(wanted.filter((c) => !(c in PLAN_ERROR_MESSAGES))).toEqual([]);
    expect(Object.keys(PLAN_ERROR_MESSAGES).filter((c) => !wanted.includes(c))).toEqual([]);
  });

  it.each(Object.keys(PLAN_ERROR_MESSAGES))('%s has the same English in the map and the catalog, and an Amharic line', (code) => {
    const key = `planError.${code}` as MessageKey;
    expect(messages.en[key]).toBe(PLAN_ERROR_MESSAGES[code]);
    expect(String(messages.am[key]).length).toBeGreaterThan(0);
  });

  it('answers a transport failure, a known code and an unknown one', () => {
    const t = (key: MessageKey) => messages.en[key] ?? key;
    expect(planErrorMessage({ message: 'network_error' }, t)).toBe(messages.en['planError.network_error']);
    expect(planErrorMessage({ message: 'slug_taken' }, t)).toBe(PLAN_ERROR_MESSAGES.slug_taken);
    expect(planErrorMessage({ message: 'something_new' }, t)).toBe(messages.en['planError.generic']);
    expect(planErrorMessage(null, t)).toBe(messages.en['planError.generic']);
  });

  it('follows the copy rules in both languages: no exclamation mark, no emoji', () => {
    for (const lang of ['en', 'am'] as const) {
      const offending = Object.entries(messages[lang])
        .filter(([key]) => /^(plan|planError|invoices|agency|onboarding\.role|onboarding\.slide|savedSearches\.frequency|account\.(plan|invoices|agency))/.test(key))
        .filter(([, text]) => /[!！]/.test(String(text)) || /\p{Extended_Pictographic}/u.test(String(text)))
        .map(([key]) => key);
      expect(offending).toEqual([]);
    }
  });

  it('has an Amharic line for every English string of this phase', () => {
    const missing = Object.keys(messages.en).filter(
      (k) => /^(plan|planError|invoices|agency|onboarding\.role|savedSearches\.frequency)/.test(k) && !String(messages.am[k as MessageKey] ?? '').length,
    );
    expect(missing).toEqual([]);
  });
});
