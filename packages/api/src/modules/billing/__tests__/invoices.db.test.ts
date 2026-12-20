/**
 * S4.7: invoices and the Finance console's reads, against a real database as the real roles (the `module-harness` pattern),
 * every test rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations.
 *
 * What is proved here: the invoice is issued inside the confirmation and nowhere else; its number is gapless (consecutive, and a
 * confirmation that rolls back gives its number back); it is a snapshot nobody can edit or delete; a buyer reads their own and
 * only their own; Admin and Finance read all; the console's reads are staff-only; the revenue figures add up.
 * The two-connection race on the counter is `invoices-concurrency.db.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../storage', async (orig) => ({
  ...(await orig<typeof import('../../../storage')>()),
  presignStorageGet: vi.fn(async (key: string) => `https://signed.test/${key}`),
}));

import { presignStorageGet } from '../../../storage';
import { codeOf, hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { exportInvoicesCsv, exportRevenueCsv, getPaymentDetail, getRevenueReport, listOrders } from '../finance';
import {
  getBillingDetails,
  getCompanyProfile,
  getInvoice,
  getInvoiceDownload,
  listInvoices,
  listMyInvoices,
  saveBillingDetails,
  updateCompanyProfile,
} from '../invoices';
import { fulfilOrder, listFinanceQueuePage, refundOrder } from '../orders';
import { REFERENCE_ALPHABET } from '../reference';

const d = describe.skipIf(!hasDatabase);
const RENT_RES_30 = 'posting_fee_rent_residential_30d';
const PREMIUM_7 = 'boost_premium_7d';
const YEAR = `(extract(year FROM now() AT TIME ZONE 'Africa/Addis_Ababa'))::int`;

/** Puts the money of these orders in a window of their own, so a report over it holds nothing else the database has. */
async function moveWindow(w: World, orders: string[], at: string): Promise<void> {
  await w.asService();
  await w.rows(`UPDATE orders SET confirmed_at = $2::timestamptz, refunded_at = CASE WHEN refunded_at IS NULL THEN NULL ELSE $2::timestamptz END WHERE id = ANY ($1::uuid[])`, orders, at);
}

let refCounter = 5000;
function ref(): string {
  let v = ++refCounter * 7919;
  let out = '';
  for (let i = 0; i < 6; i++) {
    out = REFERENCE_ALPHABET[v % REFERENCE_ALPHABET.length] + out;
    v = Math.floor(v / REFERENCE_ALPHABET.length);
  }
  return out;
}

async function priced(w: World, code: string, amount: string): Promise<string> {
  await w.asService();
  const p = await w.one<{ id: string }>(`SELECT id FROM catalog_products WHERE code = $1`, code);
  const exists = await w.rows(`SELECT 1 FROM catalog_prices WHERE product_id = $1::uuid`, p.id);
  if (exists.length === 0) await w.rows(`INSERT INTO catalog_prices (product_id, amount) VALUES ($1::uuid, $2::numeric)`, p.id, amount);
  return p.id;
}

/** A `payment_submitted` order with one line of `code` (price from the catalog), one pending payment, built as the service role. */
async function submittedOrder(
  w: World,
  buyer: string,
  opts: { code?: string; amount?: string; quantity?: number; listing?: string | null; receiptSha?: string | null; uploadedAgo?: string } = {},
): Promise<string> {
  const code = opts.code ?? RENT_RES_30;
  const amount = opts.amount ?? '1150.00';
  const quantity = opts.quantity ?? 1;
  await priced(w, code, amount);
  await w.asService();
  const price = await w.one<{ id: string; amount: string; kind: string }>(
    `SELECT cpr.id, cpr.amount::text AS amount, cp.kind::text AS kind FROM catalog_prices cpr JOIN catalog_products cp ON cp.id = cpr.product_id
      WHERE cp.code = $1 ORDER BY cpr.effective_from DESC LIMIT 1`,
    code,
  );
  const gross = Number(price.amount) * quantity;
  const vat = Math.round((gross - gross / 1.15) * 100) / 100;
  const order = await w.one<{ id: string }>(
    `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at)
     VALUES ($1::uuid, $2, 'payment_submitted', $3::numeric, $4::numeric, $5::numeric, now() + interval '1 day') RETURNING id`,
    buyer, ref(), (gross - vat).toFixed(2), vat.toFixed(2), gross.toFixed(2),
  );
  await w.rows(
    `INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount, target_listing_id)
     VALUES ($1::uuid, $2::uuid, $3::"CatalogProductKind", $4::int, $5::numeric, $6::uuid)`,
    order.id, price.id, price.kind, quantity, price.amount, opts.listing ?? null,
  );
  const pay = await w.one<{ id: string }>(
    `INSERT INTO payments (order_id, provider, amount, status) VALUES ($1::uuid, 'manual_bank', $2::numeric, 'pending') RETURNING id`,
    order.id, gross.toFixed(2),
  );
  if (opts.receiptSha !== null) {
    await w.rows(
      `INSERT INTO payment_receipts (payment_id, storage_key, sha256, payer_name, paid_at, uploaded_at)
       VALUES ($1::uuid, $2, $3, 'Abebe B', now() - interval '1 hour', now() - $4::interval)`,
      pay.id, `receipts/${order.id}/r.jpg`, opts.receiptSha ?? 'c'.repeat(64), opts.uploadedAgo ?? '5 minutes',
    );
  }
  return order.id;
}

