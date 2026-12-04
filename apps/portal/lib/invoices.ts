/**
 * The vocabulary of "Invoices" in the member's account (S4.7), as pure data and functions so `invoices.test.ts` can pin it and the
 * component stays layout only. Client components cannot import a module's index (it is server code), so the TIN rule is restated here
 * and the test holds it to the service's `TIN_PATTERN`.
 */

/** The refusals the page meets, each with a sentence in `invoices.errors` (en and am). */
export const INVOICE_ERROR_CODES = [
  'invalid_tin',
  'invalid_billing_name',
  'invalid_address',
  'invoice_pdf_pending',
  'invoice_pdf_unavailable',
  'invoice_not_found',
  'invalid_locale',
  'account_suspended',
  'forbidden',
] as const;

/** `errors.<code>` for a code the page has a sentence for, else `errors.generic`. The code travels in `message` (bare, stable). */
export function invoiceErrorKey(error: { code?: string; message?: string } | null | undefined): string {
  if (error?.code === 'UNAUTHENTICATED') return 'errors.UNAUTHENTICATED';
  const code = error?.message ?? '';
  return `errors.${(INVOICE_ERROR_CODES as readonly string[]).includes(code) ? code : 'generic'}`;
}

/** Letters, digits and dashes, 5 to 20 characters; empty means "none", which is allowed. */
export const TIN_RULE = /^[0-9A-Za-z-]{5,20}$/;

export function tinProblem(tin: string): 'invalid_tin' | null {
  const t = tin.trim();
  return t === '' || TIN_RULE.test(t) ? null : 'invalid_tin';
}

export const DETAILS_LIMITS = { name: 160, address: 300, tin: 20 } as const;

/** The first problem with the form, as the bare code the service would refuse it with; `null` when it would pass. */
export function detailsProblem(d: { legal_name: string; tin: string; address: string }): string | null {
  if (d.legal_name.trim().length > DETAILS_LIMITS.name) return 'invalid_billing_name';
  if (d.address.trim().length > DETAILS_LIMITS.address) return 'invalid_address';
  return tinProblem(d.tin);
}
