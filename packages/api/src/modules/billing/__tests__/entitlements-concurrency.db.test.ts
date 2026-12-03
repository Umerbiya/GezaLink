/**
 * S4.3: "no double consumption", proved with two real connections racing for the same rows. The other suites run inside one
 * rolled-back transaction, which cannot show a lock: a second session has to be waiting on the first one's row.
 *
 * The fixtures here are COMMITTED (a second connection cannot see an uncommitted row), so the suite deletes exactly what it made
 * in `afterAll`, as the connecting superuser with triggers off (`session_replication_role = replica`, because the ledger refuses a
 * DELETE otherwise), then checks the table counts are back to what they were. `billing_enforce` is switched on by a row that only
 * the racing transaction can see and is deleted before it commits, so no other suite running beside this one ever sees it.
 *
 * Each race: connection 1 takes a row inside an open transaction; connection 2 asks for the same row and is held on its lock
 * (the test waits until Postgres says so); connection 1 commits; connection 2 wakes, re-reads the row, finds it gone and either
 * takes the next one or is refused. Nothing is ever handed out twice.
 */
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const d = describe.skipIf(!hasDatabase);

const connect = async (asServiceRole: boolean): Promise<Client> => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ...(asServiceRole ? { options: '-c role=service_role' } : {}) });
  await c.connect();
  return c;
};

interface Racer {
  c: Client;
  configId: string | null;
}

/** An open transaction as `userId` in the `authenticated` role; with `enforce` it also carries its own private billing-on config row. */
const open = new Set<Racer>();

async function begin(userId: string, enforce: boolean): Promise<Racer> {
  const c = await connect(true);
  await c.query('BEGIN');
  let configId: string | null = null;
  if (enforce) {
    configId = crypto.randomUUID();
    await c.query(`INSERT INTO system_configuration (id, billing_enforce, created_at) VALUES ($1, true, clock_timestamp())`, [configId]);
  }
  await c.query('SET LOCAL ROLE authenticated');
  await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
  const racer = { c, configId };
  open.add(racer);
  return racer;
}

async function commit(r: Racer): Promise<void> {
  if (r.configId) {
    await r.c.query('SET LOCAL ROLE service_role');
    await r.c.query(`DELETE FROM system_configuration WHERE id = $1`, [r.configId]);
  }
  await r.c.query('COMMIT');
  open.delete(r);
  await r.c.end();
}

async function rollback(r: Racer): Promise<void> {
  open.delete(r);
  await r.c.query('ROLLBACK').catch(() => undefined);
  await r.c.end().catch(() => undefined);
}

type Settled<T> = { ok: true; rows: T[] } | { ok: false; message: string };

/** Starts a query without waiting for it, so the test can look at the database while it is held. */
function start<T = Record<string, unknown>>(c: Client, sql: string, params: unknown[]): Promise<Settled<T>> {
  return c.query(sql, params).then(
    (res) => ({ ok: true as const, rows: res.rows as T[] }),
    (e: Error) => ({ ok: false as const, message: e.message }),
  );
}

let admin: Client;
let cleanup: Client;

/** Waits until some other backend is waiting on a lock (that is the second racer, held by the first). */
async function waitUntilHeld(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    // as the connecting superuser: a role without pg_read_all_stats sees wait_event as NULL for other sessions
    const { rows } = await cleanup.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
    );
    if (rows[0]!.n > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the second connection was never held on a lock: the race did not happen');
}

const made = { profiles: [] as string[], listings: [] as string[], cities: [] as string[] };
let subCityId: string;
let before: Record<string, number>;
const COUNTED = ['profiles', 'listings', 'entitlements', 'entitlement_ledger', 'audit_logs', 'system_configuration', 'sub_cities', 'cities', 'job_outbox'];

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of COUNTED) out[t] = (await admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0]!.n;
  return out;
}

async function lister(): Promise<string> {
  const id = (await admin.query<{ id: string }>(`INSERT INTO profiles (id, full_name, role, status) VALUES (gen_random_uuid(), 'T race', 'user', 'active') RETURNING id`)).rows[0]!.id;
  made.profiles.push(id);
  return id;
}

async function draft(owner: string): Promise<string> {
  const id = (
    await admin.query<{ id: string }>(
      `INSERT INTO listings (title, description, price, property_type, purpose, sub_city_id, owner_id, status, updated_at)
       VALUES ('A race for a slot in Bole', $1, 1000, 'apartment', 'rent', $2::uuid, $3::uuid, 'draft', now()) RETURNING id`,
      ['d'.repeat(100), subCityId, owner],
    )
  ).rows[0]!.id;
  made.listings.push(id);
  return id;
}

