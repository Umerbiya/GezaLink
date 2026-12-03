/**
 * `billing/providers` — the payment provider adapter (S4.2, spec monetization §2, decision D6).
 *
 * `fulfilOrder` (`../orders.ts`) is provider-agnostic: a confirmed webhook from a future provider calls exactly the same
 * function the Finance "Confirm" button calls today. Only `ManualBankProvider` ships in S4.2; `chapa` and `telebirr` are
 * named in the id union so a later phase does not need a migration to add the column value, but have no implementation.
 */

export type PaymentProviderId = 'manual_bank' | 'chapa' | 'telebirr';

/** The minimal shape a provider needs to start a payment: enough to show instructions or build a redirect. */
export interface PayableOrder {
  id: string;
  reference: string;
  total: string;
  currency: string;
}

export type StartPaymentResult =
  | { kind: 'instructions'; accounts: ProviderBankAccount[]; reference: string }
  | { kind: 'redirect'; url: string };

export interface ProviderBankAccount {
  id: string;
  bank_name: string;
  account_name: string;
  account_number: string;
  kind: 'bank' | 'wallet';
}

export interface ProviderCallbackResult {
  orderId: string;
  status: 'paid' | 'failed';
  providerRef: string | null;
}

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  startPayment(order: PayableOrder): Promise<StartPaymentResult>;
  /** Webhooks, later. No shipped provider implements it in S4.2. */
  handleCallback?(req: unknown): Promise<ProviderCallbackResult>;
}

export { ManualBankProvider, manualBankProvider } from './manual-bank';