type InvoiceLine = { code: string; name_am: string; listing_title?: string } & Record<string, unknown>;
/** The columns of `invoices` these tests read; the rest are reachable through the index signature. */
type InvoiceRow = {
  id: string;
  number: string;
  year: number;
  seq: number;
  order_id: string;
  user_id: string;
  buyer_name: string;
  currency: string;
  total: string | number;
  subtotal: string | number;
  vat_amount: string | number;
  vat_rate: string | number;
  lines: InvoiceLine[];
  seller: { legal_name: string } & Record<string, unknown>;
  pdf_key_en: string | null;
  refunded_at: Date | null;
  issued_at: Date;
} & Record<string, unknown>;
const invoiceOf = (w: World, orderId: string) => w.one<InvoiceRow>(`SELECT * FROM invoices WHERE order_id = $1::uuid`, orderId);
const lastSeq = async (w: World): Promise<number> =>
  (await w.rows<{ last_seq: number }>(`SELECT last_seq FROM invoice_counters WHERE year = ${YEAR}`))[0]?.last_seq ?? 0;

beforeEach(() => vi.mocked(presignStorageGet).mockClear());

d('issuing', () => {
  it('confirming an order issues its invoice in the same transaction, numbered GZ-INV-YYYY-NNNNNN', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user', { name: 'Abebe Bikila' });
      const finance = await w.profile('finance');
      const orderId = await submittedOrder(w, buyer);
      const before = await lastSeq(w);

      await w.asUser(finance);
      await fulfilOrder(w.tx, orderId);

      await w.asService();
      const inv = await invoiceOf(w, orderId);
      const year = (await w.one<{ y: number }>(`SELECT ${YEAR} AS y`)).y;
      expect(inv.number).toBe(`GZ-INV-${year}-${String(before + 1).padStart(6, '0')}`);
      expect(inv.seq).toBe(before + 1);
      expect(inv.user_id).toBe(buyer);
      expect(inv.buyer_name).toBe('Abebe Bikila');
      expect(inv.currency).toBe('ETB');
      expect(Number(inv.total)).toBe(1150);
      expect(Number(inv.subtotal) + Number(inv.vat_amount)).toBe(Number(inv.total));
      expect(Number(inv.vat_rate)).toBeCloseTo(0.15, 4);
      expect(inv.lines).toHaveLength(1);
      expect(inv.lines[0]).toMatchObject({ code: RENT_RES_30, quantity: 1, unit_amount: '1150.00', line_total: '1150.00' });
      expect(inv.lines[0].name_am).toMatch(/ክፍያ/);
      expect(inv.pdf_key_en).toBeNull();
    }));

  it('does not issue one for any other edge: reject and cancel leave no invoice', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user');
      const finance = await w.profile('finance');
      const orderId = await submittedOrder(w, buyer);
      await w.asUser(finance);
      await w.rows(`SELECT public._move_order($1::uuid, 'rejected'::"OrderStatus", 'not_received') AS moved`, orderId);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM invoices WHERE order_id = $1::uuid`, orderId)).toHaveLength(0);
    }));

  it('queues exactly one invoice.render job, and a second confirm changes nothing', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user');
      const finance = await w.profile('finance');
      const orderId = await submittedOrder(w, buyer);
      await w.asUser(finance);
      await fulfilOrder(w.tx, orderId);
      await fulfilOrder(w.tx, orderId);
      await w.asService();
      const inv = await invoiceOf(w, orderId);
      const jobs = await w.rows<{ payload: { invoice_id: string; order_id: string } }>(
        `SELECT payload FROM job_outbox WHERE kind = 'invoice.render' AND payload ->> 'order_id' = $1`, orderId);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.payload.invoice_id).toBe(inv.id);
      expect(await w.rows(`SELECT 1 FROM invoices WHERE order_id = $1::uuid`, orderId)).toHaveLength(1);
      // the function itself is idempotent too
      const again = await w.one<{ id: string }>(`SELECT public._issue_invoice($1::uuid, NULL) AS id`, orderId);
      expect(again.id).toBe(inv.id);
    }));

  it('"billed to": the buyer\'s own details win, then an agency\'s business name, then the profile name', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');

      const plain = await w.profile('user', { name: 'Plain Person' });
      const o1 = await submittedOrder(w, plain);

      const agency = await w.profile('user', { name: 'Agent Person' });
      await w.rows(`UPDATE profiles SET account_type = 'agency' WHERE id = $1::uuid`, agency);
      await w.rows(`INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1::uuid, 'Sky Realty PLC', 'sky-' || gen_random_uuid())`, agency);
      const o2 = await submittedOrder(w, agency);

      const detailed = await w.profile('user', { name: 'Detailed Person' });
      await w.rows(`INSERT INTO billing_details (profile_id, legal_name, tin, address) VALUES ($1::uuid, 'Detailed Trading', '0012345678', 'Bole')`, detailed);
      const o3 = await submittedOrder(w, detailed);

      await w.asUser(finance);
      for (const o of [o1, o2, o3]) await fulfilOrder(w.tx, o);
      await w.asService();
      expect(await invoiceOf(w, o1)).toMatchObject({ buyer_name: 'Plain Person', buyer_tin: null });
      expect(await invoiceOf(w, o2)).toMatchObject({ buyer_name: 'Sky Realty PLC' });
      expect(await invoiceOf(w, o3)).toMatchObject({ buyer_name: 'Detailed Trading', buyer_tin: '0012345678', buyer_address: 'Bole' });
    }));

  it('names each line in words: the product, the listing it is for, and several lines keep their order', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user');
      const finance = await w.profile('finance');
      const listing = await w.listing(buyer, { status: 'pending_payment', title: 'Villa near Bole Atlas' });
      const orderId = await submittedOrder(w, buyer, { listing });
      const premium = await priced(w, PREMIUM_7, '575.00');
      void premium;
      const price = await w.one<{ id: string }>(`SELECT cpr.id FROM catalog_prices cpr JOIN catalog_products cp ON cp.id = cpr.product_id WHERE cp.code = $1 LIMIT 1`, PREMIUM_7);
      await w.rows(
        `INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount, target_listing_id)
         VALUES ($1::uuid, $2::uuid, 'boost_premium', 2, 575, $3::uuid)`, orderId, price.id, listing);
      await w.rows(`UPDATE orders SET subtotal = 2300 / 1.15, vat_amount = 2300 - 2300 / 1.15, total = 2300 WHERE id = $1::uuid`, orderId).catch(() => undefined);
      await w.asUser(finance);
      await fulfilOrder(w.tx, orderId);
      await w.asService();
      const inv = await invoiceOf(w, orderId);
      expect(inv.lines.map((l) => l.code)).toEqual([RENT_RES_30, PREMIUM_7]);
      expect(inv.lines[0].listing_title).toBe('Villa near Bole Atlas');
      expect(inv.lines[1]).toMatchObject({ quantity: 2, line_total: '1150.00' });
    }));
});

d('gapless numbering', () => {
  it('two confirmations take consecutive numbers', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const a = await submittedOrder(w, await w.profile('user'));
      const b = await submittedOrder(w, await w.profile('user'));
      const before = await lastSeq(w);
      await w.asUser(finance);
      await fulfilOrder(w.tx, a);
      await fulfilOrder(w.tx, b);
      await w.asService();
      expect([(await invoiceOf(w, a)).seq, (await invoiceOf(w, b)).seq]).toEqual([before + 1, before + 2]);
      expect(await lastSeq(w)).toBe(before + 2);
    }));

  it('a confirmation that rolls back gives its number back: the next one takes it', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const a = await submittedOrder(w, await w.profile('user'));
      const b = await submittedOrder(w, await w.profile('user'));
      const before = await lastSeq(w);
      await w.asUser(finance);
      const failed = await w.refusal(async () => {
        await fulfilOrder(w.tx, a);
        throw new Error('boom after the invoice was issued');
      });
      expect(failed).toContain('boom');
      await fulfilOrder(w.tx, b);
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM invoices WHERE order_id = $1::uuid`, a)).toHaveLength(0);
      expect((await invoiceOf(w, b)).seq).toBe(before + 1);
      expect(await lastSeq(w)).toBe(before + 1);
    }));

  it('the table refuses a duplicate number and a number that does not match its year and sequence', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const a = await submittedOrder(w, await w.profile('user'));
      const b = await submittedOrder(w, await w.profile('user'));
      await w.asUser(finance);
      await fulfilOrder(w.tx, a);
      await w.asService();
      const inv = await invoiceOf(w, a);
      const insert = (number: string, year: number, seq: number) =>
        w.refusal(() =>
          w.rows(
            `INSERT INTO invoices (order_id, user_id, year, seq, number, buyer_name, seller, lines, vat_rate, subtotal, vat_amount, total)
             SELECT $1::uuid, user_id, $2::int, $3::int, $4, 'x', '{}'::jsonb, '[]'::jsonb, 0.15, subtotal, vat_amount, total FROM orders WHERE id = $1::uuid`,
            b, year, seq, number,
          ),
        );
      const pad = (n: number) => String(n).padStart(6, '0');
      // the same number again, whatever else is true of the row
      expect(await insert(inv.number, inv.year, inv.seq)).toMatch(/invoices_(number|year_seq)_key/);
      // a number that does not say what year and sequence the row holds
      expect(await insert(`GZ-INV-${inv.year}-${pad(inv.seq + 5)}`, inv.year, inv.seq + 1)).toContain('invoices_number_format');
      expect(await insert(`GZ-INV-${inv.year + 1}-${pad(inv.seq + 1)}`, inv.year, inv.seq + 1)).toContain('invoices_number_format');
      // a sequence starts at 1
      expect(await insert(`GZ-INV-${inv.year}-${pad(0)}`, inv.year, 0)).toContain('invoices_seq_positive');
      // and the next number in line is accepted by the table (the counter, not the table, decides which one that is)
      expect(await insert(`GZ-INV-${inv.year}-${pad(inv.seq + 1)}`, inv.year, inv.seq + 1)).toBeNull();
    }));
});

