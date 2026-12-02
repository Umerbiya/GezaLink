/**
 * The bank-account form as pure functions (S4.1), so `billing.test.ts` can pin it to the service: the same limits and the same
 * alphabet for an account number, and a sort order that defaults to the end of the list.
 */
import type { BankAccount, BankAccountInput, BankAccountKindValue } from '@Gezalink/api/modules/billing';

export interface AccountDraft {
  bank_name: string;
  account_name: string;
  account_number: string;
  kind: BankAccountKindValue;
  sort_order: string;
}

export const EMPTY_ACCOUNT: AccountDraft = { bank_name: '', account_name: '', account_number: '', kind: 'bank', sort_order: '' };

export const KIND_WORDING: Record<BankAccountKindValue, string> = { bank: 'Bank account', wallet: 'Mobile wallet' };

/** A bank account number or a wallet's phone number: the service's alphabet and length. */
const NUMBER = /^[0-9A-Za-z][0-9A-Za-z \-/]{2,39}$/;

export function accountDraft(a: BankAccount): AccountDraft {
  return { bank_name: a.bank_name, account_name: a.account_name, account_number: a.account_number, kind: a.kind, sort_order: String(a.sort_order) };
}

/** The values for the action, or the bare code of what is wrong (a key of `BILLING_ERRORS`). A blank order goes to the end of the list. */
export function accountFromDraft(d: AccountDraft, isActive: boolean, nextOrder: number): { values: BankAccountInput } | { error: string } {
  const bank = d.bank_name.trim();
  const name = d.account_name.trim();
  const number = d.account_number.trim().replace(/\s+/g, ' ');
  if (bank === '' || bank.length > 80) return { error: 'invalid_bank_name' };
  if (name === '' || name.length > 120) return { error: 'invalid_account_name' };
  if (!NUMBER.test(number)) return { error: 'invalid_account_number' };
  if (d.kind !== 'bank' && d.kind !== 'wallet') return { error: 'invalid_account_kind' };
  const order = d.sort_order.trim() === '' ? nextOrder : Number(d.sort_order.trim());
  if (!Number.isInteger(order) || order < 0 || order > 10000) return { error: 'invalid_sort_order' };
  return { values: { bank_name: bank, account_name: name, account_number: number, kind: d.kind, is_active: isActive, sort_order: order } };
}

/** Where a new account goes when no order is given: ten after the last one. */
export function nextSortOrder(accounts: readonly BankAccount[]): number {
  return Math.min(10000, accounts.reduce((m, a) => Math.max(m, a.sort_order), 0) + 10);
}
