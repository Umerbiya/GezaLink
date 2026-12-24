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
  findOpenListingOrder,
  fulfilOrder,
  getOrder,
  listFinanceQueue,
  listMyOrders,
  listMyOrdersWithSubjects,
  hasMyOrders,
  ORDER_PAYMENT_WINDOW_HOURS,
  refundOrder,
  rejectPayment,
  submitReceipt,
} from './orders';
export type { CheckoutLineInput, FinanceQueueRow, MyOrderRow, OrderItemView, OrderStatusValue, OrderView, PaymentStatusValue, SubmitReceiptInput } from './orders';
export { generateOrderReference, REFERENCE_ALPHABET, REFERENCE_PATTERN } from './reference';
export { ManualBankProvider, manualBankProvider } from './providers';

// S4.4: the posting fee in the listing flow, the payment instructions and the receipt upload.
export { openPostingOrder, POSTING_DURATIONS, postingFeeOptions, previewListingSlot, postingPlan } from './posting-fee';
export type { PostingFeeOption, PostingListing, PostingTrigger, SlotPreview, PostingPlan } from './posting-fee';
export { getPaymentInstructions, MAX_RECEIPT_BYTES, RECEIPT_CONTENT_TYPES, RECEIPT_PRESIGN_TTL_SECONDS, requestReceiptUpload } from './payment';
export type { PaymentInstructions, ReceiptUploadSlot } from './payment';
export type { PayableOrder, PaymentProvider, PaymentProviderId, ProviderBankAccount, StartPaymentResult } from './providers';

// S4.5: boosts (Premium, Featured, Refresh), the Boost sheet's plan and the cron's passes.
export {
  MIN_CREDIT_DAYS,
  REFRESH_COOLDOWN_HOURS,
  applyBoost,
  cancelBoost,
  getBoostPlan,
  listMyBoostedListingIds,
  openBoostOrder,
  refreshListingQuality,
  runBoostTick,
  scheduleFeatured,
} from './boosts';
export type {
  AppliedBoost,
  BoostBlocker,
  BoostKindValue,
  BoostOption,
  BoostPlan,
  BoostStatusValue,
  BoostStock,
  BoostTickResult,
  BoostView,
} from './boosts';

// S4.6: subscriptions (plans on sale, My plan, the orders, the subscriber's doors, the cron's two passes).
export {
  cancelSubscription,
  downgradeSubscription,
  ensureRenewalOrder,
  getMyPlan,
  getPricing,
  listRenewalsDue,
  markRenewalNotified,
  renewSubscription,
  runSubscriptionTick,
  subscribe,
  upgradeSubscription,
} from './subscriptions';
export type {
  CreditStock,
  MemberBadge,
  MyPlan,
  PlanOrder,
  PlanPayment,
  PlanRef,
  PlanUsage,
  Pricing,
  PricingPlan,
  RenewalDue,
  SubscriptionStatusValue,
  SubscriptionTickResult,
  SubscriptionView,
} from './subscriptions';

// S4.7: invoices, the Finance console's reads, the revenue report and its CSV.
export {
  getBillingDetails,
  getCompanyProfile,
  getInvoice,
  getInvoiceDownload,
  INVOICE_LOCALES,
  INVOICE_PDF_TTL_SECONDS,
  listInvoices,
  listMyInvoices,
  saveBillingDetails,
  TIN_PATTERN,
  updateCompanyProfile,
} from './invoices';
export type {
  BillingDetails,
  BillingDetailsInput,
  CompanyProfileInput,
  InvoiceDownload,
  InvoiceLine,
  InvoiceListInput,
  InvoiceLocale,
  InvoicePage,
  InvoiceSeller,
  InvoiceSummary,
  InvoiceView,
} from './invoices';
export { exportInvoicesCsv, exportRevenueCsv, getPaymentDetail, getRevenueReport, listOrders, RECEIPT_VIEW_TTL_SECONDS } from './finance';
export type {
  CsvExport,
  DuplicateOrder,
  OrderListRow,
  OrdersListInput,
  PaymentDetail,
  PaymentLine,
  ReceiptView,
  RevenueBucket,
  RevenueInput,
  RevenueReport,
  RevenueRow,
  RevenueSummary,
  UserOrderRow,
} from './finance';
export { csvCell, toCsv } from './csv';
export { ORDER_REJECTION_REASONS, PAYMENT_SLA_HOURS, slaState } from './rules';
export type { OrderRejectionReason, SlaState } from './rules';
export { listFinanceQueuePage } from './orders';
export type { FinanceQueuePage } from './orders';
