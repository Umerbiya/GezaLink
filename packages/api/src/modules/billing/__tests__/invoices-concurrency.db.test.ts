/**
 * S4.7: the invoice counter under real concurrency: two connections confirming orders at the same moment. The rolled-back suites
 * cannot show a lock, so this one commits its fixtures and removes exactly what it made in `afterAll` (as the connecting
 * superuser with triggers off, because an invoice refuses a DELETE), then checks the table counts and the year's counter are back
 * where they were.
 *
 * The orders have no lines: `_issue_invoice` copes with none, and a committed price would stay visible to every other suite.
 *
 *   1. A holds the counter row inside an open confirmation; B asks for the next number and is held on that lock; A rolls back;
 *      B takes the very number A gave back, so nothing is skipped.
 *   2. The same, but A commits: B gets the number after it, and neither is repeated.
 *   3. Two Finance tabs confirm the same order: the second waits on the order row, finds it confirmed and is refused, and there
 *      is one invoice and one render job.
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

const made = { profiles: [] as string[], orders: [] as string[] };
let finance: string;
let counterBefore: number | null;
let before: Record<string, number>;
const COUNTED = ['profiles', 'orders', 'invoices', 'invoice_counters', 'audit_logs', 'job_outbox', 'payments', 'entitlements'];

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of COUNTED) out[t] = (await admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0]!.n;
  return out;
}
const counter = async (): Promise<number | null> =>
  (await admin.query<{ last_seq: number }>(`SELECT last_seq FROM public.invoice_counters WHERE year = ${YEAR}`)).rows[0]?.last_seq ?? null;

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const reference = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

async function submittedOrder(): Promise<string> {
  const buyer = (await admin.query<{ id: string }>(`INSERT INTO profiles (id, full_name, role, status) VALUES (gen_random_uuid(), 'T race buyer', 'user', 'active') RETURNING id`)).rows[0]!.id;
  made.profiles.push(buyer);
  const id = (
    await admin.query<{ id: string }>(
      `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at)
       VALUES ($1::uuid, $2, 'payment_submitted', 100, 15, 115, now() + interval '1 day') RETURNING id`,
      [buyer, reference()],
    )
  ).rows[0]!.id;
  made.orders.push(id);
  return id;
}

const confirm = `SELECT public._move_order($1::uuid, 'confirmed'::"OrderStatus") AS moved`;

beforeAll(async () => {
  if (!hasDatabase) return;
  admin = await connect(true);
  cleanup = await connect(false);
  before = await counts();
  counterBefore = await counter();
  finance = (await admin.query<{ id: string }>(`INSERT INTO profiles (id, full_name, role, status) VALUES (gen_random_uuid(), 'T race finance', 'finance', 'active') RETURNING id`)).rows[0]!.id;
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
    await cleanup.query(`DELETE FROM job_outbox WHERE payload ->> 'order_id' = ANY($1::text[]) OR payload ->> 'entity_id' = ANY($1::text[]) OR payload ->> 'invoice_id' = ANY($2::text[])`, [made.orders, invoices]);
    await cleanup.query(`DELETE FROM audit_logs WHERE entity_id = ANY($1::uuid[])`, [[...made.orders, ...invoices]]);
    await cleanup.query(`DELETE FROM invoices WHERE order_id = ANY($1::uuid[])`, [made.orders]);
    await cleanup.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [made.orders]);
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

const seqOf = async (orderId: string): Promise<number | null> =>
  (await admin.query<{ seq: number }>(`SELECT seq FROM invoices WHERE order_id = $1::uuid`, [orderId])).rows[0]?.seq ?? null;

d('two connections confirm at the same moment', () => {
  it('a confirmation that rolls back gives its number to the one waiting behind it', async () => {
    const [o1, o2] = [await submittedOrder(), await submittedOrder()];
    const a = await begin(finance);
    const b = await begin(finance);
    const base = (await counter()) ?? 0;
    try {
      expect((await a.query(confirm, [o1])).rows[0].moved).toBe(true);
      const second = start(b, confirm, [o2]);
      await waitUntilHeld(); // b is waiting for the counter row a holds
      await rollback(a);
      expect(await second).toMatchObject({ ok: true });
      await commit(b);
    } finally {
      await rollback(b);
    }
    expect(await seqOf(o1)).toBeNull();
    expect(await seqOf(o2)).toBe(base + 1);
    expect(await counter()).toBe(base + 1);
  });

  it('two that both commit take consecutive numbers, never the same one', async () => {
    const [o1, o2] = [await submittedOrder(), await submittedOrder()];
    const a = await begin(finance);
    const b = await begin(finance);
    const base = (await counter()) ?? 0;
    try {
      await a.query(confirm, [o1]);
      const second = start(b, confirm, [o2]);
      await waitUntilHeld();
      await commit(a);
      expect(await second).toMatchObject({ ok: true });
      await commit(b);
    } finally {
      await rollback(b);
    }
    expect([await seqOf(o1), await seqOf(o2)]).toEqual([base + 1, base + 2]);
    expect(await counter()).toBe(base + 2);
  });

  it('two Finance tabs on one order: one invoice, one render job, the second refused', async () => {
    const o = await submittedOrder();
    const a = await begin(finance);
    const b = await begin(finance);
    const base = (await counter()) ?? 0;
    try {
      await a.query(confirm, [o]);
      const second = start(b, confirm, [o]);
      await waitUntilHeld(); // b waits on the order row
      await commit(a);
      const settled = await second;
      expect(settled.ok).toBe(false);
      expect((settled as { message: string }).message).toContain('illegal_transition');
    } finally {
      await rollback(b);
    }
    expect(await seqOf(o)).toBe(base + 1);
    expect((await admin.query(`SELECT 1 FROM invoices WHERE order_id = $1::uuid`, [o])).rowCount).toBe(1);
    expect((await admin.query(`SELECT 1 FROM job_outbox WHERE kind = 'invoice.render' AND payload ->> 'order_id' = $1`, [o])).rowCount).toBe(1);
    expect(await counter()).toBe(base + 1);
  });
});
