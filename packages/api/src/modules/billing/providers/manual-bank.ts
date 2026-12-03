/**
 * `ManualBankProvider` — the only shipped `PaymentProvider` (S4.2, spec monetization §2, decision D6).
 *
 * `startPayment` never moves money itself: it reads the active `company_bank_accounts` (RLS already narrows an
 * `authenticated` read to the active ones for anybody who is not Admin or Finance — S4.1's open item, closed by this
 * migration's `company_bank_accounts_select_active` policy) and hands back instructions plus the order's `reference`,
 * which the buyer puts in the transfer reason. Finance matches the transfer by that reference, by hand; there is no
 * webhook (`handleCallback` is omitted on purpose).
 */

import type { Tx } from '../../../core/tx';
import type { PayableOrder, PaymentProvider, ProviderBankAccount, StartPaymentResult } from './index';

async function activeAccounts(tx: Tx): Promise<ProviderBankAccount[]> {
  // permissions: n/a — RLS already limits an authenticated, non-staff read of company_bank_accounts to active rows
  // (company_bank_accounts_select_active); this query only makes that filter explicit for anyone who is staff too.
  const rows = await tx.$queryRaw<ProviderBankAccount[]>`
    SELECT id, bank_name, account_name, account_number, kind::text AS kind
      FROM public.company_bank_accounts WHERE is_active ORDER BY sort_order, bank_name`;
  return rows;
}

export class ManualBankProvider implements PaymentProvider {
  readonly id = 'manual_bank' as const;

  constructor(private readonly tx: Tx) {}

  async startPayment(order: PayableOrder): Promise<StartPaymentResult> {
    const accounts = await activeAccounts(this.tx);
    return { kind: 'instructions', accounts, reference: order.reference };
  }
}

export function manualBankProvider(tx: Tx): ManualBankProvider {
  return new ManualBankProvider(tx);
}
