/**
 * Shared harness for the `*.db.test.ts` suites (workflow rewrite, Stage 1).
 *
 * Every suite runs inside ONE transaction that is always rolled back, with a
 * SAVEPOINT around each expectation, so a run leaves no row behind — not even when
 * an assertion fails half-way. Fixtures are built inside that transaction.
 *
 * Needs a database: the suites skip themselves without `DATABASE_URL`, exactly
 * like apps/api's integration suites, and `infra/scripts/verify-phase3.sh` runs
 * them with the self-hosted replica attached. The session starts as
 * `service_role` (startup parameter, the same posture as `@Gezalink/database`'s
 * client), because that is the role every Prisma writer runs as.
 *
 * `openRolledBackTx()` refuses a database that lacks the Phase 1.6 objects rather
 * than running fixtures against one: pointed at a database without the guards, a
 * suite would otherwise "fail" by succeeding at writes it expects to be refused.
 */

import { Client } from 'pg';

export const hasDatabase = Boolean(process.env.DATABASE_URL);

export type Tx = Client;

/** Opens a `service_role` session WITHOUT a transaction (for suites that must commit). */
export async function connectServiceRole(): Promise<Tx> {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    options: '-c role=service_role',
  });
  await client.connect();
  return client;
}

/** The Phase 1.7 suites refuse a database without the SQL core, for the same reason. */
export const PHASE_1_7 = { fn: 'public._transition_requirement', migration: '20261002190000_workflow_sql_core' };

export async function openRolledBackTx(opts: { requires?: typeof PHASE_1_7 } = {}): Promise<Tx> {
  const client = await connectServiceRole();
  const { rows } = await client.query<{ ok: boolean; fn: boolean }>(
    `SELECT to_regclass('public.workflow_transitions') IS NOT NULL AS ok,
            $1::text IS NULL OR to_regproc($1::text) IS NOT NULL AS fn`,
    [opts.requires?.fn ?? null],
  );
  if (!rows[0]?.ok) {
    await client.end();
    throw new Error(
      'DATABASE_URL has no public.workflow_transitions: apply migration ' +
        '20261002180000_workflow_transition_guards to the replica first.',
    );
  }
  if (!rows[0]?.fn) {
    await client.end();
    throw new Error(`DATABASE_URL has no ${opts.requires?.fn}: apply migration ${opts.requires?.migration} first.`);
  }
  await client.query('BEGIN');
  return client;
}

/**
 * Makes `auth.uid()` return `profileId` for the rest of the transaction (what
 * apps/api's `withUser()` does with `request.jwt.claims`); `null` clears it.
 */
export async function actAs(tx: Tx, profileId: string | null): Promise<void> {
  await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
    profileId ? JSON.stringify({ sub: profileId, role: 'authenticated' }) : '',
  ]);
}

export async function closeRolledBackTx(tx: Tx | undefined): Promise<void> {
  if (!tx) return;
  try {
    await tx.query('ROLLBACK');
  } finally {
    await tx.end();
  }
}

let savepointSeq = 0;

/** Runs `fn` inside a savepoint that is ALWAYS rolled back; returns its result or its error message. */
export async function attempt(
  tx: Tx,
  fn: () => Promise<unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sp = `sp_${++savepointSeq}`;
  await tx.query(`SAVEPOINT ${sp}`);
  try {
    await fn();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    await tx.query(`ROLLBACK TO SAVEPOINT ${sp}`);
  }
}

/** Like `attempt`, but keeps the work when it succeeds (RELEASE), and rethrows on failure. */
export async function keep(tx: Tx, fn: () => Promise<unknown>): Promise<void> {
  const sp = `sp_${++savepointSeq}`;
  await tx.query(`SAVEPOINT ${sp}`);
  try {
    await fn();
    await tx.query(`RELEASE SAVEPOINT ${sp}`);
  } catch (e) {
    await tx.query(`ROLLBACK TO SAVEPOINT ${sp}`);
    throw e;
  }
}

