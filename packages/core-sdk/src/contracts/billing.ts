/**
 * Billing contracts — checkout, receipts and the buyer's own orders (S4.2, spec `monetization.md` §2).
 *
 * Owned by the `billing` module (master plan §4). Finance's confirm/reject/refund doors have no REST endpoint: the
 * admin console calls the service from Server Actions (`packages/api/src/modules/billing/actions.ts`), the same
 * shape S4.1's catalog console used and S3.3's moderation console used before it.
 *
 * Money is a decimal string (`"1250.50"`), times are ISO 8601, ids are UUIDs.
 */

import { defineEndpoint, z } from './define';

const id = z.guid();

export const orderStatus = z.enum(['awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded']);

export const orderItem = z.object({
  id,
  price_id: id,
  product_kind: z.enum(['posting_fee', 'boost_premium', 'boost_featured', 'boost_refresh', 'subscription']),
  quantity: z.number().int(),
  unit_amount: z.string(),
  target_listing_id: id.nullable(),
  target_plan_id: id.nullable(),
  meta: z.record(z.string(), z.unknown()),
});

export const order = z.object({
  id,
  reference: z.string(),
  status: orderStatus,
  subtotal: z.string(),
  vat_amount: z.string(),
  total: z.string(),
  currency: z.string(),
  provider: z.string(),
  expires_at: z.string(),
  confirmed_at: z.string().nullable(),
  rejected_at: z.string().nullable(),
  rejection_reason: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  refunded_at: z.string().nullable(),
  created_at: z.string(),
  items: z.array(orderItem),
});

const CHECKOUT_ERRORS = [
  'forbidden',
  'account_suspended',
  'empty_quote',
  'too_many_items',
  'invalid_quantity',
  'product_not_found',
  'product_not_available',
  'price_not_set',
  'reference_exhausted',
] as const;

export const checkout = defineEndpoint({
  method: 'POST',
  path: '/orders',
  auth: 'required',
  input: z.object({
    items: z
      .array(
        z.object({
          product_id: id,
          quantity: z.number().int().min(1).max(50).optional(),
          target_listing_id: id.nullable().optional(),
          target_plan_id: id.nullable().optional(),
        }),
      )
      .min(1)
      .max(20),
  }),
  output: order,
  errors: [...CHECKOUT_ERRORS],
  summary: 'Quote and buy one or more catalog lines. Creates an awaiting_payment order pinned to the current price.',
});

export const getOrder = defineEndpoint({
  method: 'GET',
  path: '/orders/:id',
  auth: 'required',
  input: z.object({ id }),
  output: order,
  errors: ['order_not_found'],
  summary: 'One of the caller\'s own orders. Nobody else\'s id reads back anything (row security).',
});

export const listMyOrders = defineEndpoint({
  method: 'GET',
  path: '/me/orders',
  auth: 'required',
  input: z.object({}),
  output: z.object({ items: z.array(order) }),
  errors: [],
  summary: "The caller's own orders, newest first.",
});

const SUBMIT_RECEIPT_ERRORS = [
  'forbidden',
  'account_suspended',
  'order_not_found',
  'invalid_status',
  'receipt_key_mismatch',
  'invalid_sha256',
  'invalid_payer_name',
  'invalid_paid_at',
  'receipt_not_uploaded',
] as const;

export const submitReceipt = defineEndpoint({
  method: 'POST',
  path: '/orders/:id/receipt',
  auth: 'required',
  input: z.object({
    id,
    storage_key: z.string().max(300),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    payer_name: z.string().max(160),
    payer_bank: z.string().max(120).nullable().optional(),
    paid_at: z.string(),
    bank_reference: z.string().max(120).nullable().optional(),
  }),
  output: order,
  errors: [...SUBMIT_RECEIPT_ERRORS],
  summary: 'Attach a bank-transfer receipt (already uploaded to the private bucket) to the order, moving it to payment_submitted.',
});

export const cancelOrder = defineEndpoint({
  method: 'POST',
  path: '/orders/:id/cancel',
  auth: 'required',
  input: z.object({ id }),
  output: order,
  errors: ['forbidden', 'account_suspended', 'order_not_found', 'invalid_status'],
  summary: 'Cancel an order still awaiting payment.',
});

// ---------------------------------------------------------------------------------------------
// The payment screen (S4.4)
// ---------------------------------------------------------------------------------------------

const bankAccount = z.object({
  id,
  bank_name: z.string(),
  account_name: z.string(),
  account_number: z.string(),
  kind: z.enum(['bank', 'wallet']),
});

