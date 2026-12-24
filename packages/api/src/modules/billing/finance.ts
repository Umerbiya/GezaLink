/**
 * `billing` — the Finance console's reads (S4.7, spec monetization §8): the payment detail with its receipts, the orders table, and
 * the revenue report with its CSV.
 *
 * The queue and the three doors (confirm, reject, refund) are in `orders.ts` (S4.2). Everything here is a read as Admin or Finance
 * (matrix keys `payment.confirm` for the console and `report.revenue` for the report), through the staff-only SQL functions of the
 * S4.7 migration: row security on `orders` is "my own row", so a plain SELECT would show Finance nothing of anyone else's.
 *
 * A receipt is evidence in the PRIVATE bucket; the console gets a presigned link per receipt (15 minutes), never the key's public URL.
 *
 * Refusals: `order_not_found`, `invalid_date`, `invalid_bucket`, `invalid_range`.
 */

import { loadListingReferences } from '../../listing-reference';
import { DomainError } from '../../core/errors';
import { assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { presignStorageGet } from '../../storage';
import { toCsv } from './csv';
import type { InvoiceSummary } from './invoices';
import { listInvoices } from './invoices';
import { fromMinor, toMinor } from './money';
import { staffOrderView, type OrderStatusValue, type OrderView } from './orders';
import { PAYMENT_SLA_HOURS, slaState, type SlaState } from './rules';

export const RECEIPT_VIEW_TTL_SECONDS = 900;

// ---------------------------------------------------------------------------------------------------------------------
// The payment detail
// ---------------------------------------------------------------------------------------------------------------------

export interface PaymentLine {
  item_id: string;
  product_code: string;
  product_name: string;
  quantity: number;
  unit_amount: string;
  listing_id: string | null;
  listing_reference: string | null;
  listing_title: string | null;
  plan_name: string | null;
  action: string | null;
}

export interface ReceiptView {
  receipt_id: string;
  payment_id: string;
  payment_status: string;
  amount: string;
  payment_created_at: string;
  sha256: string;
  payer_name: string;
  payer_bank: string | null;
  paid_at: string;
  bank_reference: string | null;
  flagged_duplicate: boolean;
  uploaded_at: string;
  /** A presigned link to the file, or `null` when the private bucket cannot sign (the console says so rather than guess). */
  url: string | null;
  /** From the key's extension: the zoom shows an image, a PDF opens in a tab. */
  file_kind: 'image' | 'pdf' | 'other';
}

export interface DuplicateOrder {
  order_id: string;
  reference: string;
  status: string;
  user_name: string;
  total: string;
  uploaded_at: string;
}

export interface UserOrderRow {
  order_id: string;
  reference: string;
  status: string;
  total: string;
  created_at: string;
  invoice_number: string | null;
}

export interface PaymentDetail {
  order: OrderView;
  user_id: string;
  user_name: string;
  lines: PaymentLine[];
  /** Newest first; a payment with no receipt (a refund row, a payment attempt with nothing attached) is left out. */
  receipts: ReceiptView[];
  /** Other orders whose receipt file has the same hash as one of this order's. Never blocks a confirmation; Finance looks twice. */
  duplicates: DuplicateOrder[];
  history: UserOrderRow[];
  invoice: InvoiceSummary | null;
  /** Minutes since the newest receipt arrived, and where that stands against the SLA; `null` when no receipt is waiting. */
  waiting_minutes: number | null;
  sla: SlaState | null;
  sla_hours: number;
}

function kindOf(key: string): ReceiptView['file_kind'] {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'].includes(ext)) return 'image';
  return ext === 'pdf' ? 'pdf' : 'other';
}

export async function getPaymentDetail(tx: Tx, actor: Actor, input: { order_id: string }): Promise<PaymentDetail> {
  assertCouldAct(actor, 'payment.confirm', 'read a payment');
  const order = await staffOrderView(tx, input.order_id);
  const [buyer] = await tx.$queryRaw<{ user_id: string; user_name: string }[]>`
    SELECT user_id, user_name FROM public._finance_order_detail(${input.order_id}::uuid)`;
  if (!buyer) throw new DomainError('order_not_found');

  const rawLines = await tx.$queryRaw<PaymentLine[]>`SELECT * FROM public._finance_order_lines(${input.order_id}::uuid)`;
  const refs = await loadListingReferences(tx, rawLines.map((l) => l.listing_id));
  const lines = rawLines.map((l) => ({ ...l, listing_reference: refs.get(l.listing_id ?? '') ?? null }));
  const raw = await tx.$queryRaw<
    {
      payment_id: string; payment_status: string; amount: string; payment_created_at: Date; receipt_id: string | null;
      storage_key: string | null; sha256: string | null; payer_name: string | null; payer_bank: string | null; paid_at: Date | null;
      bank_reference: string | null; flagged_duplicate: boolean | null; uploaded_at: Date | null;
    }[]
  >`SELECT * FROM public._finance_order_receipts(${input.order_id}::uuid)`;
  const receipts: ReceiptView[] = [];
  for (const r of raw) {
    if (!r.receipt_id || !r.storage_key) continue;
    receipts.push({
      receipt_id: r.receipt_id,
      payment_id: r.payment_id,
      payment_status: r.payment_status,
      amount: r.amount,
      payment_created_at: r.payment_created_at.toISOString(),
      sha256: r.sha256 ?? '',
      payer_name: r.payer_name ?? '',
      payer_bank: r.payer_bank,
      paid_at: (r.paid_at ?? r.payment_created_at).toISOString(),
      bank_reference: r.bank_reference,
      flagged_duplicate: r.flagged_duplicate ?? false,
      uploaded_at: (r.uploaded_at ?? r.payment_created_at).toISOString(),
      url: await presignStorageGet(r.storage_key, RECEIPT_VIEW_TTL_SECONDS),
      file_kind: kindOf(r.storage_key),
    });
  }

  const dups = await tx.$queryRaw<
    { order_id: string; reference: string; status: string; user_name: string; total: string; uploaded_at: Date }[]
  >`SELECT * FROM public._finance_receipt_duplicates(${input.order_id}::uuid)`;
  const history = await tx.$queryRaw<
    { order_id: string; reference: string; status: string; total: string; created_at: Date; invoice_number: string | null }[]
  >`SELECT * FROM public._finance_user_orders(${buyer.user_id}::uuid, ${input.order_id}::uuid, 10)`;

  // the order's invoice, if it has one: found by its reference (a reference is unique), matched on the order id
  const found = await listInvoices(tx, actor, { q: order.reference, limit: 5 });
  const invoice = found.rows.find((r) => r.order_id === order.id) ?? null;

  const newest = receipts[0];
  const waiting =
    order.status === 'payment_submitted' && newest ? Math.max(0, Math.floor((Date.now() - new Date(newest.uploaded_at).getTime()) / 60000)) : null;

  return {
    order,
    user_id: buyer.user_id,
    user_name: buyer.user_name,
    lines,
    receipts,
    duplicates: dups.map((d) => ({ ...d, uploaded_at: d.uploaded_at.toISOString() })),
    history: history.map((h) => ({ ...h, created_at: h.created_at.toISOString() })),
    invoice,
    waiting_minutes: waiting,
    sla: waiting == null ? null : slaState(waiting),
    sla_hours: PAYMENT_SLA_HOURS,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The orders table
// ---------------------------------------------------------------------------------------------------------------------

export interface OrdersListInput {
  status?: OrderStatusValue;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface OrderListRow {
  order_id: string;
  reference: string;
  status: OrderStatusValue;
  user_id: string;
  user_name: string;
  total: string;
  currency: string;
  created_at: string;
  confirmed_at: string | null;
  invoice_number: string | null;
  items_summary: string | null;
}

export async function listOrders(tx: Tx, actor: Actor, input: OrdersListInput = {}): Promise<{ rows: OrderListRow[]; total: number }> {
  assertCouldAct(actor, 'payment.confirm', 'read the orders');
  const rows = await tx.$queryRaw<
    {
      order_id: string; reference: string; status: OrderStatusValue; user_id: string; user_name: string; total: string; currency: string;
      created_at: Date; confirmed_at: Date | null; invoice_number: string | null; items_summary: string | null; total_count: bigint;
    }[]
  >`SELECT * FROM public._finance_orders_search(${input.status ?? null}, ${input.q ?? null}, ${input.limit ?? 25}::int, ${input.offset ?? 0}::int)`;
  return {
    total: rows[0] ? Number(rows[0].total_count) : 0,
    rows: rows.map(({ total_count: _t, created_at, confirmed_at, ...r }) => ({
      ...r,
      created_at: created_at.toISOString(),
      confirmed_at: confirmed_at?.toISOString() ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Revenue
// ---------------------------------------------------------------------------------------------------------------------

export type RevenueBucket = 'day' | 'month' | 'all';

export interface RevenueRow {
  bucket: string;
  product_kind: string;
  product_code: string;
  product_name: string;
  orders: number;
  units: number;
  gross: string;
  refunded_gross: string;
  net: string;
}

export interface RevenueSummary {
  confirmed_orders: number;
  subtotal: string;
  vat_amount: string;
  total: string;
  refunded_orders: number;
  refunded_total: string;
  awaiting_review_orders: number;
  awaiting_review_total: string;
  awaiting_payment_orders: number;
  awaiting_payment_total: string;
}

export interface RevenueReport {
  /** ISO instants, `to` exclusive. */
  from: string;
  to: string;
  bucket: RevenueBucket;
  summary: RevenueSummary;
  rows: RevenueRow[];
}

export interface RevenueInput {
  from?: string;
  to?: string;
  bucket?: RevenueBucket;
}

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 800;

/** Defaults to the last 30 days; `to` is exclusive. */
function range(input: RevenueInput): { from: Date; to: Date; bucket: RevenueBucket } {
  const bucket = input.bucket ?? 'month';
  if (bucket !== 'day' && bucket !== 'month' && bucket !== 'all') throw new DomainError('invalid_bucket');
  const to = input.to ? new Date(input.to) : new Date(Date.now() + 1000);
  const from = input.from ? new Date(input.from) : new Date(to.getTime() - 30 * DAY_MS);
  if (Number.isNaN(to.getTime()) || Number.isNaN(from.getTime())) throw new DomainError('invalid_date');
  if (from >= to || to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) throw new DomainError('invalid_range');
  return { from, to, bucket };
}

export async function getRevenueReport(tx: Tx, actor: Actor, input: RevenueInput = {}): Promise<RevenueReport> {
  assertCouldAct(actor, 'report.revenue', 'read the revenue report');
  const { from, to, bucket } = range(input);
  const [summary] = await tx.$queryRaw<RevenueSummary[]>`SELECT * FROM public._revenue_summary(${from}::timestamptz, ${to}::timestamptz)`;
  const rows = await tx.$queryRaw<Omit<RevenueRow, 'net'>[]>`
    SELECT * FROM public._revenue_rows(${from}::timestamptz, ${to}::timestamptz, ${bucket})`;
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    bucket,
    summary: summary!,
    rows: rows.map((r) => ({ ...r, net: fromMinor(toMinor(r.gross) - toMinor(r.refunded_gross)) })),
  };
}

export interface CsvExport {
  filename: string;
  csv: string;
}

const stamp = (d: string) => d.slice(0, 10);

/** The revenue rows as CSV for the accountant: one line per period and product, amounts in birr, VAT-inclusive. */
export async function exportRevenueCsv(tx: Tx, actor: Actor, input: RevenueInput = {}): Promise<CsvExport> {
  const report = await getRevenueReport(tx, actor, input);
  const csv = toCsv(
    ['period', 'product_kind', 'product_code', 'product', 'orders', 'units', 'gross_etb', 'refunded_etb', 'net_etb'],
    report.rows.map((r) => [r.bucket, r.product_kind, r.product_code, r.product_name, r.orders, r.units, r.gross, r.refunded_gross, r.net]),
  );
  return { filename: `gezalink-revenue-${stamp(report.from)}-${stamp(report.to)}.csv`, csv };
}

/** The invoices of a period as CSV: number, date, order reference, buyer, TIN, net, VAT, total, refunded. */
export async function exportInvoicesCsv(tx: Tx, actor: Actor, input: { from?: string; to?: string; q?: string } = {}): Promise<CsvExport> {
  assertCouldAct(actor, 'report.revenue', 'export the invoices');
  const rows: InvoiceSummary[] = [];
  for (let offset = 0; offset < 20_000; offset += 100) {
    const page = await listInvoices(tx, actor, { ...input, limit: 100, offset });
    rows.push(...page.rows);
    if (rows.length >= page.total || page.rows.length === 0) break;
  }
  const csv = toCsv(
    ['invoice_number', 'issued_at', 'order_reference', 'buyer', 'buyer_tin', 'subtotal_etb', 'vat_etb', 'total_etb', 'refunded_at'],
    rows.map((r) => [r.number, r.issued_at, r.reference, r.buyer_name, r.buyer_tin, r.subtotal, r.vat_amount, r.total, r.refunded_at]),
  );
  return { filename: `gezalink-invoices-${stamp(input.from ?? new Date().toISOString())}.csv`, csv };
}
