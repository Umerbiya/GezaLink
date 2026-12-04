/**
 * `billing` — invoices (S4.7, spec monetization §2).
 *
 * An invoice is written once, by SQL, in the transaction that confirms an order (`_issue_invoice`, called by `_move_order`): the
 * number `GZ-INV-YYYY-NNNNNN` comes from a per-year counter row locked by that transaction, so the sequence has no gaps. This file
 * only reads invoices and prints them:
 *
 *   - a buyer lists their own (row security) and downloads the PDF of one in English or Amharic;
 *   - Admin and Finance list and read every invoice through the staff-only functions, and download the same PDF;
 *   - the PDF is rendered by the `invoice.render` job (`apps/api`, `invoice-pdf.ts`) into the PRIVATE bucket, and a download is an
 *     expiring presigned URL. If the job has not run yet the download is `invoice_pdf_pending`: nothing renders on a request path.
 *
 * Also here, because they are what an invoice is printed from: the buyer's "billed to" details (their own row, TIN optional,
 * decision Q2) and the seller's company profile (Admin edits, Finance reads).
 *
 * Refusals: `invoice_not_found`, `invoice_pdf_pending`, `invoice_pdf_unavailable`, `invalid_locale`, `invalid_billing_name`,
 * `invalid_tin`, `invalid_address`, `invalid_company_*`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { presignStorageGet } from '../../storage';

export type InvoiceLocale = 'en' | 'am';
export const INVOICE_LOCALES: readonly InvoiceLocale[] = ['en', 'am'];
export const INVOICE_PDF_TTL_SECONDS = 300;
/** Letters, digits and dashes, 5 to 20 characters: wide enough for any TIN format decision Q2 settles on. */
export const TIN_PATTERN = /^[0-9A-Za-z-]{5,20}$/;

export interface InvoiceLine {
  kind: string;
  code: string;
  name_en: string;
  name_am: string;
  quantity: number;
  unit_amount: string;
  line_total: string;
  listing_title: string | null;
  plan_en: string | null;
  plan_am: string | null;
  action: string | null;
}

export interface InvoiceSeller {
  legal_name: string;
  tin: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
}

export interface InvoiceSummary {
  id: string;
  number: string;
  order_id: string;
  reference: string | null;
  buyer_name: string;
  buyer_tin: string | null;
  subtotal: string;
  vat_amount: string;
  total: string;
  issued_at: string;
  refunded_at: string | null;
  has_pdf: boolean;
}

export interface InvoiceView extends InvoiceSummary {
  user_id: string;
  buyer_address: string | null;
  seller: InvoiceSeller;
  lines: InvoiceLine[];
  /** A fraction: 0.15 is 15 %. The rate the order was priced at, copied when the invoice was issued. */
  vat_rate: string;
  currency: string;
  pdf_rendered_at: string | null;
}

interface InvoiceRow {
  id: string;
  number: string;
  order_id: string;
  reference: string | null;
  user_id: string;
  buyer_name: string;
  buyer_tin: string | null;
  buyer_address: string | null;
  seller: unknown;
  lines: unknown;
  vat_rate: string;
  subtotal: string;
  vat_amount: string;
  total: string;
  currency: string;
  issued_at: Date;
  pdf_key_en: string | null;
  pdf_key_am: string | null;
  pdf_rendered_at: Date | null;
  refunded_at: Date | null;
}

const OWN_COLUMNS = `i.id, i.number, i.order_id, o.reference, i.user_id, i.buyer_name, i.buyer_tin, i.buyer_address, i.seller, i.lines,
  i.vat_rate::text AS vat_rate, i.subtotal::text AS subtotal, i.vat_amount::text AS vat_amount, i.total::text AS total, i.currency,
  i.issued_at, i.pdf_key_en, i.pdf_key_am, i.pdf_rendered_at, i.refunded_at`;

function seller(raw: unknown): InvoiceSeller {
  const s = (raw ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof s[k] === 'string' && s[k] !== '' ? (s[k] as string) : null);
  return { legal_name: str('legal_name') ?? 'Gezalink', tin: str('tin'), address: str('address'), email: str('email'), phone: str('phone') };
}

function view(r: InvoiceRow): InvoiceView {
  return {
    id: r.id,
    number: r.number,
    order_id: r.order_id,
    reference: r.reference,
    user_id: r.user_id,
    buyer_name: r.buyer_name,
    buyer_tin: r.buyer_tin,
    buyer_address: r.buyer_address,
    seller: seller(r.seller),
    lines: Array.isArray(r.lines) ? (r.lines as InvoiceLine[]) : [],
    vat_rate: r.vat_rate,
    subtotal: r.subtotal,
    vat_amount: r.vat_amount,
    total: r.total,
    currency: r.currency,
    issued_at: r.issued_at.toISOString(),
    pdf_rendered_at: r.pdf_rendered_at?.toISOString() ?? null,
    refunded_at: r.refunded_at?.toISOString() ?? null,
    has_pdf: r.pdf_key_en != null && r.pdf_key_am != null,
  };
}

