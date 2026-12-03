/**
 * `billing` — public surface.
 *
 * Re-export only what other modules may call.
 */

// S4.3: entitlements, the one gate for anything paid (replaces the S3.1 stubs).
export {
  DEFAULT_SLOT_DAYS,
  attachedListingSlot,
  consumeBoost,
  consumeListingSlot,
  expireDue,
  getUserEntitlementLedger,
  grant,
  hasActiveSubscription,
  listMyEntitlements,
  listUserEntitlements,
  release,
} from './entitlements';
export type {
  BoostEntitlement,
  EntitlementCategory,
  EntitlementKindValue,
  EntitlementPurpose,
  EntitlementRow,
  EntitlementSourceValue,
  EntitlementStatusValue,
  GrantInput,
  LedgerRow,
  ListingSlot,
  ListingSlotSource,
  SlotListing,
} from './entitlements';

// S4.1: the catalog, the plans and the company bank accounts.
export { MAX_QUOTE_ITEMS, MAX_QUOTE_QUANTITY, getCatalogAdmin, getPriceSheet, quote, setPrice, setProductActive } from './catalog';
export type {
  BillingPeriodValue,
  CatalogAdmin,
  CatalogAdminProduct,
  CatalogKind,
  ListingPurposeValue,
  PriceCategory,
  PriceSheet,
  PriceSheetItem,
  PriceVersion,
  ProductIdentity,
  Quote,
  QuoteItemInput,
  QuoteLine,
} from './catalog';
export { listPlans, updatePlan } from './plans';
export type { AccountTypeValue, BoostCredits, Plan, PlanPatch } from './plans';
export { ACCOUNT_NUMBER_PATTERN, createBankAccount, listBankAccounts, updateBankAccount } from './bank-accounts';
export type { BankAccount, BankAccountInput, BankAccountKindValue } from './bank-accounts';
export { MAX_PRICE_MINOR, fromMinor, fromRateScaled, toMinor, toRateScaled, totalsOf, vatIncluded } from './money';

// S4.2: orders, payments and receipts.
export {
  cancelOrder,
  checkout,
  confirmPayment,
  fulfilOrder,
  getOrder,
  listFinanceQueue,
  listMyOrders,
  ORDER_PAYMENT_WINDOW_HOURS,
  refundOrder,
  rejectPayment,
  submitReceipt,
} from './orders';
export type { CheckoutLineInput, FinanceQueueRow, OrderItemView, OrderStatusValue, OrderView, PaymentStatusValue, SubmitReceiptInput } from './orders';
export { generateOrderReference, REFERENCE_ALPHABET, REFERENCE_PATTERN } from './reference';
export { ManualBankProvider, manualBankProvider } from './providers';
export type { PayableOrder, PaymentProvider, PaymentProviderId, ProviderBankAccount, StartPaymentResult } from './providers';
