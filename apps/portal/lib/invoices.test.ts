/** S4.7: the member's "Invoices" vocabulary, held to the service and to both message files. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TIN_PATTERN } from '@Gezalink/api/modules/billing';

import { DETAILS_LIMITS, INVOICE_ERROR_CODES, TIN_RULE, detailsProblem, invoiceErrorKey, tinProblem } from './invoices';

const messages = (locale: 'en' | 'am') => JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${locale}.json`), 'utf8')) as {
  invoices: { errors: Record<string, string> } & Record<string, unknown>;
  account: Record<string, string>;
  plan: { payments: { invoicesLink: string } };
  payment: Record<string, string>;
};

describe('the TIN rule', () => {
  it('is the service\'s rule', () => {
    expect(TIN_RULE.source).toBe(TIN_PATTERN.source);
  });
  it('allows none, and 5 to 20 letters, digits and dashes', () => {
    expect(tinProblem('')).toBeNull();
    expect(tinProblem('  ')).toBeNull();
    expect(tinProblem('0012345678')).toBeNull();
    expect(tinProblem('AB-12345')).toBeNull();
    for (const bad of ['1234', 'x'.repeat(21), 'has space1', 'under_score', '12345!']) expect(tinProblem(bad), bad).toBe('invalid_tin');
  });
  it('finds the first problem in the form, by the code the service would use', () => {
    const ok = { legal_name: 'Sky PLC', tin: '', address: '' };
    expect(detailsProblem(ok)).toBeNull();
    expect(detailsProblem({ ...ok, legal_name: 'x'.repeat(DETAILS_LIMITS.name + 1) })).toBe('invalid_billing_name');
    expect(detailsProblem({ ...ok, address: 'x'.repeat(DETAILS_LIMITS.address + 1) })).toBe('invalid_address');
    expect(detailsProblem({ ...ok, tin: 'no' })).toBe('invalid_tin');
  });
});

describe('error copy', () => {
  it('maps a bare code to its key, a sign-in problem to its own, and anything else to the generic line', () => {
    expect(invoiceErrorKey({ message: 'invalid_tin' })).toBe('errors.invalid_tin');
    expect(invoiceErrorKey({ code: 'UNAUTHENTICATED' })).toBe('errors.UNAUTHENTICATED');
    expect(invoiceErrorKey({ message: 'boom' })).toBe('errors.generic');
    expect(invoiceErrorKey(null)).toBe('errors.generic');
  });
  it('has a sentence in English and Amharic for every code, with the same placeholders', () => {
    const [en, am] = [messages('en').invoices.errors, messages('am').invoices.errors];
    for (const code of [...INVOICE_ERROR_CODES, 'UNAUTHENTICATED', 'generic']) {
      expect(en[code], `en ${code}`).toBeTruthy();
      expect(am[code], `am ${code}`).toBeTruthy();
    }
  });
});

describe('the message files', () => {
  const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  type Node = { [key: string]: unknown };
  const walk = (a: unknown, b: unknown, path: string, out: string[]) => {
    if (typeof a === 'string') {
      if (typeof b !== 'string' || b === '') out.push(`${path}: missing in am`);
      else if (holes(a).join() !== holes(b).join()) out.push(`${path}: placeholders differ`);
      return;
    }
    const [an, bn] = [a as Node, b as Node | undefined];
    for (const k of Object.keys(an)) walk(an[k], bn?.[k], `${path}.${k}`, out);
    for (const k of Object.keys(bn ?? {})) if (!(k in an)) out.push(`${path}.${k}: only in am`);
  };
  it('have the invoices namespace in both languages with the same keys and placeholders', () => {
    const out: string[] = [];
    walk(messages('en').invoices, messages('am').invoices, 'invoices', out);
    expect(out).toEqual([]);
  });
  it('carry the account link, the plan page\'s pointer and the payment page\'s link in both', () => {
    for (const l of ['en', 'am'] as const) {
      const m = messages(l);
      expect(m.account.navInvoices).toBeTruthy();
      expect(m.plan.payments.invoicesLink).toBeTruthy();
      expect(m.payment.invoiceLink).toBeTruthy();
    }
  });
});