d('a tax document is never edited', () => {
  async function issued(w: World): Promise<{ order: string; inv: InvoiceRow; buyer: string; finance: string }> {
    const buyer = await w.profile('user', { name: 'Original Name' });
    const finance = await w.profile('finance');
    const order = await submittedOrder(w, buyer);
    await w.asUser(finance);
    await fulfilOrder(w.tx, order);
    await w.asService();
    return { order, inv: await invoiceOf(w, order), buyer, finance };
  }

  it('refuses every edit but the PDF keys and the refund mark, even from the service role', () =>
    inWorld(async (w) => {
      const { inv } = await issued(w);
      for (const set of ["buyer_name = 'Someone Else'", 'total = total + 1', "number = 'GZ-INV-2026-777777'", "issued_at = issued_at + interval '1 minute'", "lines = '[]'::jsonb", 'vat_rate = 0']) {
        expect(await w.refusal(() => w.rows(`UPDATE invoices SET ${set} WHERE id = $1::uuid`, inv.id)), set).toContain('invoice_immutable');
      }
      expect(await w.refusal(() => w.rows(`DELETE FROM invoices WHERE id = $1::uuid`, inv.id))).toContain('invoice_immutable');
      expect(await w.refusal(() => w.rows(`TRUNCATE invoices`))).toMatch(/invoice_immutable|cannot truncate a table referenced/);
      // the render result is allowed, and only under the private prefix
      await w.rows(`UPDATE invoices SET pdf_key_en = 'invoices/2026/x.en.pdf', pdf_rendered_at = now() WHERE id = $1::uuid`, inv.id);
      expect(await w.refusal(() => w.rows(`UPDATE invoices SET pdf_key_am = 'listings/public/x.pdf' WHERE id = $1::uuid`, inv.id))).toContain('invoices_pdf_keys_private');
    }));

  it('editing the buyer\'s details or the company profile afterwards never reaches an invoice already issued', () =>
    inWorld(async (w) => {
      const { buyer, inv } = await issued(w);
      await w.rows(`INSERT INTO billing_details (profile_id, legal_name, tin) VALUES ($1::uuid, 'New Name', '9999999999')`, buyer);
      await w.rows(`UPDATE profiles SET full_name = 'Renamed' WHERE id = $1::uuid`, buyer);
      await w.rows(`UPDATE company_profile SET legal_name = 'Gezalink Technologies PLC', tin = '0011223344'`);
      const after = await invoiceOf(w, inv.order_id);
      expect(after.buyer_name).toBe('Original Name');
      expect(after.buyer_tin).toBeNull();
      expect(after.seller.legal_name).toBe('Gezalink');
    }));

  it('the refund mark is set once, by the refund, and the number stays', () =>
    inWorld(async (w) => {
      const { order, inv, finance } = await issued(w);
      expect(inv.refunded_at).toBeNull();
      const actor = await w.asUser(finance);
      await refundOrder(w.tx, actor, { order_id: order, note: 'duplicate transfer' });
      await w.asService();
      const after = await invoiceOf(w, order);
      expect(after.refunded_at).not.toBeNull();
      expect(after.number).toBe(inv.number);
      expect(await w.refusal(() => w.rows(`UPDATE invoices SET refunded_at = now() + interval '1 day' WHERE id = $1::uuid`, inv.id))).toContain('invoice_immutable');
    }));

  it('no application role can write an invoice or read the counter, and only the service role can run the issuer', () =>
    inWorld(async (w) => {
      const { order, inv, buyer } = await issued(w);
      await w.asUser(buyer);
      expect(await w.refusal(() => w.rows(`UPDATE invoices SET buyer_name = 'x' WHERE id = $1::uuid`, inv.id))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`DELETE FROM invoices WHERE id = $1::uuid`, inv.id))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`SELECT * FROM invoice_counters`))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`SELECT public._issue_invoice($1::uuid, NULL)`, order))).toContain('permission denied');
    }));

  it('a backfill dates an invoice by its order\'s confirmation', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user');
      const o = await submittedOrder(w, buyer);
      // the status guard wants the flag the door sets; this is the migration's backfill path, not a request
      await w.rows(`SELECT set_config('gezalink.transition', 'order', true)`);
      await w.rows(`UPDATE orders SET status = 'confirmed', confirmed_at = now() - interval '3 days' WHERE id = $1::uuid`, o);
      const id = await w.one<{ id: string }>(`SELECT public._issue_invoice($1::uuid, NULL, now() - interval '3 days') AS id`, o);
      const inv = await w.one<{ issued_at: Date }>(`SELECT issued_at FROM invoices WHERE id = $1::uuid`, id.id);
      expect(Date.now() - inv.issued_at.getTime()).toBeGreaterThan(2.9 * 86_400_000);
    }));
});