export const getPaymentInstructions = defineEndpoint({
  method: 'GET',
  path: '/orders/:id/payment',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({
    order,
    /** Six characters, no 0/O/1/I: put it in the bank transfer's reason. Finance matches the transfer by it. */
    reference: z.string(),
    accounts: z.array(bankAccount),
    listing: z.object({ id, title: z.string(), status: z.string() }).nullable(),
    receipt_uploaded: z.boolean(),
  }),
  errors: ['order_not_found'],
  summary: "How to pay an order: its reference, the company's active bank accounts, the listing it is for, and whether a receipt is already with Finance.",
});

export const requestReceiptUpload = defineEndpoint({
  method: 'POST',
  path: '/orders/:id/receipt-upload',
  auth: 'required',
  input: z.object({ id, content_type: z.string().max(60), size_bytes: z.number().int() }),
  output: z.object({ key: z.string(), upload_url: z.string(), content_type: z.string(), expires_in: z.number().int() }),
  errors: ['forbidden', 'account_suspended', 'order_not_found', 'invalid_status', 'unsupported_format', 'file_too_large'],
  summary: 'A presigned PUT into the private bucket for one receipt file (a photo or a PDF, up to 8 MB). Send the key back in the receipt.',
});

// ---------------------------------------------------------------------------------------------
// Boosts (S4.5, spec monetization §4)
// ---------------------------------------------------------------------------------------------

export const boostKind = z.enum(['premium', 'featured', 'refresh']);
export const boostStatus = z.enum(['scheduled', 'active', 'ended', 'cancelled']);

const boostView = z.object({
  id,
  listing_id: id,
  kind: boostKind,
  status: boostStatus,
  starts_at: z.string(),
  ends_at: z.string().nullable(),
  duration_days: z.number().int().nullable(),
  cancelled_at: z.string().nullable(),
  cancel_reason: z.string().nullable(),
  days_credited: z.number().int(),
});

const boostOption = z.object({
  product_id: id,
  price_id: id,
  kind: boostKind,
  duration_days: z.number().int().nullable(),
  pack_size: z.number().int().nullable(),
  name_en: z.string(),
  name_am: z.string(),
  currency: z.literal('ETB'),
  total: z.string(),
  vat_amount: z.string(),
  subtotal: z.string(),
  /** Featured only: when it would start for this listing. */
  starts_at: z.string().nullable(),
  /** Featured only: the city is full, so it waits until `starts_at`. */
  queued: z.boolean(),
});

export const boostPlan = z.object({
  listing_id: id,
  status: z.string(),
  boostable: z.boolean(),
  blockers: z.array(z.object({ kind: boostKind, blocker: z.string().nullable(), next_at: z.string().nullable() })),
  boosts: z.array(boostView),
  stock: z.array(z.object({ kind: boostKind, duration_days: z.number().int().nullable(), count: z.number().int() })),
  options: z.array(boostOption),
  billing_enforce: z.boolean(),
});

const BOOST_ERRORS = [
  'forbidden',
  'account_suspended',
  'not_found',
  'listing_not_boostable',
  'boost_already_applied',
  'refresh_too_soon',
  'boost_unavailable',
  'invalid_duration',
] as const;

export const getBoostPlan = defineEndpoint({
  method: 'GET',
  path: '/listings/:id/boosts',
  auth: 'required',
  input: z.object({ id }),
  output: boostPlan,
  errors: ['forbidden', 'not_found'],
  summary: 'The Boost sheet for one of the caller\'s listings: what it can take now and why not, what is running, the stock, the products with price and (Featured) the date each would start. Spends nothing.',
});

export const applyBoost = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/boosts',
  auth: 'required',
  input: z.object({ id, kind: boostKind, duration_days: z.number().int().min(1).max(365).nullable().optional() }),
  output: z.object({
    boost_id: id,
    kind: boostKind,
    status: boostStatus,
    starts_at: z.string(),
    ends_at: z.string().nullable(),
    duration_days: z.number().int().nullable(),
    source: z.enum(['order', 'subscription', 'grant', 'migration', 'credit']),
  }),
  errors: [...BOOST_ERRORS],
  summary: 'Spend one unit of stock on a listing. Premium starts now; Featured starts now or, in a full city, on the date the plan showed (status scheduled); Refresh moves the rank clock to now (once per 24 hours).',
});

export const buyBoost = defineEndpoint({
  method: 'POST',
  path: '/listings/:id/boost-order',
  auth: 'required',
  input: z.object({ id, product_id: id }),
  output: order,
  // One line, quantity 1, so the empty / too-many / quantity refusals of a general checkout cannot happen here.
  errors: ['forbidden', 'account_suspended', 'product_not_found', 'product_not_available', 'price_not_set', 'reference_exhausted', 'not_found', 'listing_not_boostable'],
  summary: 'Buy a boost for a listing: an order that applies the boost when Finance confirms the payment.',
});