async function slot(owner: string, createdAt: string): Promise<string> {
  return (
    await admin.query<{ id: string }>(
      `INSERT INTO entitlements (user_id, kind, duration_days, source, created_at) VALUES ($1::uuid, 'listing_slot', 30, 'order', $2::timestamptz) RETURNING id`,
      [owner, createdAt],
    )
  ).rows[0]!.id;
}

const consumeSql = `SELECT entitlement_id, source, duration_days FROM public._consume_listing_slot($1::uuid)`;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

beforeAll(async () => {
  if (!hasDatabase) return;
  admin = await connect(true);
  cleanup = await connect(false); // the connecting superuser
  before = await counts();
  const city = (await admin.query<{ id: string }>(`INSERT INTO cities (name) VALUES ('T race city ' || gen_random_uuid()) RETURNING id`)).rows[0]!.id;
  made.cities.push(city);
  subCityId = (await admin.query<{ id: string }>(`INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'T race sub') RETURNING id`, [city])).rows[0]!.id;
});

afterEach(async () => {
  for (const r of [...open]) await rollback(r);
});

afterAll(async () => {
  if (!hasDatabase) return;
  try {
    await cleanup.query('BEGIN');
    await cleanup.query(`SET LOCAL session_replication_role = replica`);
    const owners = made.profiles;
    await cleanup.query(`DELETE FROM entitlement_ledger WHERE entitlement_id IN (SELECT id FROM entitlements WHERE user_id = ANY($1::uuid[]))`, [owners]);
    await cleanup.query(`DELETE FROM entitlements WHERE user_id = ANY($1::uuid[])`, [owners]);
    await cleanup.query(`DELETE FROM audit_logs WHERE entity_id = ANY($1::uuid[])`, [made.listings]);
    await cleanup.query(`DELETE FROM job_outbox WHERE payload::text ~ ANY($1::text[])`, [made.listings.length ? made.listings : ['^$']]);
    await cleanup.query(`DELETE FROM property_metadata WHERE id = ANY($1::uuid[])`, [made.listings]);
    await cleanup.query(`DELETE FROM listings WHERE id = ANY($1::uuid[])`, [made.listings]);
    await cleanup.query(`DELETE FROM profiles WHERE id = ANY($1::uuid[])`, [owners]);
    await cleanup.query(`DELETE FROM sub_cities WHERE id = $1::uuid`, [subCityId]);
    await cleanup.query(`DELETE FROM cities WHERE id = ANY($1::uuid[])`, [made.cities]);
    await cleanup.query('COMMIT');
  } finally {
    await cleanup.end();
    // what this suite left, if anything, is named here instead of lingering in the shared database
    const after = await counts();
    await admin.end();
    expect(after).toEqual(before);
  }
});