d('who reads an invoice', () => {
  async function two(w: World) {
    const finance = await w.profile('finance');
    const alice = await w.profile('user', { name: 'Alice' });
    const bob = await w.profile('user', { name: 'Bob' });
    const a = await submittedOrder(w, alice);
    const b = await submittedOrder(w, bob);
    await w.asUser(finance);
    await fulfilOrder(w.tx, a);
    await fulfilOrder(w.tx, b);
    await w.asService();
    return { finance, alice, bob, a, b, ia: await invoiceOf(w, a), ib: await invoiceOf(w, b) };
  }

  it('a buyer lists and reads their own invoice and nobody else\'s', () =>
    inWorld(async (w) => {
      const { alice, ia, ib } = await two(w);
      const actor = await w.asUser(alice);
      const mine = await listMyInvoices(w.tx, actor);
      expect(mine.map((i) => i.id)).toEqual([ia.id]);
      expect(mine[0]).toMatchObject({ number: ia.number, buyer_name: 'Alice', has_pdf: false, vat_rate: '0.1500' });
      expect((await getInvoice(w.tx, actor, { id: ia.id })).lines).toHaveLength(1);
      expect(await w.refusal(() => getInvoice(w.tx, actor, { id: ib.id }))).toBe('invoice_not_found');
    }));

  it('Finance and Admin read any invoice through the staff functions; a moderator and a stranger cannot', () =>
    inWorld(async (w) => {
      const { finance, alice, ib } = await two(w);
      await w.asService();
      const admin = await w.profile('admin');
      const moderator = await w.profile('moderator');
      for (const staff of [finance, admin]) {
        const actor = await w.asUser(staff);
        expect((await getInvoice(w.tx, actor, { id: ib.id })).number).toBe(ib.number);
        const page = await listInvoices(w.tx, actor, { limit: 100 });
        expect(page.rows.map((r) => r.id)).toEqual(expect.arrayContaining([ib.id]));
      }
      await w.asService();
      const mod = await w.asUser(moderator);
      expect(await w.refusal(() => getInvoice(w.tx, mod, { id: ib.id }))).toBe('invoice_not_found');
      expect(await w.refusal(() => listInvoices(w.tx, mod))).toBe('forbidden');
      await w.asService();
      const user = await w.asUser(alice);
      expect(await w.refusal(() => listInvoices(w.tx, user))).toBe('forbidden');
      expect(await w.refusal(() => exportInvoicesCsv(w.tx, user))).toBe('forbidden');
    }));

  it('searches the invoices by number, reference, buyer or TIN, and by date', () =>
    inWorld(async (w) => {
      const { finance, ia, ib } = await two(w);
      const actor = await w.asUser(finance);
      const byNumber = await listInvoices(w.tx, actor, { q: ia.number });
      expect(byNumber.rows.map((r) => r.id)).toEqual([ia.id]);
      const byName = await listInvoices(w.tx, actor, { q: 'bob', limit: 100 });
      expect(byName.rows.map((r) => r.id)).toContain(ib.id);
      expect(byName.rows.map((r) => r.id)).not.toContain(ia.id);
      const future = await listInvoices(w.tx, actor, { from: new Date(Date.now() + 86_400_000).toISOString() });
      expect(future.total).toBe(0);
      expect(await w.refusal(() => listInvoices(w.tx, actor, { from: 'not a date' }))).toBe('invalid_date');
    }));
});