const isStaff = (actor: Actor): boolean => actor.role === 'admin' || actor.role === 'finance';

/** The buyer's own invoices, newest first. Row security is "my own row", so a stranger's id would simply not be there. */
export async function listMyInvoices(tx: Tx, actor: Actor): Promise<InvoiceView[]> {
  assertCouldAct(actor, 'invoice.read', 'read your invoices');
  const rows = await tx.$queryRawUnsafe<InvoiceRow[]>(
    `SELECT ${OWN_COLUMNS} FROM public.invoices i JOIN public.orders o ON o.id = i.order_id
      WHERE i.user_id = $1::uuid ORDER BY i.issued_at DESC, i.seq DESC LIMIT 200`,
    actor.id,
  );
  return rows.map(view);
}

/** Loads one invoice for the actor: their own through row security, or any invoice for Admin and Finance. `null` is not found. */
async function loadInvoice(tx: Tx, actor: Actor, id: string): Promise<InvoiceRow | null> {
  const own = await tx.$queryRawUnsafe<InvoiceRow[]>(
    `SELECT ${OWN_COLUMNS} FROM public.invoices i JOIN public.orders o ON o.id = i.order_id WHERE i.id = $1::uuid`,
    id,
  );
  if (own[0]) return own[0];
  if (!isStaff(actor)) return null;
  const rows = await tx.$queryRaw<InvoiceRow[]>`
    SELECT invoice_id AS id, number, order_id, reference, user_id, buyer_name, buyer_tin, buyer_address, seller, lines,
           vat_rate::text AS vat_rate, subtotal, vat_amount, total, currency, issued_at, pdf_key_en, pdf_key_am, pdf_rendered_at, refunded_at
      FROM public._finance_invoice(${id}::uuid)`;
  return rows[0] ?? null;
}

export async function getInvoice(tx: Tx, actor: Actor, input: { id: string }): Promise<InvoiceView> {
  const row = await loadInvoice(tx, actor, input.id);
  if (!row) throw new DomainError('invoice_not_found');
  assertCan(actor, 'invoice.read', { ownerId: row.user_id });
  return view(row);
}

export interface InvoiceDownload {
  url: string;
  number: string;
  locale: InvoiceLocale;
  filename: string;
  expires_in: number;
}

/**
 * A presigned link to the invoice's PDF. The buyer and Finance / Admin can ask (matrix key `invoice.read`, `own` for the buyer); the
 * key is read from the row, never taken from the caller, and the link lives five minutes.
 */
export async function getInvoiceDownload(tx: Tx, actor: Actor, input: { id: string; locale?: string }): Promise<InvoiceDownload> {
  const locale = (input.locale ?? 'en') as InvoiceLocale;
  if (!INVOICE_LOCALES.includes(locale)) throw new DomainError('invalid_locale');
  const row = await loadInvoice(tx, actor, input.id);
  if (!row) throw new DomainError('invoice_not_found');
  assertCan(actor, 'invoice.read', { ownerId: row.user_id });
  const key = locale === 'am' ? row.pdf_key_am : row.pdf_key_en;
  if (!key) throw new DomainError('invoice_pdf_pending');
  const url = await presignStorageGet(key, INVOICE_PDF_TTL_SECONDS);
  if (!url) throw new DomainError('invoice_pdf_unavailable');
  return { url, number: row.number, locale, filename: `${row.number}-${locale}.pdf`, expires_in: INVOICE_PDF_TTL_SECONDS };
}

// ---------------------------------------------------------------------------------------------------------------------
// Finance: the invoices table
// ---------------------------------------------------------------------------------------------------------------------