d('two connections race for the same stock', () => {
  it('one slot, two listings: the first connection gets it, the second is held on its lock and then refused (billing on)', async () => {
    const u = await lister();
    const [l1, l2] = [await draft(u), await draft(u)];
    const x = await slot(u, hoursAgo(5));

    const r1 = await begin(u, true);
    const r2 = await begin(u, true);
    try {
      const first = await r1.c.query(consumeSql, [l1]);
      expect(first.rows[0].entitlement_id).toBe(x);

      const second = start(r2.c, consumeSql, [l2]);
      await waitUntilHeld(); // r2 picked x too, and is waiting for r1's row lock
      await commit(r1);

      const settled = await second;
      expect(settled).toEqual({ ok: false, message: 'listing_slot_unavailable' });
    } finally {
      await rollback(r2);
    }

    const rows = (await admin.query(`SELECT id, status::text, consumed_by_listing_id FROM entitlements WHERE user_id = $1::uuid`, [u])).rows;
    expect(rows).toEqual([{ id: x, status: 'consumed', consumed_by_listing_id: l1 }]);
  });

  it('one slot, two listings, billing off: the slot is spent once and the loser is handed a free-window slot of its own', async () => {
    const u = await lister();
    const [l1, l2] = [await draft(u), await draft(u)];
    const x = await slot(u, hoursAgo(5));

    const r1 = await begin(u, false);
    const r2 = await begin(u, false);
    let winner: { entitlement_id: string; source: string };
    let loser: Settled<{ entitlement_id: string; source: string }>;
    try {
      winner = (await r1.c.query(consumeSql, [l1])).rows[0];
      const second = start<{ entitlement_id: string; source: string }>(r2.c, consumeSql, [l2]);
      await waitUntilHeld();
      await commit(r1);
      loser = await second;
      await commit(r2);
    } finally {
      await rollback(r2);
    }
    expect(winner.entitlement_id).toBe(x);
    expect(loser.ok).toBe(true);
    if (!loser.ok) return;
    expect(loser.rows[0]!.entitlement_id).not.toBe(x);
    expect(loser.rows[0]!.source).toBe('grant');

    const rows = (await admin.query(`SELECT id, source::text, consumed_by_listing_id FROM entitlements WHERE user_id = $1::uuid AND status = 'consumed' ORDER BY created_at`, [u])).rows;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
    expect(rows.find((r) => r.id === x)?.consumed_by_listing_id).toBe(l1);
  });

  it('two slots, two listings: each gets its own, the older one first, and neither is spent twice', async () => {
    const u = await lister();
    const [l1, l2] = [await draft(u), await draft(u)];
    const older = await slot(u, hoursAgo(10));
    const newer = await slot(u, hoursAgo(2));

    const r1 = await begin(u, true);
    const r2 = await begin(u, true);
    const first = (await r1.c.query(consumeSql, [l1])).rows[0];
    const second = start<{ entitlement_id: string }>(r2.c, consumeSql, [l2]);
    await waitUntilHeld();
    await commit(r1);
    const settled = await second;
    await commit(r2);

    expect(first.entitlement_id).toBe(older);
    expect(settled.ok && settled.rows[0]!.entitlement_id).toBe(newer);
    const rows = (await admin.query(`SELECT id, consumed_by_listing_id FROM entitlements WHERE user_id = $1::uuid AND status = 'consumed' ORDER BY created_at`, [u])).rows;
    expect(rows).toEqual([
      { id: older, consumed_by_listing_id: l1 },
      { id: newer, consumed_by_listing_id: l2 },
    ]);
  });

  it('the same listing submitted twice at once: the second waits for the listing, then finds it already submitted and spends nothing', async () => {
    const u = await lister();
    const l = await draft(u);
    const a = await slot(u, hoursAgo(5));
    const b = await slot(u, hoursAgo(4));

    const r1 = await begin(u, true);
    const r2 = await begin(u, true);
    try {
      expect((await r1.c.query(consumeSql, [l])).rows[0].entitlement_id).toBe(a);
      // what `submitListing` does next in the same transaction
      expect((await r1.c.query(`SELECT public._move_listing($1::uuid, 'pending_review'::"ListingStatus", 'draft'::"ListingStatus", NULL, NULL) AS moved`, [l])).rows[0].moved).toBe(true);

      const second = start(r2.c, consumeSql, [l]);
      await waitUntilHeld(); // held on the listing row, which r1 has locked
      await commit(r1);
      expect(await second).toEqual({ ok: false, message: 'invalid_status' });
    } finally {
      await rollback(r2);
    }
    const rows = (await admin.query(`SELECT id, status::text, consumed_by_listing_id FROM entitlements WHERE user_id = $1::uuid ORDER BY created_at`, [u])).rows;
    expect(rows).toEqual([
      { id: a, status: 'consumed', consumed_by_listing_id: l },
      { id: b, status: 'available', consumed_by_listing_id: null },
    ]);
  });

  it('one boost, two racers: it is spent once', async () => {
    const u = await lister();
    const l = await draft(u);
    const boost = (
      await admin.query<{ id: string }>(`INSERT INTO entitlements (user_id, kind, duration_days, source) VALUES ($1::uuid, 'boost_premium', 7, 'order') RETURNING id`, [u])
    ).rows[0]!.id;
    const boostSql = `SELECT entitlement_id FROM public._consume_boost('boost_premium'::"EntitlementKind", $1::uuid)`;

    const r1 = await begin(u, false);
    const r2 = await begin(u, false);
    try {
      expect((await r1.c.query(boostSql, [l])).rows[0].entitlement_id).toBe(boost);
      const second = start(r2.c, boostSql, [l]);
      await waitUntilHeld();
      await commit(r1);
      expect(await second).toEqual({ ok: false, message: 'boost_unavailable' });
    } finally {
      await rollback(r2);
    }
    expect((await admin.query(`SELECT count(*)::int AS n FROM entitlements WHERE user_id = $1::uuid AND status = 'consumed'`, [u])).rows[0].n).toBe(1);
  });

  it('a transaction that takes a slot and then rolls back leaves it for the next', async () => {
    const u = await lister();
    const [l1, l2] = [await draft(u), await draft(u)];
    const x = await slot(u, hoursAgo(5));

    const r1 = await begin(u, true);
    const r2 = await begin(u, true);
    expect((await r1.c.query(consumeSql, [l1])).rows[0].entitlement_id).toBe(x);
    const second = start<{ entitlement_id: string }>(r2.c, consumeSql, [l2]);
    await waitUntilHeld();
    await rollback(r1); // the submit failed after taking the slot
    const settled = await second;
    await commit(r2);

    expect(settled.ok && settled.rows[0]!.entitlement_id).toBe(x);
    const row = (await admin.query(`SELECT status::text, consumed_by_listing_id FROM entitlements WHERE id = $1::uuid`, [x])).rows[0];
    expect(row).toEqual({ status: 'consumed', consumed_by_listing_id: l2 });
  });
});