export const cancelBoost = defineEndpoint({
  method: 'POST',
  path: '/boosts/:id/cancel',
  auth: 'required',
  input: z.object({ id }),
  output: z.object({ credited: z.boolean(), days_credited: z.number().int(), credit_id: id.nullable() }),
  errors: ['forbidden', 'account_suspended', 'not_found', 'invalid_status'],
  summary: 'End your own Premium or Featured boost. Three or more whole days left come back as a credit of the same kind.',
});

// ---------------------------------------------------------------------------------------------------------------------
// Plans and invoices for the app (S6.4). The services are S4.6's and S4.7's; the portal calls them as Server Actions, the app
// reaches them here. Nothing new is decided: the same doors, the same refusals.
// ---------------------------------------------------------------------------------------------------------------------

export const billingPeriod = z.enum(['monthly', 'yearly']);
const planCode = z.enum(['basic', 'pro', 'agency']);
const memberBadge = z.enum(['pro_member', 'agency_member']);
const boostCredits = z.object({ premium: z.number().int(), featured: z.number().int(), refresh: z.number().int() });
const planPrice = z.object({ product_id: id, amount: z.string() }).nullable();

export const pricingPlan = z.object({
  id,
  code: planCode,
  name_en: z.string(),
  name_am: z.string(),
  listing_quota: z.number().int(),
  monthly_boost_credits: boostCredits,
  max_listing_duration_days: z.number().int(),
  analytics: z.boolean(),
  priority_support: z.boolean(),
  badge: memberBadge.nullable(),
  allowed_account_types: z.array(z.enum(['individual', 'agency'])),
  prices: z.object({ monthly: planPrice, yearly: planPrice }),
});

const planRef = z.object({
  id,
  code: planCode,
  name_en: z.string(),
  name_am: z.string(),
  listing_quota: z.number().int().nullable(),
});

const creditStock = z.object({ count: z.number().int(), expires_at: z.string().nullable() });
const planOrder = z.object({
  id,
  reference: z.string(),
  status: z.string(),
  total: z.string(),
  expires_at: z.string(),
  action: z.string(),
});

export const subscriptionView = z.object({
  id,
  status: z.enum(['active', 'past_due', 'lapsed', 'cancelled']),
  plan: planRef.extend({ monthly_boost_credits: boostCredits.nullable(), badge: memberBadge.nullable() }),
  billing_period: billingPeriod,
  current_period_start: z.string(),
  current_period_end: z.string(),
  grace_until: z.string().nullable(),
  cancel_at_period_end: z.boolean(),
  pending_plan: planRef.extend({ at: z.string() }).nullable(),
  ended_at: z.string().nullable(),
  end_reason: z.string().nullable(),
});

export const myPlan = z.object({
  subscription: subscriptionView.nullable(),
  usage: z
    .object({
      listings_used: z.number().int(),
      listing_quota: z.number().int(),
      slots_available: z.number().int(),
      credits: z.object({ premium: creditStock, featured: creditStock, refresh: creditStock }),
    })
    .nullable(),
  renewal_order: planOrder.nullable(),
  open_order: planOrder.nullable(),
  payments: z.array(
    z.object({
      action: z.enum(['start', 'renew', 'upgrade']),
      period_from: z.string(),
      period_to: z.string(),
      order_id: id,
      reference: z.string(),
      status: z.string(),
      total: z.string(),
      confirmed_at: z.string().nullable(),
    }),
  ),
});

const PLAN_ERRORS = [
  'forbidden',
  'account_suspended',
  'subscription_not_found',
  'subscription_not_active',
  'subscription_not_upgradable',
  'subscription_not_downgradable',
  'subscription_already_active',
  'subscription_order_open',
  'subscription_plan_mismatch',
  'plan_not_found',
  'plan_not_available',
  'plan_not_allowed_for_account',
  'product_not_available',
  'price_not_set',
  'reference_exhausted',
] as const;

export const getPricing = defineEndpoint({
  method: 'GET',
  path: '/pricing',
  auth: 'public',
  input: z.object({}),
  output: z.object({ currency: z.literal('ETB'), vat_inclusive: z.literal(true), plans: z.array(pricingPlan) }),
  errors: [],
  summary: 'The plans on sale and the price of each billing period (VAT included). A period with no price in force is null and cannot be bought.',
});

