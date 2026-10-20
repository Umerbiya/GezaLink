/**
 * `_designated_closer` / `_assignment_chain`: the closer cascade (Premium Broker ->
 * SubCity Admin -> City Admin, skipping blocked or revoked) across every outcome.
 *
 * This used to assert parity with a TypeScript copy (`resolveAssignmentChain`).
 * That copy was deleted with the TS deal close (docs/oct_19/implementation_plan.md
 * P1.3); the expectations below are the outcomes both sides agreed on in the last
 * parity run (2026-10-19), now fixed in the test.
 *
 * The fixtures are COMMITTED (a legacy of the parity design) under one run tag and
 * deleted in afterAll, children first.
 *
 * Needs a database (see db-harness.ts).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHASE_1_7, connectServiceRole, hasDatabase, type Tx } from './db-harness';

const describeDb = hasDatabase ? describe : describe.skip;

type Scenario = {
  name: string;
  /** null = no broker on the listing */
  broker: null | { tier: 'premium' | 'standard' | 'verified'; status: 'active' | 'blocked' | 'revoked' };
  /** in created_at order */
  subcityAdmins: Array<'active' | 'blocked' | 'revoked'>;
  cityAdmins: Array<'active' | 'blocked' | 'revoked'>;
};

type Outcome = { kind: 'premium_broker' | 'subcity_admin' | 'city_admin'; fallback_reason: string | null } | null;

const BROKER_BLOCKED = 'Premium Broker blocked by City Admin';
const SUBCITY_BLOCKED = 'SubCity Admin blocked by City Admin';

/** The chain's head for each scenario; null = escalate (no closer). */
const EXPECTED: Record<string, Outcome> = {
  'active premium broker': { kind: 'premium_broker', fallback_reason: null },
  'blocked premium broker': { kind: 'subcity_admin', fallback_reason: BROKER_BLOCKED },
  'revoked premium broker': { kind: 'subcity_admin', fallback_reason: BROKER_BLOCKED },
  'missing broker': { kind: 'subcity_admin', fallback_reason: null },
  'standard broker is not in the chain': { kind: 'subcity_admin', fallback_reason: null },
  'verified broker is not in the chain': { kind: 'subcity_admin', fallback_reason: null },
  'blocked broker + blocked subcity admin': { kind: 'city_admin', fallback_reason: SUBCITY_BLOCKED },
  'revoked broker + revoked subcity admin': { kind: 'city_admin', fallback_reason: SUBCITY_BLOCKED },
  'missing broker + blocked subcity admin': { kind: 'city_admin', fallback_reason: SUBCITY_BLOCKED },
  'missing broker + no subcity admin': { kind: 'city_admin', fallback_reason: null },
  'blocked broker + no subcity admin': { kind: 'city_admin', fallback_reason: BROKER_BLOCKED },
  'earliest subcity admin blocked, later active': { kind: 'subcity_admin', fallback_reason: null },
  'two active subcity admins: earliest wins': { kind: 'subcity_admin', fallback_reason: null },
  'city admins: earliest active wins': { kind: 'city_admin', fallback_reason: SUBCITY_BLOCKED },
  'nobody active: escalate': null,
  'nobody at all: escalate': null,
};

const SCENARIOS: Scenario[] = [
  { name: 'active premium broker', broker: { tier: 'premium', status: 'active' }, subcityAdmins: ['active'], cityAdmins: ['active'] },
  { name: 'blocked premium broker', broker: { tier: 'premium', status: 'blocked' }, subcityAdmins: ['active'], cityAdmins: ['active'] },
  { name: 'revoked premium broker', broker: { tier: 'premium', status: 'revoked' }, subcityAdmins: ['active'], cityAdmins: ['active'] },
  { name: 'missing broker', broker: null, subcityAdmins: ['active'], cityAdmins: ['active'] },
  { name: 'standard broker is not in the chain', broker: { tier: 'standard', status: 'active' }, subcityAdmins: ['active'], cityAdmins: ['active'] },
  { name: 'verified broker is not in the chain', broker: { tier: 'verified', status: 'active' }, subcityAdmins: ['active'], cityAdmins: ['active'] },
  { name: 'blocked broker + blocked subcity admin', broker: { tier: 'premium', status: 'blocked' }, subcityAdmins: ['blocked'], cityAdmins: ['active'] },
  { name: 'revoked broker + revoked subcity admin', broker: { tier: 'premium', status: 'revoked' }, subcityAdmins: ['revoked'], cityAdmins: ['active'] },
  { name: 'missing broker + blocked subcity admin', broker: null, subcityAdmins: ['blocked'], cityAdmins: ['active'] },
  { name: 'missing broker + no subcity admin', broker: null, subcityAdmins: [], cityAdmins: ['active'] },
  { name: 'blocked broker + no subcity admin', broker: { tier: 'premium', status: 'blocked' }, subcityAdmins: [], cityAdmins: ['active'] },
  { name: 'earliest subcity admin blocked, later active', broker: null, subcityAdmins: ['blocked', 'active'], cityAdmins: ['active'] },
  { name: 'two active subcity admins: earliest wins', broker: null, subcityAdmins: ['active', 'active'], cityAdmins: ['active'] },
  { name: 'city admins: earliest active wins', broker: null, subcityAdmins: ['revoked'], cityAdmins: ['blocked', 'active', 'active'] },
  { name: 'nobody active: escalate', broker: { tier: 'premium', status: 'blocked' }, subcityAdmins: ['blocked'], cityAdmins: ['revoked'] },
  { name: 'nobody at all: escalate', broker: null, subcityAdmins: [], cityAdmins: [] },
];