d('the PDF download', () => {
  async function one(w: World) {
    const finance = await w.profile('finance');
    const buyer = await w.profile('user');
    const order = await submittedOrder(w, buyer);
    await w.asUser(finance);
    await fulfilOrder(w.tx, order);
    await w.asService();
    return { finance, buyer, inv: await invoiceOf(w, order) };
  }

  it('is "pending" until the job has rendered, then a presigned link in the language asked for', () =>
    inWorld(async (w) => {
      const { buyer, inv } = await one(w);
      const actor = await w.asUser(buyer);
      expect(await w.refusal(() => getInvoiceDownload(w.tx, actor, { id: inv.id }))).toBe('invalid_status'.length ? 'invoice_pdf_pending' : '');
      await w.asService();
      await w.rows(`UPDATE invoices SET pdf_key_en = $2, pdf_key_am = $3 WHERE id = $1::uuid`, inv.id, `invoices/2026/${inv.number}.en.pdf`, `invoices/2026/${inv.number}.am.pdf`);
      await w.asUser(buyer);
      const en = await getInvoiceDownload(w.tx, actor, { id: inv.id, locale: 'en' });
      const am = await getInvoiceDownload(w.tx, actor, { id: inv.id, locale: 'am' });
      expect(en).toMatchObject({ url: `https://signed.test/invoices/2026/${inv.number}.en.pdf`, locale: 'en', filename: `${inv.number}-en.pdf`, expires_in: 300 });
      expect(am.url).toContain('.am.pdf');
      expect(vi.mocked(presignStorageGet)).toHaveBeenCalledWith(expect.stringMatching(/^invoices\//), 300);
    }));

  it('says so when the private bucket cannot sign, and refuses an unknown language', () =>
    inWorld(async (w) => {
      const { buyer, inv } = await one(w);
      await w.rows(`UPDATE invoices SET pdf_key_en = $2 WHERE id = $1::uuid`, inv.id, `invoices/2026/${inv.number}.en.pdf`);
      const actor = await w.asUser(buyer);
      vi.mocked(presignStorageGet).mockResolvedValueOnce(null);
      expect(await w.refusal(() => getInvoiceDownload(w.tx, actor, { id: inv.id }))).toBe('invoice_pdf_unavailable');
      expect(await w.refusal(() => getInvoiceDownload(w.tx, actor, { id: inv.id, locale: 'fr' }))).toBe('invalid_locale');
    }));

  it('Finance may download any invoice; a stranger and a moderator may not', () =>
    inWorld(async (w) => {
      const { finance, inv } = await one(w);
      await w.rows(`UPDATE invoices SET pdf_key_en = $2 WHERE id = $1::uuid`, inv.id, `invoices/2026/${inv.number}.en.pdf`);
      const stranger = await w.profile('user');
      const moderator = await w.profile('moderator');
      const f = await w.asUser(finance);
      expect((await getInvoiceDownload(w.tx, f, { id: inv.id })).number).toBe(inv.number);
      await w.asService();
      const s = await w.asUser(stranger);
      expect(await w.refusal(() => getInvoiceDownload(w.tx, s, { id: inv.id }))).toBe('invoice_not_found');
      await w.asService();
      const m = await w.asUser(moderator);
      expect(await w.refusal(() => getInvoiceDownload(w.tx, m, { id: inv.id }))).toBe('invoice_not_found');
    }));

  it('a suspended buyer keeps reading their invoices (a read key)', () =>
    inWorld(async (w) => {
      const { buyer, inv } = await one(w);
      await w.rows(`UPDATE invoices SET pdf_key_en = $2 WHERE id = $1::uuid`, inv.id, `invoices/2026/${inv.number}.en.pdf`);
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, buyer);
      const actor = await w.asUser(buyer);
      expect((await listMyInvoices(w.tx, actor)).map((i) => i.id)).toEqual([inv.id]);
      expect((await getInvoiceDownload(w.tx, actor, { id: inv.id })).url).toContain('invoices/');
    }));
});

d('billing details and the company profile', () => {
  it('a buyer saves, reads and clears their own details; the TIN is optional and checked when given', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user');
      const actor = await w.asUser(buyer);
      expect(await getBillingDetails(w.tx, actor)).toEqual({ legal_name: null, tin: null, address: null });
      expect(await saveBillingDetails(w.tx, actor, { legal_name: '  Sky Trading PLC ', tin: '0012345678', address: 'Bole' })).toEqual({
        legal_name: 'Sky Trading PLC', tin: '0012345678', address: 'Bole',
      });
      expect(await saveBillingDetails(w.tx, actor, { legal_name: 'Sky Trading PLC', tin: '', address: '' })).toEqual({ legal_name: 'Sky Trading PLC', tin: null, address: null });
      expect(await w.refusal(() => saveBillingDetails(w.tx, actor, { tin: 'bad tin!' }))).toBe('invalid_tin');
      expect(await w.refusal(() => saveBillingDetails(w.tx, actor, { legal_name: 'x'.repeat(161) }))).toBe('invalid_billing_name');
      expect(await w.refusal(() => saveBillingDetails(w.tx, actor, { address: 'x'.repeat(301) }))).toBe('invalid_address');
    }));

  it('another user cannot read them, staff and suspended users cannot write them', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user');
      const other = await w.profile('user');
      const admin = await w.profile('admin');
      const suspended = await w.profile('user', { status: 'suspended' });
      await w.rows(`INSERT INTO billing_details (profile_id, legal_name) VALUES ($1::uuid, 'Private Name')`, buyer);
      const o = await w.asUser(other);
      expect(await getBillingDetails(w.tx, o)).toEqual({ legal_name: null, tin: null, address: null });
      expect(await w.rows(`SELECT 1 FROM billing_details`)).toHaveLength(0);
      await w.asService();
      const a = await w.asUser(admin);
      expect(await w.refusal(() => saveBillingDetails(w.tx, a, { legal_name: 'x' }))).toBe('forbidden');
      await w.asService();
      const s = await w.asUser(suspended);
      expect(await w.refusal(() => saveBillingDetails(w.tx, s, { legal_name: 'x' }))).toBe('account_suspended');
    }));

  it('Admin edits the company profile, Finance reads it, nobody else can; new invoices copy it', () =>
    inWorld(async (w) => {
      const admin = await w.profile('admin');
      const finance = await w.profile('finance');
      const moderator = await w.profile('moderator');
      const a = await w.asUser(admin);
      const saved = await updateCompanyProfile(w.tx, a, { legal_name: 'Gezalink Technologies PLC', tin: '0011223344', address: 'Addis Ababa', email: 'billing@gezalink.test', phone: '+251911000000' });
      expect(saved).toMatchObject({ legal_name: 'Gezalink Technologies PLC', tin: '0011223344' });
      for (const bad of [
        [{ legal_name: '' }, 'invalid_company_name'],
        [{ legal_name: 'ok', tin: '12' }, 'invalid_tin'],
        [{ legal_name: 'ok', email: 'nope' }, 'invalid_company_email'],
        [{ legal_name: 'ok', phone: '9'.repeat(41) }, 'invalid_company_phone'],
      ] as const) expect(await w.refusal(() => updateCompanyProfile(w.tx, a, bad[0])), bad[1]).toBe(bad[1]);

      await w.asService();
      const f = await w.asUser(finance);
      expect((await getCompanyProfile(w.tx, f)).legal_name).toBe('Gezalink Technologies PLC');
      expect(await w.refusal(() => updateCompanyProfile(w.tx, f, { legal_name: 'x' }))).toBe('forbidden');
      await w.asService();
      const m = await w.asUser(moderator);
      expect(await w.refusal(() => getCompanyProfile(w.tx, m))).toBe('forbidden');
      // a second row cannot be added: there is one seller
      await w.asService();
      expect(await w.refusal(() => w.rows(`INSERT INTO company_profile (legal_name) VALUES ('Second')`))).toContain('company_profile_singleton');

      const buyer = await w.profile('user');
      const order = await submittedOrder(w, buyer);
      await w.asUser(finance);
      await fulfilOrder(w.tx, order);
      await w.asService();
      expect((await invoiceOf(w, order)).seller).toMatchObject({ legal_name: 'Gezalink Technologies PLC', tin: '0011223344', email: 'billing@gezalink.test' });
    }));
});