export interface InvoiceListInput {
  q?: string;
  /** ISO instants; `to` is exclusive. */
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface InvoicePage {
  rows: InvoiceSummary[];
  total: number;
}

function instant(v: string | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new DomainError('invalid_date');
  return d;
}

export async function listInvoices(tx: Tx, actor: Actor, input: InvoiceListInput = {}): Promise<InvoicePage> {
  assertCouldAct(actor, 'invoice.read', 'read the invoices');
  assertCouldAct(actor, 'payment.confirm', 'read the invoices');
  const from = instant(input.from);
  const to = instant(input.to);
  const rows = await tx.$queryRaw<
    {
      invoice_id: string; number: string; order_id: string; reference: string; buyer_name: string; buyer_tin: string | null;
      subtotal: string; vat_amount: string; total: string; issued_at: Date; refunded_at: Date | null; has_pdf: boolean; total_count: bigint;
    }[]
  >`SELECT * FROM public._finance_invoices_search(${input.q ?? null}, ${from}::timestamptz, ${to}::timestamptz, ${input.limit ?? 25}::int, ${input.offset ?? 0}::int)`;
  return {
    total: rows[0] ? Number(rows[0].total_count) : 0,
    rows: rows.map((r) => ({
      id: r.invoice_id,
      number: r.number,
      order_id: r.order_id,
      reference: r.reference,
      buyer_name: r.buyer_name,
      buyer_tin: r.buyer_tin,
      subtotal: r.subtotal,
      vat_amount: r.vat_amount,
      total: r.total,
      issued_at: r.issued_at.toISOString(),
      refunded_at: r.refunded_at?.toISOString() ?? null,
      has_pdf: r.has_pdf,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The buyer's "billed to" details
// ---------------------------------------------------------------------------------------------------------------------

export interface BillingDetails {
  legal_name: string | null;
  tin: string | null;
  address: string | null;
}

export interface BillingDetailsInput {
  legal_name?: string | null;
  tin?: string | null;
  address?: string | null;
}

const blank = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

export async function getBillingDetails(tx: Tx, actor: Actor): Promise<BillingDetails> {
  assertCouldAct(actor, 'invoice.read', 'read your billing details');
  const rows = await tx.$queryRaw<BillingDetails[]>`
    SELECT legal_name, tin, address FROM public.billing_details WHERE profile_id = ${actor.id}::uuid`;
  return rows[0] ?? { legal_name: null, tin: null, address: null };
}

/** Saves the details printed as "billed to" on the buyer's next invoices (an invoice already issued is never changed). */
export async function saveBillingDetails(tx: Tx, actor: Actor, input: BillingDetailsInput): Promise<BillingDetails> {
  assertCan(actor, 'order.create');
  const name = blank(input.legal_name);
  const tin = blank(input.tin);
  const address = blank(input.address);
  if (name != null && name.length > 160) throw new DomainError('invalid_billing_name');
  if (tin != null && !TIN_PATTERN.test(tin)) throw new DomainError('invalid_tin');
  if (address != null && address.length > 300) throw new DomainError('invalid_address');
  const rows = await tx.$queryRaw<BillingDetails[]>`
    INSERT INTO public.billing_details (profile_id, legal_name, tin, address)
    VALUES (${actor.id}::uuid, ${name}, ${tin}, ${address})
    ON CONFLICT (profile_id) DO UPDATE SET legal_name = EXCLUDED.legal_name, tin = EXCLUDED.tin, address = EXCLUDED.address
    RETURNING legal_name, tin, address`;
  return rows[0]!;
}

// ---------------------------------------------------------------------------------------------------------------------
// The seller
// ---------------------------------------------------------------------------------------------------------------------

export interface CompanyProfileInput {
  legal_name: string;
  tin?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
}

export async function getCompanyProfile(tx: Tx, actor: Actor): Promise<InvoiceSeller> {
  assertCouldAct(actor, 'payment.confirm', 'read the company profile');
  const rows = await tx.$queryRaw<InvoiceSeller[]>`SELECT legal_name, tin, address, email, phone FROM public.company_profile LIMIT 1`;
  return rows[0] ?? { legal_name: 'Gezalink', tin: null, address: null, email: null, phone: null };
}

/** Admin only (`bank_account.manage`: it is the company's own payment identity). Invoices already issued keep the copy they made. */
export async function updateCompanyProfile(tx: Tx, actor: Actor, input: CompanyProfileInput): Promise<InvoiceSeller> {
  assertCan(actor, 'bank_account.manage');
  const name = (input.legal_name ?? '').trim();
  const tin = blank(input.tin);
  const address = blank(input.address);
  const email = blank(input.email);
  const phone = blank(input.phone);
  if (name === '' || name.length > 160) throw new DomainError('invalid_company_name');
  if (tin != null && !TIN_PATTERN.test(tin)) throw new DomainError('invalid_tin');
  if (address != null && address.length > 300) throw new DomainError('invalid_address');
  if (email != null && (email.length > 120 || !/^[^\s@]+@[^\s@]+$/.test(email))) throw new DomainError('invalid_company_email');
  if (phone != null && phone.length > 40) throw new DomainError('invalid_company_phone');
  const rows = await tx.$queryRaw<InvoiceSeller[]>`
    UPDATE public.company_profile SET legal_name = ${name}, tin = ${tin}, address = ${address}, email = ${email}, phone = ${phone}
    RETURNING legal_name, tin, address, email, phone`;
  if (!rows[0]) throw new DomainError('company_profile_missing');
  return rows[0];
}