/**
 * What a sanctioned `_transition_*` function (Phase 1.7) does around its UPDATE.
 * No `finally`: if the UPDATE raises, the transaction is aborted and the reset could
 * not run anyway — the enclosing savepoint's rollback reverts the variable.
 */
export async function sanctioned(tx: Tx, entity: string, fn: () => Promise<unknown>): Promise<void> {
  await tx.query(`SELECT set_config('gezalink.transition', $1, true)`, [entity]);
  await fn();
  await tx.query(`SELECT set_config('gezalink.transition', '', true)`);
}

export async function one<T extends Record<string, unknown>>(tx: Tx, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await tx.query<T>(sql, params);
  if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${sql}`);
  return rows[0];
}

export async function id(tx: Tx, sql: string, params: unknown[] = []): Promise<string> {
  return (await one<{ id: string }>(tx, sql, params)).id;
}

/**
 * The minimum world every suite needs: two profiles, a city/sub-city, two listings
 * (each deal gets its own listing here for simplicity; listing_id stopped being unique in 2.8), one deal
 * per listing, and an active customer.
 */
export async function baseFixture(tx: Tx) {
  const advisor = await id(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Advisor', 'advisor') RETURNING id`);
  const other = await id(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T Other', 'tenant') RETURNING id`);
  const city = await id(tx, `INSERT INTO cities (name) VALUES ('T City ' || gen_random_uuid()) RETURNING id`);
  const subCity = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T Sub') RETURNING id`, [city]);
  const listing = async (title: string) =>
    id(
      tx,
      `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id, updated_at)
       VALUES ($1, 10000, 'apartment', 'rent', $2, 'owner_self_listed', $3, now()) RETURNING id`,
      [title, subCity, other],
    );
  const listingA = await listing('T Listing A');
  const listingB = await listing('T Listing B');
  // A legacy-dated deal: ck_deal_offer_required lets a deal with no offer exist only
  // if it closed before the deploy timestamp, and `now()` outgrows that literal.
  const deal = async (l: string) =>
    id(
      tx,
      `INSERT INTO listing_transactions (listing_id, closing_price, closed_at, executed_by_id, listing_source)
       VALUES ($1, 10000, '2026-09-01T00:00:00Z', $2, 'owner_self_listed') RETURNING id`,
      [l, advisor],
    );
  const dealA = await deal(listingA);
  const dealB = await deal(listingB);
  const customer = await id(tx, `INSERT INTO customers (full_name) VALUES ('T Customer') RETURNING id`);
  return { advisor, other, city, subCity, listingA, listingB, dealA, dealB, customer };
}

/** A profile with `role`; `status` is the profiles.assignment_status mirror. */
export async function profile(tx: Tx, role: string, name = `T ${role}`, status = 'active'): Promise<string> {
  return id(
    tx,
    `INSERT INTO profiles (id, full_name, role, assignment_status)
     VALUES (gen_random_uuid(), $1, $2::"UserRole", $3::"AssignmentStatus") RETURNING id`,
    [name, role, status],
  );
}

/**
 * Staff with their per-role row. Status lives in staff_assignments (P2.4): the profile is inserted
 * with the wanted status, and the per-role insert creates the staff row at the profile's status.
 * `createdAt` orders the cascade's "earliest active" pick.
 */