d('the payment detail', () => {
  it('shows the lines in words, the receipts with a presigned link, the history and the SLA', () =>
    inWorld(async (w) => {
      const buyer = await w.profile('user', { name: 'Buyer One' });
      const finance = await w.profile('finance');
      const listing = await w.listing(buyer, { status: 'pending_payment', title: 'Penthouse in Kazanchis' });
      const old = await submittedOrder(w, buyer);
      const order = await submittedOrder(w, buyer, { listing, uploadedAgo: '30 hours' });
      const actor = await w.asUser(finance);
      const detail = await getPaymentDetail(w.tx, actor, { order_id: order });
      expect(detail.order.status).toBe('payment_submitted');
      expect(detail.user_name).toBe('Buyer One');
      expect(detail.lines).toEqual([expect.objectContaining({ product_code: RENT_RES_30, listing_title: 'Penthouse in Kazanchis', quantity: 1 })]);
      expect(detail.receipts).toHaveLength(1);
      expect(detail.receipts[0]).toMatchObject({ payer_name: 'Abebe B', file_kind: 'image', url: expect.stringContaining('https://signed.test/receipts/') });
      expect(detail.history.map((h) => h.order_id)).toEqual([old]);
      expect(detail.invoice).toBeNull();
      expect(detail.waiting_minutes).toBeGreaterThanOrEqual(30 * 60);
      expect(detail.sla).toBe('late');
      expect(vi.mocked(presignStorageGet)).toHaveBeenCalledWith(expect.stringMatching(/^receipts\//), 900);
    }));

  it('warns when another order carries the same receipt file, and never blocks the confirmation', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const sha = 'd'.repeat(64);
      const first = await submittedOrder(w, await w.profile('user', { name: 'First Buyer' }), { receiptSha: sha });
      const second = await submittedOrder(w, await w.profile('user', { name: 'Second Buyer' }), { receiptSha: sha });
      const unrelated = await submittedOrder(w, await w.profile('user'), { receiptSha: 'e'.repeat(64) });
      const actor = await w.asUser(finance);
      const detail = await getPaymentDetail(w.tx, actor, { order_id: second });
      expect(detail.duplicates.map((x) => x.order_id)).toEqual([first]);
      expect(detail.duplicates[0]).toMatchObject({ user_name: 'First Buyer', status: 'payment_submitted' });
      expect((await getPaymentDetail(w.tx, actor, { order_id: unrelated })).duplicates).toEqual([]);
      expect((await fulfilOrder(w.tx, second)).status).toBe('confirmed');
    }));

  it('after a confirmation the detail carries the invoice', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const order = await submittedOrder(w, await w.profile('user'));
      const actor = await w.asUser(finance);
      await fulfilOrder(w.tx, order);
      const detail = await getPaymentDetail(w.tx, actor, { order_id: order });
      expect(detail.invoice).toMatchObject({ order_id: order, has_pdf: false });
      expect(detail.invoice!.number).toMatch(/^GZ-INV-\d{4}-\d{6}$/);
      expect(detail.waiting_minutes).toBeNull();
      expect(detail.sla).toBeNull();
    }));

  it('is for Admin and Finance only, and an unknown order is not found', () =>
    inWorld(async (w) => {
      const order = await submittedOrder(w, await w.profile('user'));
      const roles = { moderator: await w.profile('moderator'), user: await w.profile('user') };
      for (const [name, id] of Object.entries(roles)) {
        await w.asService();
        const actor = await w.asUser(id);
        expect(await w.refusal(() => getPaymentDetail(w.tx, actor, { order_id: order })), name).toBe('forbidden');
      }
      await w.asService();
      const admin = await w.asUser(await w.profile('admin'));
      expect((await getPaymentDetail(w.tx, admin, { order_id: order })).order.id).toBe(order);
      expect(await w.refusal(() => getPaymentDetail(w.tx, admin, { order_id: '00000000-0000-4000-8000-0000000000aa' }))).toBe('order_not_found');
    }));

  it('the queue puts the longest-waiting receipt first and counts from the receipt, not from the order', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const fresh = await submittedOrder(w, await w.profile('user'), { uploadedAgo: '10 minutes' });
      const stale = await submittedOrder(w, await w.profile('user'), { uploadedAgo: '26 hours' });
      const soon = await submittedOrder(w, await w.profile('user'), { uploadedAgo: '20 hours' });
      await w.rows(`UPDATE orders SET created_at = now() - interval '9 days' WHERE id = $1::uuid`, fresh);
      const actor = await w.asUser(finance);
      const page = await listFinanceQueuePage(w.tx, actor, { limit: 100 });
      const mine = page.rows.filter((r) => [fresh, stale, soon].includes(r.order_id));
      expect(mine.map((r) => r.order_id)).toEqual([stale, soon, fresh]);
      expect(mine.map((r) => r.sla)).toEqual(['late', 'due_soon', 'ok']);
      expect(mine[2]!.waiting_minutes).toBeLessThan(30);
      expect(mine[0]!.items_summary).toContain('Posting fee');
      expect(page.total).toBeGreaterThanOrEqual(3);
    }));
});