export const getMyPlan = defineEndpoint({
  method: 'GET',
  path: '/me/plan',
  auth: 'required',
  input: z.object({}),
  output: myPlan,
  errors: ['forbidden'],
  summary: "The caller's subscription, what they have used of it, the order waiting on payment and what they paid.",
});

export const subscribe = defineEndpoint({
  method: 'POST',
  path: '/me/plan/subscribe',
  auth: 'required',
  input: z.object({ plan_id: id, billing_period: billingPeriod }),
  output: order,
  errors: [...PLAN_ERRORS],
  summary: 'Open the order that starts a plan once Finance confirms the payment. An order already waiting for that plan is handed back.',
});

export const renewPlan = defineEndpoint({
  method: 'POST',
  path: '/me/plan/renew',
  auth: 'required',
  input: z.object({}),
  output: order,
  errors: [...PLAN_ERRORS],
  summary: "The renewal order of the caller's plan: the open one if there is, else a new one. A renewal extends from the old end, with no gap.",
});

export const upgradePlan = defineEndpoint({
  method: 'POST',
  path: '/me/plan/upgrade',
  auth: 'required',
  input: z.object({ plan_id: id }),
  output: order,
  errors: [...PLAN_ERRORS],
  summary: 'The order for a bigger plan at its full price; it starts when Finance confirms, and the unexpired share of the old period comes back as credits.',
});

export const downgradePlan = defineEndpoint({
  method: 'POST',
  path: '/me/plan/downgrade',
  auth: 'required',
  input: z.object({ plan_id: id.nullable() }),
  output: z.object({ ok: z.literal(true) }),
  errors: [...PLAN_ERRORS],
  summary: 'A downgrade from the end of the paid period; a null plan takes a waiting one back.',
});

export const cancelPlan = defineEndpoint({
  method: 'POST',
  path: '/me/plan/cancel',
  auth: 'required',
  input: z.object({ cancel: z.boolean() }),
  output: z.object({ cancel_at_period_end: z.boolean() }),
  errors: [...PLAN_ERRORS],
  summary: 'Stop renewing at the end of the paid period (cancel true), or take that back. Nothing is refunded and nothing ends early.',
});

export const invoice = z.object({
  id,
  number: z.string(),
  order_id: id,
  reference: z.string().nullable(),
  buyer_name: z.string(),
  buyer_tin: z.string().nullable(),
  subtotal: z.string(),
  vat_amount: z.string(),
  total: z.string(),
  currency: z.string(),
  issued_at: z.string(),
  refunded_at: z.string().nullable(),
  has_pdf: z.boolean(),
});

export const listMyInvoices = defineEndpoint({
  method: 'GET',
  path: '/me/invoices',
  auth: 'required',
  input: z.object({}),
  output: z.object({ items: z.array(invoice) }),
  errors: ['forbidden'],
  summary: "The caller's own invoices, newest first.",
});

export const getInvoiceDownload = defineEndpoint({
  method: 'GET',
  path: '/invoices/:id/download',
  auth: 'required',
  input: z.object({ id, locale: z.enum(['en', 'am']).default('en') }),
  output: z.object({ url: z.string(), number: z.string(), locale: z.enum(['en', 'am']), filename: z.string(), expires_in: z.number().int() }),
  errors: ['forbidden', 'invoice_not_found', 'invoice_pdf_pending', 'invoice_pdf_unavailable', 'invalid_locale'],
  summary: 'A five-minute presigned link to the invoice PDF in English or Amharic; invoice_pdf_pending until the render job has run.',
});

// The "billed to" details (S4.7, dec-23 5.3): what the buyer's next invoices are addressed to. Keyed on the caller, so there is no id.
// The service checks the lengths and the TIN and answers the codes below; the caps here only keep a huge string out.
const billingDetails = z.object({ legal_name: z.string().nullable(), tin: z.string().nullable(), address: z.string().nullable() });
const detailField = z.string().max(2000).nullable().optional();

export const getBillingDetails = defineEndpoint({
  method: 'GET',
  path: '/me/billing-details',
  auth: 'required',
  input: z.object({}),
  output: billingDetails,
  errors: ['forbidden'],
  summary: "The name, TIN and address printed as \"billed to\" on the caller's next invoices; each is null until set.",
});

export const saveBillingDetails = defineEndpoint({
  method: 'PUT',
  path: '/me/billing-details',
  auth: 'required',
  input: z.object({ legal_name: detailField, tin: detailField, address: detailField }),
  output: billingDetails,
  errors: ['forbidden', 'account_suspended', 'invalid_billing_name', 'invalid_tin', 'invalid_address'],
  summary: "Replace the caller's \"billed to\" details; a blank field is cleared. An invoice already issued does not change.",
});