export const staff = {
  async advisor(tx: Tx, subCity: string, status = 'active', name = 'T Advisor'): Promise<string> {
    const p = await profile(tx, 'advisor', name, status);
    await tx.query(
      `INSERT INTO advisor_profiles (id, assigned_sub_city_id) VALUES ($1, $2)`,
      [p, subCity],
    );
    return p;
  },
  async subcityAdmin(tx: Tx, subCity: string, status = 'active', createdAt = 'now()'): Promise<string> {
    const p = await profile(tx, 'subcity_admin', 'T SubCity Admin', status);
    await tx.query(
      `INSERT INTO subcity_admin_profiles (id, assigned_sub_city_id, created_at)
       VALUES ($1, $2, ${createdAt})`,
      [p, subCity],
    );
    return p;
  },
  async cityAdmin(tx: Tx, city: string, status = 'active', createdAt = 'now()'): Promise<string> {
    const p = await profile(tx, 'city_admin', 'T City Admin', status);
    await tx.query(
      `INSERT INTO city_admin_profiles (id, assigned_city_id, created_at)
       VALUES ($1, $2, ${createdAt})`,
      [p, city],
    );
    return p;
  },
  async broker(tx: Tx, subCity: string, managedBy: string, tier = 'premium', status = 'active'): Promise<string> {
    const p = await profile(tx, 'local_broker', 'T Broker', status);
    await tx.query(
      `INSERT INTO local_broker_profiles (id, primary_sub_city_id, managed_by_subcity_admin_id, tier)
       VALUES ($1, $2, $3, $4::"BrokerTier")`,
      [p, subCity, managedBy, tier],
    );
    return p;
  },
};

/** A rent listing in `subCity`, optionally brokered. */
export async function listing(
  tx: Tx,
  subCity: string,
  owner: string,
  opts: { broker?: string | null; price?: number; purpose?: string; type?: string; status?: string } = {},
): Promise<string> {
  return id(
    tx,
    `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id,
                           local_broker_id, status, updated_at)
     VALUES ('T Listing', $1, $2::"PropertyType", $3::"ListingPurpose", $4, 'owner_self_listed', $5, $6,
             $7::"ListingStatus", now())
     RETURNING id`,
    [opts.price ?? 10000, opts.type ?? 'apartment', opts.purpose ?? 'rent', subCity, owner, opts.broker ?? null,
     opts.status ?? 'active'],
  );
}

// ---------------------------------------------------------------------------------------------
// v2 S0.4: assertTransitionGuarded
// ---------------------------------------------------------------------------------------------

const IDENT = /^[a-z_][a-z0-9_]*$/;

/**
 * The guard-trigger test every status table needs, in one call.
 *
 * Asserts, for `table` moving from `from` to `to`:
 *   1. the table has an enabled `fn_guard_status_transition` trigger (an unguarded table fails here);
 *   2. a BARE `UPDATE … SET status` is refused with `illegal_transition`, whether or not the edge
 *      exists, because only the sanctioned `_transition_*` writers set `gezalink.transition`;
 *   3. the same UPDATE under the sanctioned flag succeeds exactly when `workflow_transitions` lists
 *      the edge, and is refused with `illegal_transition` when it does not.
 *
 * The guard runs in `enforce` mode for the probe whatever `workflow_guard_mode` says, because a
 * `log`-mode entity would let a bare write through by design and the question here is whether the
 * guard CAN refuse. That needs `SET LOCAL ROLE postgres`, like `listing-transition-guard.db.test.ts`.
 * Everything runs in a savepoint that is rolled back, so the caller's transaction is left as it was.
 *
 * `rowIn(from)` builds ONE row of `table` already in status `from`, satisfying every CHECK, and
 * returns its id. It is the only part the helper cannot know. An INSERT does not fire the guard,
 * so the row may be inserted straight into `from`.
 *
 * Throws on any failure, with the reason; returns nothing. Use `await expect(…).resolves` or just
 * `await` it inside an `it`.
 */
