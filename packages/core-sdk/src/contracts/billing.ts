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
