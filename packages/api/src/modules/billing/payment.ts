/**
 * `billing` — what the buyer sees after checkout: the payment instructions, and the receipt upload (S4.4, spec monetization §2).
 *
 * `getPaymentInstructions` is the screen behind "how do I pay": the order, its reference (large, copyable, to be put in the bank
 * transfer's reason: that is how Finance matches the transfer), the company's active accounts (`ManualBankProvider`), and the
 * listing the order is for. `requestReceiptUpload` mints the key and a presigned PUT into the PRIVATE bucket under
 * `receipts/<order>/`; the client uploads, hashes the bytes and calls `submitReceipt` (orders.ts), which checks the object is there.
 * The key is minted here, never taken from the client (a presigned PUT authorises exactly the key it was signed for).
 */

import { randomUUID } from 'node:crypto';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { presignStoragePut } from '../../storage';
import { findOwnOrder, getOrder, MAX_RECEIPT_BYTES, type OrderView } from './orders';
import { manualBankProvider, type ProviderBankAccount } from './providers';

export interface PaymentInstructions {
  order: OrderView;
  reference: string;
  accounts: ProviderBankAccount[];
  /** The listing this posting fee is for, when it is for one. */
  listing: { id: string; title: string; status: string } | null;
  /** Whether a receipt has been uploaded on this order (the buyer can replace it until Finance acts). */
  receipt_uploaded: boolean;
}

export async function getPaymentInstructions(tx: Tx, actor: Actor, input: { id: string }): Promise<PaymentInstructions> {
  // permissions: n/a — RLS already restricts the order and the listing to the caller's own rows; a stranger's id reads back nothing.
  void actor;
  const order = await getOrder(tx, actor, { id: input.id });
  const started = await manualBankProvider(tx).startPayment({
    id: order.id,
    reference: order.reference,
    total: order.total,
    currency: order.currency,
  });
  const accounts = started.kind === 'instructions' ? started.accounts : [];
  const targetId = order.items.find((i) => i.target_listing_id)?.target_listing_id ?? null;
  const listing = targetId
    ? ((await tx.$queryRaw<{ id: string; title: string; status: string }[]>`
        SELECT l.id, l.title, l.status::text AS status FROM public.listings l WHERE l.id = ${targetId}::uuid AND l.deleted_at IS NULL`)[0] ?? null)
    : null;
  const receipts = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::integer AS n FROM public.payments p WHERE p.order_id = ${order.id}::uuid
       AND EXISTS (SELECT 1 FROM public.payment_receipts r WHERE r.payment_id = p.id)`;
  return { order, reference: order.reference, accounts, listing, receipt_uploaded: (receipts[0]?.n ?? 0) > 0 };
}

export const RECEIPT_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
// MAX_RECEIPT_BYTES (8 MB, DEC-10) lives in `orders.ts` beside `submitReceipt`, which enforces it on the stored object (R2.3).
export { MAX_RECEIPT_BYTES };
export const RECEIPT_PRESIGN_TTL_SECONDS = 300;

const EXTENSION: Record<(typeof RECEIPT_CONTENT_TYPES)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export interface ReceiptUploadSlot {
  /** Where the bytes go. The key is the one to send back in `submitReceipt`. */
  key: string;
  upload_url: string;
  content_type: string;
  expires_in: number;
}

export interface ReceiptDeps {
  uuid: () => string;
  presignPut: (key: string, contentType: string, ttl: number) => Promise<string>;
}

// A wrapper, not the function itself: nothing touches the storage module until a receipt is asked for.
const defaultDeps: ReceiptDeps = { uuid: randomUUID, presignPut: (key, type, ttl) => presignStoragePut(key, type, ttl) };

/** A presigned PUT for one receipt file (a photo or a PDF, up to 8 MB) on one of the caller's own orders that still takes a receipt. */
export async function requestReceiptUpload(
  tx: Tx,
  actor: Actor,
  input: { order_id: string; content_type: string; size_bytes: number },
  deps: ReceiptDeps = defaultDeps,
): Promise<ReceiptUploadSlot> {
  const order = await findOwnOrder(tx, input.order_id);
  if (!order) throw new DomainError('order_not_found');
  assertCan(actor, 'payment.submit_receipt', { ownerId: actor.id });
  if (!['awaiting_payment', 'payment_submitted', 'rejected'].includes(order.status)) throw new DomainError('invalid_status');
  if (!(RECEIPT_CONTENT_TYPES as readonly string[]).includes(input.content_type)) throw new DomainError('unsupported_format');
  if (!(input.size_bytes > 0) || input.size_bytes > MAX_RECEIPT_BYTES) throw new DomainError('file_too_large');
  const ext = EXTENSION[input.content_type as (typeof RECEIPT_CONTENT_TYPES)[number]];
  const key = `receipts/${order.id}/${deps.uuid()}.${ext}`;
  const upload_url = await deps.presignPut(key, input.content_type, RECEIPT_PRESIGN_TTL_SECONDS);
  return { key, upload_url, content_type: input.content_type, expires_in: RECEIPT_PRESIGN_TTL_SECONDS };
}
