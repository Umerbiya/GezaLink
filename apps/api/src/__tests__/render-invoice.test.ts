/**
 * S4.7: the `invoice.render` job: the worker around the PDF renderer, with the database and the object store stubbed (the renderer
 * has its own tests in `packages/api`). What is proved: both languages are stored under the private `invoices/` prefix, a language
 * already rendered is left alone, a missing invoice is a finished job, a failed upload throws (so the drain retries) and writes no key.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMany: vi.fn(async (_a: { where: Record<string, unknown>; data: Record<string, unknown> }) => ({ count: 1 })),
  put: vi.fn(async (_k: string, _b: Uint8Array, _t: string) => undefined),
  render: vi.fn(async (_i: unknown, _l: string) => new Uint8Array([37, 80, 68, 70])),
}));
vi.mock('@Gezalink/database', () => ({ prisma: { invoice: { findUnique: h.findUnique, updateMany: h.updateMany } } }));
vi.mock('@Gezalink/api/storage', () => ({ putStorageObject: h.put, bucketForKey: (k: string) => (k.startsWith('invoices/') ? 'docs' : 'media') }));
vi.mock('@Gezalink/api/modules/billing/invoice-pdf', () => ({ renderInvoicePdf: h.render }));

import { invoicePdfKey, renderInvoiceJob } from '../jobs/render-invoice.ts';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'inv-1',
  order_id: 'ord-1',
  user_id: 'u-1',
  year: 2026,
  seq: 42,
  number: 'GZ-INV-2026-000042',
  issued_at: new Date('2026-12-04T10:00:00Z'),
  buyer_name: 'Abebe',
  buyer_tin: null,
  buyer_address: null,
  seller: { legal_name: 'Gezalink', tin: null },
  lines: [],
  vat_rate: { toString: () => '0.1500' },
  subtotal: { toString: () => '100.00' },
  vat_amount: { toString: () => '15.00' },
  total: { toString: () => '115.00' },
  currency: 'ETB',
  pdf_key_en: null,
  pdf_key_am: null,
  pdf_rendered_at: null,
  refunded_at: null,
  order: { reference: 'K7M3PQ' },
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe('invoice.render', () => {
  it('names the keys under the private invoices/ prefix, per year, number and language', () => {
    expect(invoicePdfKey(2026, 'GZ-INV-2026-000042', 'en')).toBe('invoices/2026/GZ-INV-2026-000042.en.pdf');
    expect(invoicePdfKey(2026, 'GZ-INV-2026-000042', 'am')).toBe('invoices/2026/GZ-INV-2026-000042.am.pdf');
  });

  it('renders and stores both languages, then records each key', async () => {
    h.findUnique.mockResolvedValue(row());
    await renderInvoiceJob({ invoice_id: 'inv-1' });
    expect(h.put.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ['invoices/2026/GZ-INV-2026-000042.en.pdf', 'application/pdf'],
      ['invoices/2026/GZ-INV-2026-000042.am.pdf', 'application/pdf'],
    ]);
    expect(h.render.mock.calls.map((c) => c[1])).toEqual(['en', 'am']);
    expect(h.updateMany.mock.calls.map((c) => c[0].where)).toEqual([{ id: 'inv-1', pdf_key_en: null }, { id: 'inv-1', pdf_key_am: null }]);
    expect(h.updateMany.mock.calls[0]![0].data).toMatchObject({ pdf_key_en: 'invoices/2026/GZ-INV-2026-000042.en.pdf' });
  });

  it('hands the renderer the snapshot, with the order reference and decimals as strings', async () => {
    h.findUnique.mockResolvedValue(row());
    await renderInvoiceJob({ invoice_id: 'inv-1' });
    expect(h.render.mock.calls[0]![0]).toMatchObject({ number: 'GZ-INV-2026-000042', reference: 'K7M3PQ', vat_rate: '0.1500', total: '115.00' });
  });

  it('leaves a language that is already rendered alone', async () => {
    h.findUnique.mockResolvedValue(row({ pdf_key_en: 'invoices/2026/GZ-INV-2026-000042.en.pdf' }));
    await renderInvoiceJob({ invoice_id: 'inv-1' });
    expect(h.put).toHaveBeenCalledTimes(1);
    expect(h.put.mock.calls[0]![0]).toMatch(/\.am\.pdf$/);
    h.put.mockClear();
    h.findUnique.mockResolvedValue(row({ pdf_key_en: 'a', pdf_key_am: 'b' }));
    await renderInvoiceJob({ invoice_id: 'inv-1' });
    expect(h.put).not.toHaveBeenCalled();
  });

  it('treats an invoice that is gone as a finished job, and a payload without an id as an error', async () => {
    h.findUnique.mockResolvedValue(null);
    await expect(renderInvoiceJob({ invoice_id: 'nope' })).resolves.toBeUndefined();
    await expect(renderInvoiceJob({})).rejects.toThrow('no invoice_id');
  });

  it('throws when the upload fails and records no key for it, so the drain retries', async () => {
    h.findUnique.mockResolvedValue(row());
    h.put.mockRejectedValueOnce(new Error('private bucket is not configured'));
    await expect(renderInvoiceJob({ invoice_id: 'inv-1' })).rejects.toThrow('private bucket');
    expect(h.updateMany).not.toHaveBeenCalled();
  });
});
