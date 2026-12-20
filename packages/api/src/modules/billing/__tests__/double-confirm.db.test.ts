/**
 * Stage 4 exit gate: "double confirm creates exactly one set of entitlements", with two real connections.
 *
 * The rolled-back suites cannot show a lock, so this one commits its fixtures and removes exactly what it made in `afterAll` (as the
 * connecting superuser with triggers off, because the price table, the ledger and an invoice each refuse a DELETE), then checks the
 * table counts and the year's invoice counter are back where they were. Same method as `invoices-concurrency.db.test.ts`; the
 * difference is that the order here has LINES, so the confirmation mints stock: that is what a double click must not double.
 *
 * Two Finance tabs confirm one order at the same moment. The second waits on the order row, finds it confirmed and is refused
 * (`illegal_transition`). Afterwards the buyer holds exactly one set of entitlements (one slot per unit, the boost, the refresh
 * pack's units), one ledger row each, one invoice and one render job. A third, later confirmation (a double click after the page
 * reloaded) changes nothing either.
 */
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const d = describe.skipIf(!hasDatabase);
const YEAR = `(extract(year FROM now() AT TIME ZONE 'Africa/Addis_Ababa'))::int`;

const connect = async (asServiceRole: boolean): Promise<Client> => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ...(asServiceRole ? { options: '-c role=service_role' } : {}) });
  await c.connect();
  return c;
};

const open = new Set<Client>();

async function begin(userId: string): Promise<Client> {
  const c = await connect(true);
  await c.query('BEGIN');
  await c.query('SET LOCAL ROLE authenticated');
  await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
  open.add(c);
  return c;
}
async function commit(c: Client): Promise<void> {
  await c.query('COMMIT');
  open.delete(c);
  await c.end();
}
async function rollback(c: Client): Promise<void> {
  open.delete(c);
  await c.query('ROLLBACK').catch(() => undefined);
  await c.end().catch(() => undefined);
}

type Settled = { ok: true; rows: Record<string, unknown>[] } | { ok: false; message: string };
function start(c: Client, sql: string, params: unknown[]): Promise<Settled> {
  return c.query(sql, params).then(
    (res) => ({ ok: true as const, rows: res.rows }),
    (e: Error) => ({ ok: false as const, message: e.message }),
  );
}

let admin: Client;
let cleanup: Client;

async function waitUntilHeld(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const { rows } = await cleanup.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
    );
    if (rows[0]!.n > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the second connection was never held on a lock: the race did not happen');
}

const made = { profiles: [] as string[], orders: [] as string[], prices: [] as string[], products: [] as string[] };
let finance: string;
let counterBefore: number | null;
let before: Record<string, number>;
const COUNTED = [
  'profiles', 'orders', 'order_items', 'payments', 'invoices', 'invoice_counters', 'audit_logs', 'job_outbox', 'entitlements',
  'entitlement_ledger', 'catalog_prices',
];

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of COUNTED) out[t] = (await admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0]!.n;
  return out;
}
const counter = async (): Promise<number | null> =>
  (await admin.query<{ last_seq: number }>(`SELECT last_seq FROM public.invoice_counters WHERE year = ${YEAR}`)).rows[0]?.last_seq ?? null;

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const reference = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

const LINES = [
  { code: 'posting_fee_rent_residential_30d', quantity: 2 },
  { code: 'boost_premium_7d', quantity: 1 },
  { code: 'boost_featured_7d', quantity: 1 },
  { code: 'boost_refresh_pack_5', quantity: 1 },
];
// 2 slots + 1 Premium + 1 Featured + the pack's units
const EXPECTED_UNITS = 2 + 1 + 1 + 5;