describeDb('_designated_closer cascade (needs DATABASE_URL)', () => {
  let db: Tx;
  const tag = `T closer ${Date.now()} ${Math.random().toString(36).slice(2)}`;
  const created = { listings: [] as string[], brokers: [] as string[], profiles: [] as string[], subCities: [] as string[], cities: [] as string[] };
  const listingOf = new Map<string, string>();
  // The chain needs a SubCity Admin for every broker's managed_by FK, even when the
  // scenario has none in the listing's sub-city: they live in a separate sub-city.
  let managerSubCity = '';
  let manager = '';

  const insertId = async (sql: string, params: unknown[]) => (await db.query<{ id: string }>(sql, params)).rows[0].id;
  const newProfile = async (role: string, status: string) => {
    const p = await insertId(
      `INSERT INTO profiles (id, full_name, role, assignment_status)
       VALUES (gen_random_uuid(), $1, $2::"UserRole", $3::"AssignmentStatus") RETURNING id`,
      [tag, role, status],
    );
    created.profiles.push(p);
    return p;
  };

  beforeAll(async () => {
    db = await connectServiceRole();
    const { rows } = await db.query<{ ok: boolean }>(`SELECT to_regproc($1) IS NOT NULL AS ok`, [PHASE_1_7.fn]);
    if (!rows[0].ok) throw new Error(`apply ${PHASE_1_7.migration} first`);

    const managerCity = await insertId(`INSERT INTO cities (name) VALUES ($1 || ' manager') RETURNING id`, [tag]);
    created.cities.push(managerCity);
    managerSubCity = await insertId(`INSERT INTO sub_cities (city_id, name) VALUES ($1, $2) RETURNING id`, [managerCity, tag]);
    created.subCities.push(managerSubCity);
    manager = await newProfile('subcity_admin', 'active');
    await db.query(`INSERT INTO subcity_admin_profiles (id, assigned_sub_city_id) VALUES ($1, $2)`, [manager, managerSubCity]);
    const owner = await newProfile('tenant', 'active');

    for (const [i, s] of SCENARIOS.entries()) {
      const city = await insertId(`INSERT INTO cities (name) VALUES ($1 || ' ' || $2) RETURNING id`, [tag, i]);
      created.cities.push(city);
      const sub = await insertId(`INSERT INTO sub_cities (city_id, name) VALUES ($1, $2) RETURNING id`, [city, tag]);
      created.subCities.push(sub);

      let broker: string | null = null;
      if (s.broker) {
        broker = await newProfile('local_broker', s.broker.status);
        await db.query(
          `INSERT INTO local_broker_profiles (id, primary_sub_city_id, managed_by_subcity_admin_id, tier, assignment_status)
           VALUES ($1, $2, $3, $4::"BrokerTier", $5::"AssignmentStatus")`,
          [broker, sub, manager, s.broker.tier, s.broker.status],
        );
        created.brokers.push(broker);
      }
      for (const [k, status] of s.subcityAdmins.entries()) {
        const p = await newProfile('subcity_admin', status);
        await db.query(
          `INSERT INTO subcity_admin_profiles (id, assigned_sub_city_id, assignment_status, created_at)
           VALUES ($1, $2, $3::"AssignmentStatus", now() - make_interval(days => 100 - $4::int))`,
          [p, sub, status, k],
        );
      }
      for (const [k, status] of s.cityAdmins.entries()) {
        const p = await newProfile('city_admin', status);
        await db.query(
          `INSERT INTO city_admin_profiles (id, assigned_city_id, assignment_status, created_at)
           VALUES ($1, $2, $3::"AssignmentStatus", now() - make_interval(days => 100 - $4::int))`,
          [p, city, status, k],
        );
      }
      const l = await insertId(
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id,
                               local_broker_id, updated_at)
         VALUES ($1, 10000, 'apartment', 'rent', $2, 'owner_self_listed', $3, $4, now()) RETURNING id`,
        [tag, sub, owner, broker],
      );
      created.listings.push(l);
      listingOf.set(s.name, l);
    }
  });

  afterAll(async () => {
    if (!db) return;
    try {
      if (created.listings.length) await db.query(`DELETE FROM listings WHERE id = ANY($1)`, [created.listings]);
      if (created.brokers.length) await db.query(`DELETE FROM local_broker_profiles WHERE id = ANY($1)`, [created.brokers]);
      // Per-role rows cascade with their profile.
      if (created.profiles.length) await db.query(`DELETE FROM profiles WHERE id = ANY($1)`, [created.profiles]);
      if (created.subCities.length) await db.query(`DELETE FROM sub_cities WHERE id = ANY($1)`, [created.subCities]);
      if (created.cities.length) await db.query(`DELETE FROM cities WHERE id = ANY($1)`, [created.cities]);
    } finally {
      await db.end();
    }
  });

  for (const s of SCENARIOS) {
    it(`${s.name}: the chain head and the designated closer`, async () => {
      const l = listingOf.get(s.name)!;
      const { rows } = await db.query<{ profile_id: string; kind: string; fallback_reason: string | null }>(
        `SELECT * FROM _assignment_chain($1)`,
        [l],
      );
      const { rows: closer } = await db.query<{ id: string | null }>(`SELECT _designated_closer($1) AS id`, [l]);
      const head = rows[0] ?? null;
      expect(head ? { kind: head.kind, fallback_reason: head.fallback_reason } : null).toEqual(EXPECTED[s.name]);
      expect(closer[0].id).toBe(head?.profile_id ?? null);
    });
  }

  it('every scenario has an expectation', () => {
    expect(SCENARIOS.map((s) => s.name).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it('an unknown listing has no closer', async () => {
    const { rows } = await db.query(`SELECT _designated_closer($1) AS id`, ['00000000-0000-0000-0000-000000000001']);
    expect(rows[0].id).toBeNull();
  });
});
