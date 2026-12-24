/**
 * S4.7: the Finance console's views and the member's Invoices page rendered to static HTML with realistic data. Not a pixel check:
 * it proves each view renders without throwing in the states that matter (a late receipt with a duplicate warning, a confirmed order
 * with its invoice, an empty queue, a refunded invoice, a revenue report with and without rows) and that the facts a Finance user
 * needs are in the markup. The member page uses the real message catalogs in both languages: a missing key throws.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown } & Record<string, unknown>) => createElement('a', { href, ...rest }, children as never),
  useRouter: () => ({ refresh() {}, push() {} }),
  usePathname: () => '/dashboard/invoices',
}));
vi.mock('@Gezalink/api/modules/billing/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return {
    confirmPaymentAction: ok, rejectPaymentAction: ok, refundOrderAction: ok, getInvoiceDownloadAction: ok,
    updateCompanyProfileAction: ok, saveBillingDetailsAction: ok,
  };
});

import type { FinanceQueuePage, InvoicePage, InvoiceView, OrderListRow, PaymentDetail, RevenueReport } from '@Gezalink/api/modules/billing';
import { InvoicesView as MemberInvoices } from '@/components/invoices/invoices-view';
import { CompanyProfileForm } from './CompanyProfileForm';
import { InvoicesView } from './InvoicesView';
import { OrdersView } from './OrdersView';
import { PaymentDetailView } from './PaymentDetailView';
import { PaymentsQueueView } from './PaymentsQueueView';
import { RevenueView } from './RevenueView';

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';

const queue = (): FinanceQueuePage => ({
  total: 2,
  rows: [
    { order_id: ID, reference: 'K7M4QX', status: 'payment_submitted', user_id: 'u1', user_name: 'Abebe Bikila', total: '1150.00', currency: 'ETB', created_at: '2026-12-02T08:00:00Z',
      latest_receipt_id: 'r1', latest_receipt_flagged: true, waiting_minutes: 30 * 60, submitted_at: '2026-12-02T09:00:00Z', items_summary: 'Posting fee · Rent · Residential · 30 days', sla: 'late' },
    { order_id: 'o2', reference: 'P3NN8A', status: 'payment_submitted', user_id: 'u2', user_name: 'Tigist Haile', total: '575.00', currency: 'ETB', created_at: '2026-12-03T08:00:00Z',
      latest_receipt_id: 'r2', latest_receipt_flagged: false, waiting_minutes: 12, submitted_at: '2026-12-03T08:00:00Z', items_summary: null, sla: 'ok' },
  ],
});

const detail = (over: Partial<PaymentDetail> = {}, status: string = 'payment_submitted'): PaymentDetail => ({
  order: { id: ID, reference: 'K7M4QX', status, subtotal: '1000.00', vat_amount: '150.00', total: '1150.00', currency: 'ETB', provider: 'manual_bank', expires_at: '2026-12-05T08:00:00Z',
    confirmed_at: null, rejected_at: null, rejection_reason: null, cancelled_at: null, refunded_at: null, created_at: '2026-12-02T08:00:00Z', items: [] } as PaymentDetail['order'],
  user_id: 'u1', user_name: 'Abebe Bikila',
  lines: [{ item_id: 'i1', product_code: 'posting_fee_rent_residential_30d', product_name: 'Posting fee · Rent · Residential · 30 days', quantity: 1, unit_amount: '1150.00', listing_id: 'l1', listing_reference: 'GZ-2026-000125', listing_title: 'Two bedroom apartment in Bole', plan_name: null, action: null }],
  receipts: [{ receipt_id: 'r1', payment_id: 'p1', payment_status: 'pending', amount: '1150.00', payment_created_at: '2026-12-02T09:00:00Z', sha256: 'c'.repeat(64), payer_name: 'Abebe B',
    payer_bank: 'CBE', paid_at: '2026-12-02T07:30:00Z', bank_reference: 'FT26336XYZ', flagged_duplicate: true, uploaded_at: '2026-12-02T09:00:00Z', url: 'https://signed.test/receipts/x.jpg', file_kind: 'image' }],
  duplicates: [{ order_id: 'o9', reference: 'ZZ99AA', status: 'confirmed', user_name: 'Other Buyer', total: '1150.00', uploaded_at: '2026-12-01T09:00:00Z' }],
  history: [{ order_id: 'o8', reference: 'HH22BB', status: 'rejected', total: '1150.00', created_at: '2026-12-01T08:00:00Z', invoice_number: null }],
  invoice: null, waiting_minutes: 30 * 60, sla: 'late', sla_hours: 24, ...over,
});

describe('the payments queue', () => {
  it('shows each receipt with its reference, buyer, wait against the SLA, and the duplicate flag', () => {
    const out = html(createElement(PaymentsQueueView, { queue: queue(), page: 1 }));
    const t = text(out);
    for (const s of ['K7M4QX', 'Abebe Bikila', '1,150.00', 'Duplicate file', 'Posting fee · Rent · Residential · 30 days', 'P3NN8A', '575.00', '1 d 6 h', '12 min', 'late']) expect(t).toContain(s);
    expect(out).toContain(`/admin/payments/${ID}`);
    expect(t).toContain('Receipts to check 2');
    expect(t).toContain('Late (over 24 h) 1');
  });
  it('says so when there is nothing to check', () => {
    expect(text(html(createElement(PaymentsQueueView, { queue: { rows: [], total: 0 }, page: 1 })))).toContain('Nothing to check');
  });
  it('pages past 25', () => {
    const out = html(createElement(PaymentsQueueView, { queue: { ...queue(), total: 60 }, page: 2 }));
    expect(out).toContain('/admin/payments?page=3');
    expect(out).toContain('/admin/payments?page=1'.replace('?page=1', ''));
    expect(text(out)).toContain('26–50 of 60');
  });
});

describe('the payment detail', () => {
  it('a receipt to check: the duplicate warning, the lines in words, the receipt, the decision buttons, the SLA', () => {
    const out = html(createElement(PaymentDetailView, { detail: detail() }));
    const t = text(out);
    for (const s of ['K7M4QX', 'Receipt to check', 'The same receipt file is attached to another order', 'ZZ99AA', 'Two bedroom apartment in Bole', 'Total to find in the bank', '1,150.00',
      'Abebe B', 'FT26336XYZ', 'Confirm payment', 'Ask for a clearer receipt', 'Reject receipt', 'HH22BB', 'You cannot decide an order you placed yourself']) expect(t, s).toContain(s);
    expect(out).toContain('https://signed.test/receipts/x.jpg');
    expect(t).not.toContain('Refund order');
  });
  it('a confirmed order offers a refund, not a decision, and carries its invoice', () => {
    const inv = { id: 'inv1', number: 'GZ-INV-2026-000042', order_id: ID, reference: 'K7M4QX', buyer_name: 'Abebe', buyer_tin: null, subtotal: '1000.00', vat_amount: '150.00', total: '1150.00', issued_at: '2026-12-03T08:00:00Z', refunded_at: null, has_pdf: true };
    const t = text(html(createElement(PaymentDetailView, { detail: detail({ invoice: inv, duplicates: [], waiting_minutes: null, sla: null }, 'confirmed') })));
    expect(t).toContain('Refund order');
    expect(t).toContain('GZ-INV-2026-000042');
    expect(t).not.toContain('Confirm payment');
    expect(t).not.toContain('The same receipt file');
  });
  it('a rejected order says why, and a PDF that is not ready says so', () => {
    const inv = { id: 'inv1', number: 'GZ-INV-2026-000043', order_id: ID, reference: 'K7M4QX', buyer_name: 'A', buyer_tin: null, subtotal: '1', vat_amount: '0', total: '1', issued_at: '2026-12-03T08:00:00Z', refunded_at: null, has_pdf: false };
    const rejected = text(html(createElement(PaymentDetailView, { detail: detail({ duplicates: [], waiting_minutes: null, sla: null, order: { ...detail({}, 'rejected').order, rejection_reason: 'amount_mismatch' } }, 'rejected') })));
    expect(rejected).toContain('Rejected: amount mismatch');
    expect(text(html(createElement(PaymentDetailView, { detail: detail({ invoice: inv, duplicates: [] }, 'confirmed') })))).toContain('still being prepared');
  });
});

describe('orders, invoices, revenue', () => {
  const rows: OrderListRow[] = [
    { order_id: ID, reference: 'K7M4QX', status: 'confirmed', user_id: 'u1', user_name: 'Abebe Bikila', total: '1150.00', currency: 'ETB', created_at: '2026-12-02T08:00:00Z', confirmed_at: '2026-12-02T10:00:00Z', invoice_number: 'GZ-INV-2026-000042', items_summary: 'Premium boost · 7 days x2' },
  ];
  it('the orders table filters by status and keeps the search in its links', () => {
    const out = html(createElement(OrdersView, { rows, total: 1, status: 'confirmed', q: 'abebe', page: 1 }));
    expect(text(out)).toContain('GZ-INV-2026-000042');
    expect(text(out)).toContain('Premium boost · 7 days x2');
    expect(out).toContain('/admin/orders?status=refunded&amp;q=abebe');
    expect(out).toContain('aria-current="page"');
    expect(text(html(createElement(OrdersView, { rows: [], total: 0, status: undefined, q: 'x', page: 1 })))).toContain('No orders match');
  });

  const page: InvoicePage = {
    total: 2,
    rows: [
      { id: 'i1', number: 'GZ-INV-2026-000042', order_id: ID, reference: 'K7M4QX', buyer_name: 'Abebe Bikila', buyer_tin: '0012345678', subtotal: '1000.00', vat_amount: '150.00', total: '1150.00', issued_at: '2026-12-03T08:00:00Z', refunded_at: null, has_pdf: true },
      { id: 'i2', number: 'GZ-INV-2026-000043', order_id: 'o2', reference: 'P3NN8A', buyer_name: 'Tigist', buyer_tin: null, subtotal: '500.00', vat_amount: '75.00', total: '575.00', issued_at: '2026-12-03T09:00:00Z', refunded_at: '2026-12-04T09:00:00Z', has_pdf: false },
    ],
  };
  it('the invoices table shows number, buyer, TIN, net, VAT, total, a refunded mark and the PDF state', () => {
    const t = text(html(createElement(InvoicesView, { data: page, q: '', from: '', to: '', page: 1 })));
    for (const s of ['GZ-INV-2026-000042', '0012345678', '1,000.00', '150.00', '1,150.00', 'Refunded', 'Being prepared']) expect(t, s).toContain(s);
  });
  it('the seller form is editable for Admin and read-only for Finance', () => {
    const seller = { legal_name: 'Gezalink PLC', tin: '0098765432', address: 'Addis Ababa', email: null, phone: null };
    const admin = html(createElement(CompanyProfileForm, { seller, canEdit: true }));
    const finance = html(createElement(CompanyProfileForm, { seller, canEdit: false }));
    expect(text(admin)).toContain(' Save ');
    expect(admin).not.toContain('disabled=""');
    expect(text(finance)).not.toContain(' Save ');
    expect(text(finance)).toContain('Only an administrator can change these');
    expect(finance).toContain('disabled=""');
  });

  const report = (rows: RevenueReport['rows']): RevenueReport => ({
    from: '2026-11-30T21:00:00.000Z', to: '2026-12-04T21:00:00.000Z', bucket: 'month',
    summary: { confirmed_orders: 3, subtotal: '3000.00', vat_amount: '450.00', total: '3450.00', refunded_orders: 1, refunded_total: '1150.00', awaiting_review_orders: 2, awaiting_review_total: '1725.00', awaiting_payment_orders: 1, awaiting_payment_total: '575.00' },
    rows,
  });
  it('revenue shows the exact order totals, the refunds, what is outstanding and the rows by product', () => {
    const out = text(html(createElement(RevenueView, {
      report: report([{ bucket: '2026-12', product_kind: 'posting_fee', product_code: 'posting_fee_rent_residential_30d', product_name: 'Posting fee · Rent · Residential · 30 days', orders: 2, units: 2, gross: '2300.00', refunded_gross: '1150.00', net: '1150.00' }]),
      fromDay: '2026-12-01', toDay: '2026-12-04',
    })));
    for (const s of ['3,450.00', '450.00', 'Net of VAT 3,000.00', '1,150.00', 'Confirmed less refunded 2,300.00', '1,725.00', '575.00', 'posting_fee_rent_residential_30d', '2026-12']) expect(out, s).toContain(s);
  });
  it('revenue with no rows says so', () => {
    expect(text(html(createElement(RevenueView, { report: report([]), fromDay: '2026-12-01', toDay: '2026-12-04' })))).toContain('No confirmed orders in this period');
  });
});

describe('the member\'s Invoices page', () => {
  const render = (locale: 'en' | 'am', invoices: InvoiceView[], details: { legal_name: string | null; tin: string | null; address: string | null } = { legal_name: null, tin: null, address: null }) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa', onError: (e: Error) => { throw e; },
      } as never, createElement(MemberInvoices, { invoices, details })),
    );
  const inv = (over: Partial<InvoiceView> = {}): InvoiceView => ({
    id: 'i1', number: 'GZ-INV-2026-000042', order_id: ID, reference: 'K7M4QX', user_id: 'u1', buyer_name: 'Abebe', buyer_tin: null, buyer_address: null,
    seller: { legal_name: 'Gezalink', tin: null, address: null, email: null, phone: null }, lines: [], vat_rate: '0.1500', subtotal: '1000.00', vat_amount: '150.00',
    total: '1150.00', currency: 'ETB', issued_at: '2026-12-03T08:00:00Z', pdf_rendered_at: null, refunded_at: null, has_pdf: true, ...over,
  });

  for (const locale of ['en', 'am'] as const) {
    it(`renders in ${locale}: the list with a PDF button per language, a refunded mark, a PDF not ready, and the form`, () => {
      const out = render(locale, [inv(), inv({ id: 'i2', number: 'GZ-INV-2026-000043', has_pdf: false, refunded_at: '2026-12-04T08:00:00Z' })], { legal_name: 'Sky Trading', tin: '0012345678', address: 'Bole' });
      const t = text(out);
      expect(t).toContain('GZ-INV-2026-000042');
      expect(t).toContain('1,150');
      expect(out).toContain('value="Sky Trading"');
      expect(out).toContain('value="0012345678"');
      expect(out.match(/aria-label="[^"]*GZ-INV-2026-000042/g)).toHaveLength(2);
      expect(out).toContain('disabled=""'); // the second invoice has no PDF yet
      expect(t).toContain(locale === 'en' ? 'The PDF is being prepared' : 'ፒዲኤፉ እየተዘጋጀ ነው');
      expect(t).toContain(locale === 'en' ? 'Refunded' : 'ተመላሽ ተደርጓል');
    });
  }
  it('says there are no invoices yet', () => {
    expect(text(render('en', []))).toContain('No invoices yet');
    expect(text(render('am', []))).toContain('እስካሁን ደረሰኝ የለም');
  });
});
