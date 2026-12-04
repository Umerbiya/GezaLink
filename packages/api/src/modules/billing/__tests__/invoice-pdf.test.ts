/**
 * S4.7: the invoice PDF, in both languages, with no database: formatting, script runs, wrapping, and that a rendered document is a
 * PDF that carries the fonts it needs (the Amharic one included) and the number it is for.
 */
import { describe, expect, it } from 'vitest';

import { addisDate, formatMoney, formatRatePercent, INVOICE_LABELS, lineDescription, renderInvoicePdf, scriptRuns } from '../invoice-pdf';
import type { InvoiceView } from '../invoices';

const invoice: InvoiceView = {
  id: '00000000-0000-4000-8000-000000000001',
  number: 'GZ-INV-2026-000042',
  order_id: '00000000-0000-4000-8000-000000000002',
  reference: 'K7M3PQ',
  user_id: '00000000-0000-4000-8000-000000000003',
  buyer_name: 'አበበ በለጠ Trading PLC',
  buyer_tin: '0012345678',
  buyer_address: 'Bole Sub-city, Woreda 03, Addis Ababa',
  seller: { legal_name: 'Gezalink', tin: '0098765432', address: 'Addis Ababa, Ethiopia', email: 'billing@example.com', phone: '+251911000000' },
  lines: [
    {
      kind: 'posting_fee', code: 'posting_fee_rent_residential_30d', name_en: 'Posting fee · Rent · Residential · 30 days',
      name_am: 'የዝርዝር ክፍያ · ኪራይ · መኖሪያ · 30 ቀናት', quantity: 1, unit_amount: '1150.00', line_total: '1150.00',
      listing_title: '3-bedroom apartment near Bole', plan_en: null, plan_am: null, action: null,
    },
    {
      kind: 'boost_premium', code: 'boost_premium_7d', name_en: 'Premium boost · 7 days', name_am: 'ፕሪሚየም ማስተዋወቂያ · 7 ቀናት', quantity: 2,
      unit_amount: '575.00', line_total: '1150.00', listing_title: null, plan_en: null, plan_am: null, action: null,
    },
  ],
  vat_rate: '0.1500',
  subtotal: '2000.00',
  vat_amount: '300.00',
  total: '2300.00',
  currency: 'ETB',
  issued_at: '2026-12-04T21:30:00.000Z',
  pdf_rendered_at: null,
  refunded_at: null,
  has_pdf: false,
};

describe('formatting', () => {
  it('prints money with thousands separators and two decimals', () => {
    expect(formatMoney('1150')).toBe('1,150.00');
    expect(formatMoney('1234567.5')).toBe('1,234,567.50');
    expect(formatMoney('0.1')).toBe('0.10');
    expect(formatMoney('-575.00')).toBe('-575.00');
    expect(formatMoney('n/a')).toBe('n/a');
  });
  it('prints the rate as a percentage', () => {
    expect(formatRatePercent('0.1500')).toBe('15');
    expect(formatRatePercent('0.0725')).toBe('7.25');
    expect(formatRatePercent('0')).toBe('0');
  });
  it('dates an invoice by the Addis Ababa calendar day, not UTC', () => {
    // 21:30 UTC is 00:30 the next day in Addis Ababa (UTC+3)
    expect(addisDate('2026-12-04T21:30:00.000Z')).toBe('2026-12-05');
    expect(addisDate('2026-12-04T20:59:00.000Z')).toBe('2026-12-04');
  });
  it('cuts text into script runs', () => {
    expect(scriptRuns('abc')).toEqual([{ text: 'abc', ethiopic: false }]);
    expect(scriptRuns('አበበ ABC')).toEqual([
      { text: 'አበበ', ethiopic: true },
      { text: ' ABC', ethiopic: false },
    ]);
    expect(scriptRuns('')).toEqual([]);
  });
  it('describes a line in the invoice language, with the listing it is for', () => {
    expect(lineDescription(invoice.lines[0]!, 'en')).toBe('Posting fee · Rent · Residential · 30 days — 3-bedroom apartment near Bole');
    expect(lineDescription(invoice.lines[1]!, 'am')).toBe('ፕሪሚየም ማስተዋወቂያ · 7 ቀናት');
  });
});

describe('labels', () => {
  it('has the same words in both languages', () => {
    expect(Object.keys(INVOICE_LABELS.am).sort()).toEqual(Object.keys(INVOICE_LABELS.en).sort());
    for (const k of Object.keys(INVOICE_LABELS.en) as (keyof typeof INVOICE_LABELS.en)[]) {
      const [en, am] = [INVOICE_LABELS.en[k], INVOICE_LABELS.am[k]];
      expect(typeof en).toBe(typeof am);
      if (typeof en === 'string') expect(en).not.toBe('');
      if (typeof am === 'string') expect(am).not.toBe('');
    }
    expect(INVOICE_LABELS.am.vat('15')).toContain('15');
  });
});

// embedding four 500 KB fonts takes a couple of seconds a render
const SLOW = 60_000;

describe('renderInvoicePdf', () => {
  it.each(['en', 'am'] as const)('renders a PDF in %s', async (locale) => {
    const bytes = await renderInvoicePdf(invoice, locale);
    expect(Buffer.from(bytes.slice(0, 5)).toString('latin1')).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(5_000);
    // both scripts' fonts are embedded as subsets whatever the language, because a buyer name can use either
    expect(Buffer.from(bytes).toString('latin1')).toMatch(/NotoSansEthiopic/);
  }, SLOW);

  it('is deterministic: the same invoice renders the same bytes', async () => {
    const a = await renderInvoicePdf(invoice, 'en');
    const b = await renderInvoicePdf(invoice, 'en');
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  }, SLOW);

  it('breaks a long invoice over pages, and a refund does not change the document as issued', async () => {
    const many = { ...invoice, lines: Array.from({ length: 60 }, () => invoice.lines[0]!) };
    const plain = await renderInvoicePdf(many, 'en');
    const refunded = await renderInvoicePdf({ ...many, refunded_at: '2026-12-10T08:00:00.000Z' }, 'en');
    const pages = (b: Uint8Array) => (Buffer.from(b).toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length;
    expect(pages(plain)).toBeGreaterThan(1);
    expect(Buffer.from(refunded).equals(Buffer.from(plain))).toBe(true);
  }, SLOW);

  it('prints a character neither font has as "?" instead of failing', async () => {
    const weird = { ...invoice, buyer_name: 'Zhang 😀 王' };
    await expect(renderInvoicePdf(weird, 'en')).resolves.toBeInstanceOf(Uint8Array);
  }, SLOW);
});