export async function assertTransitionGuarded(
  tx: Tx,
  table: string,
  from: string,
  to: string,
  rowIn: (from: string) => Promise<string>,
  opts: { idColumn?: string } = {},
): Promise<void> {
  const idColumn = opts.idColumn ?? 'id';
  const label = `assertTransitionGuarded(${table}, ${from} -> ${to})`;
  if (![table, idColumn].every((n) => IDENT.test(n))) throw new Error(`${label}: unsafe identifier`);
  if (from === to) throw new Error(`${label}: from and to are the same status (the guard ignores a no-op)`);

  // 1. the guard exists and is on.
  const { rows: guards } = await tx.query<{ def: string; enabled: string }>(
    `SELECT pg_get_triggerdef(t.oid) AS def, t.tgenabled::text AS enabled
       FROM pg_trigger t
      WHERE t.tgrelid = to_regclass($1) AND NOT t.tgisinternal
        AND t.tgfoid = 'public.fn_guard_status_transition'::regproc`,
    [`public.${table}`],
  );
  if (guards.length === 0) throw new Error(`${label}: public.${table} has no fn_guard_status_transition trigger, so any writer can change its status`);
  const parsed = /fn_guard_status_transition\('([^']+)',\s*'([^']+)'\)/.exec(guards[0].def);
  if (!parsed) throw new Error(`${label}: cannot read the guard's entity and column from: ${guards[0].def}`);
  const [, entity, column] = parsed;
  if (!IDENT.test(column)) throw new Error(`${label}: unsafe status column "${column}"`);
  if (guards.every((g) => g.enabled === 'D')) throw new Error(`${label}: the guard trigger on public.${table} is DISABLED`);

  const { rows: colType } = await tx.query<{ t: string }>(
    `SELECT format_type(a.atttypid, a.atttypmod) AS t FROM pg_attribute a
      WHERE a.attrelid = to_regclass($1) AND a.attname = $2 AND NOT a.attisdropped`,
    [`public.${table}`, column],
  );
  if (colType.length === 0) throw new Error(`${label}: public.${table} has no column ${column}`);

  const { rows: edges } = await tx.query(
    `SELECT 1 FROM workflow_transitions WHERE entity = $1 AND from_status = $2 AND to_status = $3`,
    [entity, from, to],
  );
  const isEdge = edges.length > 0;

  const probe = async (viaSanctionedWriter: boolean) => {
    let setupFailure: Error | null = null;
    let rowId = '';
    const result = await attempt(tx, async () => {
      try {
        const role = (await one<{ r: string }>(tx, `SELECT quote_ident(current_user) AS r`)).r;
        await tx.query('SET LOCAL ROLE postgres');
        await tx.query(`UPDATE workflow_guard_mode SET mode = 'enforce' WHERE entity = $1`, [entity]);
        await tx.query(`SET LOCAL ROLE ${role}`);
        rowId = await rowIn(from);
        const { rows } = await tx.query<{ s: string }>(`SELECT ${column}::text AS s FROM public.${table} WHERE ${idColumn} = $1`, [rowId]);
        if (rows[0]?.s !== from) throw new Error(`rowIn('${from}') returned a row in status '${rows[0]?.s ?? '(not found)'}'`);
      } catch (e) {
        setupFailure = e as Error;
        throw e;
      }
      if (viaSanctionedWriter) await tx.query(`SELECT set_config('gezalink.transition', $1, true)`, [entity]);
      await tx.query(`UPDATE public.${table} SET ${column} = $1::${colType[0].t} WHERE ${idColumn} = $2`, [to, rowId]);
    });
    if (setupFailure) throw new Error(`${label}: could not build a row in '${from}': ${(setupFailure as Error).message}`);
    return result;
  };

  // 2. a bare write is refused, edge or not.
  const bare = await probe(false);
  if (bare.ok) throw new Error(`${label}: a bare UPDATE of ${table}.${column} was NOT refused; the ${entity} guard is not enforcing`);
  if (!/illegal_transition/.test(bare.error)) throw new Error(`${label}: the bare UPDATE failed, but not with illegal_transition: ${bare.error}`);

  // 3. the sanctioned writer succeeds on an edge and only on an edge.
  const viaWriter = await probe(true);
  if (isEdge && !viaWriter.ok) throw new Error(`${label}: ${from} -> ${to} is an edge of '${entity}' but the sanctioned write was refused: ${viaWriter.error}`);
  if (!isEdge && viaWriter.ok) throw new Error(`${label}: ${from} -> ${to} is NOT an edge of '${entity}' but the sanctioned write succeeded`);
  if (!isEdge && !/illegal_transition/.test((viaWriter as { error: string }).error)) {
    throw new Error(`${label}: the non-edge was refused, but not with illegal_transition: ${(viaWriter as { error: string }).error}`);
  }
}