async function submittedOrder(): Promise<{ orderId: string; buyer: string }> {
  const buyer = (await admin.query<{ id: string }>(`INSERT INTO profiles (id, full_name, role, status) VALUES (gen_random_uuid(), 'T double buyer', 'user', 'active') RETURNING id`)).rows[0]!.id;
  made.profiles.push(buyer);
  // R6.1: `order_items` is guarded by `fn_order_items_price_matches` (the price must be in force at the order's created_at), and
  // this suite commits each statement on its own, so the prices are made FIRST and the order after them.
  const priced: { price: string; kind: string; quantity: number }[] = [];
  for (const line of LINES) {
    const p = (await admin.query<{ id: string; kind: string }>(`SELECT id, kind::text FROM catalog_products WHERE code = $1`, [line.code])).rows[0]!;
    const price = (
      await admin.query<{ id: string }>(`INSERT INTO catalog_prices (product_id, amount, effective_from) VALUES ($1::uuid, 100, clock_timestamp()) RETURNING id`, [p.id])
    ).rows[0]!.id;
    made.prices.push(price);
    made.products.push(p.id);
    priced.push({ price, kind: p.kind, quantity: line.quantity });
  }
  const orderId = (
    await admin.query<{ id: string }>(
      `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at)
       VALUES ($1::uuid, $2, 'payment_submitted', 1000, 150, 1150, now() + interval '1 day') RETURNING id`,
      [buyer, reference()],
    )
  ).rows[0]!.id;
  made.orders.push(orderId);
  for (const line of priced) {
    await admin.query(
      `INSERT INTO order_items (order_id, price_id, product_kind, quantity, unit_amount) VALUES ($1::uuid, $2::uuid, $3::"CatalogProductKind", $4, 100)`,
      [orderId, line.price, line.kind, line.quantity],
    );
  }
  await admin.query(`INSERT INTO payments (order_id, amount, status) VALUES ($1::uuid, 1150, 'pending')`, [orderId]);
  return { orderId, buyer };
}

const confirm = `SELECT public._move_order($1::uuid, 'confirmed'::"OrderStatus") AS moved`;

beforeAll(async () => {
  if (!hasDatabase) return;
  admin = await connect(true);
  cleanup = await connect(false);
  before = await counts();
  counterBefore = await counter();
  finance = (await admin.query<{ id: string }>(`INSERT INTO profiles (id, full_name, role, status) VALUES (gen_random_uuid(), 'T double finance', 'finance', 'active') RETURNING id`)).rows[0]!.id;
  made.profiles.push(finance);
});

afterEach(async () => {
  for (const c of [...open]) await rollback(c);
});

afterAll(async () => {
  if (!hasDatabase) return;
  try {
    await cleanup.query('BEGIN');
    await cleanup.query(`SET LOCAL session_replication_role = replica`);
    const invoices = (await cleanup.query<{ id: string }>(`SELECT id FROM invoices WHERE order_id = ANY($1::uuid[])`, [made.orders])).rows.map((r) => r.id);
    const ents = (await cleanup.query<{ id: string }>(`SELECT id FROM entitlements WHERE user_id = ANY($1::uuid[])`, [made.profiles])).rows.map((r) => r.id);
    await cleanup.query(`DELETE FROM job_outbox WHERE payload ->> 'order_id' = ANY($1::text[]) OR payload ->> 'entity_id' = ANY($1::text[]) OR payload ->> 'invoice_id' = ANY($2::text[])`, [made.orders, invoices]);
    await cleanup.query(`DELETE FROM audit_logs WHERE entity_id = ANY($1::uuid[])`, [[...made.orders, ...invoices, ...ents, ...made.prices, ...made.products, ...made.profiles]]);
    await cleanup.query(`DELETE FROM entitlement_ledger WHERE entitlement_id = ANY($1::uuid[])`, [ents]);
    await cleanup.query(`DELETE FROM entitlements WHERE id = ANY($1::uuid[])`, [ents]);
    await cleanup.query(`DELETE FROM invoices WHERE order_id = ANY($1::uuid[])`, [made.orders]);
    await cleanup.query(`DELETE FROM payments WHERE order_id = ANY($1::uuid[])`, [made.orders]);
    await cleanup.query(`DELETE FROM order_items WHERE order_id = ANY($1::uuid[])`, [made.orders]);
    await cleanup.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [made.orders]);
    await cleanup.query(`DELETE FROM catalog_prices WHERE id = ANY($1::uuid[])`, [made.prices]);
    await cleanup.query(`DELETE FROM profiles WHERE id = ANY($1::uuid[])`, [made.profiles]);
    if (counterBefore === null) await cleanup.query(`DELETE FROM invoice_counters WHERE year = ${YEAR}`);
    else await cleanup.query(`UPDATE invoice_counters SET last_seq = $1 WHERE year = ${YEAR}`, [counterBefore]);
    await cleanup.query('COMMIT');
  } finally {
    await cleanup.end();
    const after = await counts();
    const counterAfter = await counter();
    await admin.end();
    expect(after).toEqual(before);
    expect(counterAfter).toBe(counterBefore);
  }
});

