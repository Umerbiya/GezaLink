/**
 * `billing` — public surface.
 *
 * Re-export only what other modules may call.
 */

export { DEFAULT_SLOT_DAYS, attachedListingSlot, consumeListingSlot, hasActiveSubscription, returnListingSlot } from './entitlements';
export type { ListingSlot, ListingSlotSource, SlotListing } from './entitlements';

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