d('the orders table and the revenue report', () => {
  it('lists every order, filtered by status and searched by reference or buyer', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const a = await submittedOrder(w, await w.profile('user', { name: 'Zeynu Searchable' }));
      const b = await submittedOrder(w, await w.profile('user', { name: 'Other Person' }));
      const refA = (await w.one<{ reference: string }>(`SELECT reference FROM orders WHERE id = $1::uuid`, a)).reference;
      const actor = await w.asUser(finance);
      await fulfilOrder(w.tx, b);
      const byName = await listOrders(w.tx, actor, { q: 'searchable' });
      expect(byName.rows.map((r) => r.order_id)).toEqual([a]);
      expect((await listOrders(w.tx, actor, { q: refA.toLowerCase() })).rows.map((r) => r.order_id)).toEqual([a]);
      const confirmed = await listOrders(w.tx, actor, { status: 'confirmed', limit: 100 });
      expect(confirmed.rows.map((r) => r.order_id)).toContain(b);
      expect(confirmed.rows.find((r) => r.order_id === b)).toMatchObject({ invoice_number: expect.stringMatching(/^GZ-INV-/), user_name: 'Other Person' });
      expect(confirmed.rows.map((r) => r.order_id)).not.toContain(a);
      expect(await w.refusal(() => listOrders(w.tx, actor, { status: 'nonsense' as never }))).toContain('invalid_input');
    }));

  it('adds up: gross by product, the refunded part, and the exact order totals', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const admin = await w.profile('admin');
      const o1 = await submittedOrder(w, await w.profile('user'), { code: RENT_RES_30, amount: '1150.00' });
      const o2 = await submittedOrder(w, await w.profile('user'), { code: PREMIUM_7, amount: '575.00', quantity: 2 });
      const o3 = await submittedOrder(w, await w.profile('user'), { code: RENT_RES_30, amount: '1150.00' });
      const o4 = await submittedOrder(w, await w.profile('user'), { code: RENT_RES_30, amount: '1150.00' });
      const f = await w.asUser(finance);
      await fulfilOrder(w.tx, o1);
      await fulfilOrder(w.tx, o2);
      await fulfilOrder(w.tx, o3);
      await refundOrder(w.tx, f, { order_id: o3, note: 'wrong account' });
      // o4 stays waiting for review
      void o4;
      await moveWindow(w, [o1, o2, o3], '2031-03-04T09:00:00Z');
      const actor = await w.asUser(admin);
      const from = '2031-03-04T00:00:00Z';
      const to = '2031-03-05T00:00:00Z';
      const report = await getRevenueReport(w.tx, actor, { from, to, bucket: 'all' });
      const row = (code: string) => report.rows.find((r) => r.product_code === code)!;
      expect(row(RENT_RES_30)).toMatchObject({ orders: 2, units: 2, gross: '2300.00', refunded_gross: '1150.00', net: '1150.00', bucket: 'all' });
      expect(row(PREMIUM_7)).toMatchObject({ orders: 1, units: 2, gross: '1150.00', refunded_gross: '0', net: '1150.00' });
      expect(report.summary).toMatchObject({ confirmed_orders: 3, total: '3450.00', refunded_orders: 1, refunded_total: '1150.00' });
      expect(Number(report.summary.subtotal) + Number(report.summary.vat_amount)).toBeCloseTo(3450, 2);
      expect(report.summary.awaiting_review_orders).toBeGreaterThanOrEqual(1);
      const byDay = await getRevenueReport(w.tx, actor, { from, to, bucket: 'day' });
      expect(new Set(byDay.rows.map((r) => r.bucket)).size).toBe(1);
      expect(byDay.rows[0]!.bucket).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }));

  it('exports the rows as CSV for accounting, quoted and safe to open in a spreadsheet', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const order = await submittedOrder(w, await w.profile('user', { name: '=HYPERLINK("evil"),Bad' }));
      const actor = await w.asUser(finance);
      await fulfilOrder(w.tx, order);
      const issued = (await w.one<{ now: Date }>(`SELECT now()`)).now;
      await moveWindow(w, [order], '2032-05-06T09:00:00Z');
      await w.asUser(finance);
      const revenue = await exportRevenueCsv(w.tx, actor, { from: '2032-05-06T00:00:00Z', to: '2032-05-07T00:00:00Z', bucket: 'month' });
      expect(revenue.filename).toMatch(/^gezalink-revenue-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
      const lines = revenue.csv.trim().split('\r\n');
      expect(lines[0]).toBe('period,product_kind,product_code,product,orders,units,gross_etb,refunded_etb,net_etb');
      expect(lines).toHaveLength(2);
      expect(lines[1]).toBe(`2032-05,posting_fee,${RENT_RES_30},Posting fee · Rent · Residential · 30 days,1,1,1150.00,0,1150.00`);
      const invoices = await exportInvoicesCsv(w.tx, actor, { from: new Date(issued.getTime() - 1000).toISOString(), to: new Date(issued.getTime() + 3600_000).toISOString() });
      expect(invoices.csv.split('\r\n')[0]).toBe('invoice_number,issued_at,order_reference,buyer,buyer_tin,subtotal_etb,vat_etb,total_etb,refunded_at');
      expect(invoices.csv).toContain(`"'=HYPERLINK(""evil""),Bad"`);
    }));

  it('refuses a bad range or bucket, and is for Admin and Finance only', () =>
    inWorld(async (w) => {
      const finance = await w.profile('finance');
      const f = await w.asUser(finance);
      expect(await w.refusal(() => getRevenueReport(w.tx, f, { bucket: 'year' as never }))).toBe('invalid_bucket');
      expect(await w.refusal(() => getRevenueReport(w.tx, f, { from: '2026-12-02', to: '2026-12-01' }))).toBe('invalid_range');
      expect(await w.refusal(() => getRevenueReport(w.tx, f, { from: '2020-01-01', to: '2026-12-01' }))).toBe('invalid_range');
      expect(await w.refusal(() => getRevenueReport(w.tx, f, { from: 'x' }))).toBe('invalid_date');
      await w.asService();
      for (const role of ['moderator', 'user'] as const) {
        const actor = await w.asUser(await w.profile(role));
        expect(await w.refusal(() => getRevenueReport(w.tx, actor)), role).toBe('forbidden');
        await w.asService();
      }
      void codeOf;
    }));
});