const entitlementsOf = async (buyer: string) =>
  (
    await admin.query<{ kind: string; n: number }>(
      `SELECT kind::text, count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid GROUP BY kind ORDER BY kind::text`,
      [buyer],
    )
  ).rows;

d('Stage 4 gate: two Finance tabs confirm one order with lines', () => {
  it('mints exactly one set of entitlements, one ledger row per unit, one invoice, one render job', async () => {
    const { orderId, buyer } = await submittedOrder();
    const a = await begin(finance);
    const b = await begin(finance);
    try {
      await a.query(confirm, [orderId]);
      const second = start(b, confirm, [orderId]);
      await waitUntilHeld(); // b waits on the order row while a has not committed
      await commit(a);
      const settled = await second;
      expect(settled.ok).toBe(false);
      expect((settled as { message: string }).message).toContain('illegal_transition');
    } finally {
      await rollback(b);
    }

    expect(await entitlementsOf(buyer)).toEqual([
      { kind: 'boost_featured', n: 1 },
      { kind: 'boost_premium', n: 1 },
      { kind: 'listing_slot', n: 2 },
      { kind: 'refresh', n: 5 },
    ]);
    const units = (await admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid`, [buyer])).rows[0]!.n;
    expect(units).toBe(EXPECTED_UNITS);
    const ledger = (
      await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM entitlement_ledger g JOIN entitlements e ON e.id = g.entitlement_id WHERE e.user_id = $1::uuid`,
        [buyer],
      )
    ).rows[0]!.n;
    expect(ledger).toBe(EXPECTED_UNITS);
    expect((await admin.query(`SELECT 1 FROM invoices WHERE order_id = $1::uuid`, [orderId])).rowCount).toBe(1);
    expect((await admin.query(`SELECT 1 FROM job_outbox WHERE kind = 'invoice.render' AND payload ->> 'order_id' = $1`, [orderId])).rowCount).toBe(1);
    expect((await admin.query<{ status: string }>(`SELECT status::text FROM orders WHERE id = $1::uuid`, [orderId])).rows[0]!.status).toBe('confirmed');
  });

  it('a later confirmation (a reload and a second click) is refused and changes nothing', async () => {
    const { orderId, buyer } = await submittedOrder();
    const a = await begin(finance);
    await a.query(confirm, [orderId]);
    await commit(a);
    const snapshot = await entitlementsOf(buyer);
    const invoicesBefore = (await admin.query(`SELECT 1 FROM invoices WHERE order_id = $1::uuid`, [orderId])).rowCount;

    const late = await begin(finance);
    const settled = await start(late, confirm, [orderId]);
    await rollback(late);
    expect(settled.ok).toBe(false);
    expect((settled as { message: string }).message).toContain('illegal_transition');

    expect(await entitlementsOf(buyer)).toEqual(snapshot);
    expect((await admin.query(`SELECT 1 FROM invoices WHERE order_id = $1::uuid`, [orderId])).rowCount).toBe(invoicesBefore);
  });
});
