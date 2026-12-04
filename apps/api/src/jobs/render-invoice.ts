/**
 * Job `invoice.render` (S4.7): the PDF of an invoice, in English and Amharic, into the private bucket.
 *
 * `_issue_invoice` queues it in the transaction that confirms an order, so a confirmation never waits for a render and a render
 * that fails never undoes one. The invoice row is the whole input (it is a snapshot: seller, buyer, lines and VAT rate were copied
 * at issue), so the job reads nothing else and a retry renders the same document.
 *
 * Keys are `invoices/<year>/<number>.<locale>.pdf`: the `invoices/` prefix is not in `PUBLIC_PREFIXES`, so `bucketForKey` sends it
 * to the private bucket, and the table's CHECK refuses a key outside the prefix. Idempotent: a language already rendered is left
 * alone. If the private bucket is unset the write throws (it never falls back to the public one), the drain retries and parks the
 * row after `MAX_ATTEMPTS`, and the buyer's download says the PDF is still being prepared.
 *
 * Runs as `service_role` through the plain Prisma client, like the drain itself: it is a worker, not a request path.
 */

import { prisma } from '@Gezalink/database';
import { renderInvoicePdf } from '@Gezalink/api/modules/billing/invoice-pdf';
import { putStorageObject } from '@Gezalink/api/storage';
import type { InvoiceLine, InvoiceLocale, InvoiceView } from '@Gezalink/api/modules/billing';

export const invoicePdfKey = (year: number, number: string, locale: InvoiceLocale): string => `invoices/${year}/${number}.${locale}.pdf`;

const LOCALES: readonly InvoiceLocale[] = ['en', 'am'];

export async function renderInvoiceJob(payload: Record<string, unknown>): Promise<void> {
  const id = payload.invoice_id;
  if (typeof id !== 'string' || !id) throw new Error('invoice.render: payload has no invoice_id');

  const inv = await prisma.invoice.findUnique({ where: { id }, include: { order: { select: { reference: true } } } });
  if (!inv) return;

  const seller = (inv.seller ?? {}) as Record<string, string | null>;
  const view: InvoiceView = {
    id: inv.id,
    number: inv.number,
    order_id: inv.order_id,
    reference: inv.order.reference,
    user_id: inv.user_id,
    buyer_name: inv.buyer_name,
    buyer_tin: inv.buyer_tin,
    buyer_address: inv.buyer_address,
    seller: {
      legal_name: seller.legal_name || 'Gezalink',
      tin: seller.tin ?? null,
      address: seller.address ?? null,
      email: seller.email ?? null,
      phone: seller.phone ?? null,
    },
    lines: Array.isArray(inv.lines) ? (inv.lines as unknown as InvoiceLine[]) : [],
    vat_rate: inv.vat_rate.toString(),
    subtotal: inv.subtotal.toString(),
    vat_amount: inv.vat_amount.toString(),
    total: inv.total.toString(),
    currency: inv.currency,
    issued_at: inv.issued_at.toISOString(),
    pdf_rendered_at: inv.pdf_rendered_at?.toISOString() ?? null,
    refunded_at: inv.refunded_at?.toISOString() ?? null,
    has_pdf: inv.pdf_key_en != null && inv.pdf_key_am != null,
  };

  const existing: Record<InvoiceLocale, string | null> = { en: inv.pdf_key_en, am: inv.pdf_key_am };
  for (const locale of LOCALES) {
    if (existing[locale]) continue;
    const key = invoicePdfKey(inv.year, inv.number, locale);
    await putStorageObject(key, await renderInvoicePdf(view, locale), 'application/pdf');
    // one column per language, and `IS NULL` in the filter: two drains racing on one row write the same key once
    await prisma.invoice.updateMany({
      where: { id, ...(locale === 'en' ? { pdf_key_en: null } : { pdf_key_am: null }) },
      data: { ...(locale === 'en' ? { pdf_key_en: key } : { pdf_key_am: key }), pdf_rendered_at: new Date() },
    });
  }
}
