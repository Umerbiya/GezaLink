/**
 * `billing` — the company bank accounts and wallets (S4.1, spec monetization §2 and §8).
 *
 * Where a buyer sends a manual transfer (decision D6), shown at checkout by `sort_order`. They replace the v1
 * `boost_bank_accounts` and `company_payment_accounts` (the migration moved and de-duplicated the rows). An account is
 * deactivated, never deleted: a past order can name it.
 *
 * Staff read (Admin and Finance, asked as `payment.confirm`); Admin writes (`bank_account.manage`).
 * Refusals: `account_not_found`, `account_number_taken` (the same number, ignoring spaces, dashes and case), `invalid_bank_name`,
 * `invalid_account_name`, `invalid_account_number`, `invalid_account_kind`, `invalid_sort_order`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';

export type BankAccountKindValue = 'bank' | 'wallet';

export interface BankAccount {
  id: string;
  bank_name: string;
  account_name: string;
  account_number: string;
  kind: BankAccountKindValue;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface BankAccountInput {
  bank_name: string;
  account_name: string;
  account_number: string;
  kind: BankAccountKindValue;
  is_active?: boolean;
  sort_order?: number;
}

interface Row extends Omit<BankAccount, 'created_at' | 'updated_at'> {
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = `id, bank_name, account_name, account_number, kind::text AS kind, is_active, sort_order, created_at, updated_at`;
const shape = (r: Row): BankAccount => ({ ...r, created_at: r.created_at.toISOString(), updated_at: r.updated_at.toISOString() });

/** A bank account number or a wallet's phone number: letters, digits, spaces, dashes and slashes. Matches the unique key's alphabet. */
export const ACCOUNT_NUMBER_PATTERN = /^[0-9A-Za-z][0-9A-Za-z \-/]{2,39}$/;

function clean(i: BankAccountInput): Required<BankAccountInput> {
  const bank = (i.bank_name ?? '').trim();
  const name = (i.account_name ?? '').trim();
  const number = (i.account_number ?? '').trim().replace(/\s+/g, ' ');
  if (bank === '' || bank.length > 80) throw new DomainError('invalid_bank_name');
  if (name === '' || name.length > 120) throw new DomainError('invalid_account_name');
  if (!ACCOUNT_NUMBER_PATTERN.test(number)) throw new DomainError('invalid_account_number');
  if (i.kind !== 'bank' && i.kind !== 'wallet') throw new DomainError('invalid_account_kind');
  const sort = i.sort_order ?? 0;
  if (!Number.isInteger(sort) || sort < 0 || sort > 10000) throw new DomainError('invalid_sort_order');
  return { bank_name: bank, account_name: name, account_number: number, kind: i.kind, is_active: i.is_active ?? true, sort_order: sort };
}

/** Is another account already using this number? (`exceptId` is the row being edited.) */
async function numberTaken(tx: Tx, number: string, exceptId: string | null): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM public.company_bank_accounts
     WHERE regexp_replace(lower(account_number), '[^a-z0-9]', '', 'g') = regexp_replace(lower(${number}), '[^a-z0-9]', '', 'g')
       AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)
     LIMIT 1`;
  return rows.length > 0;
}

/** Every account, in checkout order (inactive ones too). Admin and Finance. */
export async function listBankAccounts(tx: Tx, actor: Actor): Promise<BankAccount[]> {
  assertCouldAct(actor, 'payment.confirm', 'read the bank accounts');
  const rows = await tx.$queryRawUnsafe<Row[]>(`SELECT ${COLUMNS} FROM public.company_bank_accounts ORDER BY is_active DESC, sort_order, created_at`);
  return rows.map(shape);
}

export async function createBankAccount(tx: Tx, actor: Actor, input: BankAccountInput): Promise<BankAccount> {
  assertCan(actor, 'bank_account.manage');
  const v = clean(input);
  if (await numberTaken(tx, v.account_number, null)) throw new DomainError('account_number_taken');
  const rows = await tx.$queryRawUnsafe<Row[]>(
    `INSERT INTO public.company_bank_accounts (bank_name, account_name, account_number, kind, is_active, sort_order)
     VALUES ($1, $2, $3, $4::"BankAccountKind", $5, $6::int) RETURNING ${COLUMNS}`,
    v.bank_name, v.account_name, v.account_number, v.kind, v.is_active, v.sort_order,
  );
  return shape(rows[0]!);
}

/** Edits an account. Every field is sent (the form posts the whole row); `is_active: false` is how it is retired. */
export async function updateBankAccount(tx: Tx, actor: Actor, input: { id: string; values: BankAccountInput }): Promise<BankAccount> {
  assertCan(actor, 'bank_account.manage');
  const v = clean(input.values);
  const exists = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.company_bank_accounts WHERE id = ${input.id}::uuid`;
  if (exists.length === 0) throw new DomainError('account_not_found');
  if (await numberTaken(tx, v.account_number, input.id)) throw new DomainError('account_number_taken');
  const rows = await tx.$queryRawUnsafe<Row[]>(
    `UPDATE public.company_bank_accounts SET bank_name = $2, account_name = $3, account_number = $4, kind = $5::"BankAccountKind",
            is_active = $6, sort_order = $7::int
      WHERE id = $1::uuid RETURNING ${COLUMNS}`,
    input.id, v.bank_name, v.account_name, v.account_number, v.kind, v.is_active, v.sort_order,
  );
  if (rows.length === 0) throw new DomainError('account_not_found');
  return shape(rows[0]!);
}
