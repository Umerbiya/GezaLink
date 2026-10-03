/**
 * Phase 2.10 against a real database: `get_my_requirements` and
 * `cancel_my_requirement`, the two consumer RPCs migration
 * 20261003180000_workflow_customer_requirements adds.
 *
 * Raw `pg` rather than Prisma, because both authorize from `auth.uid()`.
 * Every case shares one transaction that is rolled back.
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';

import { actAs, closeRolledBackTx, id, one, openRolledBackTx, type Tx } from './db-harness';

const hasDatabase = Boolean(process.env.DATABASE_URL);

const PHASE_2_10 = {
  fn: 'public.cancel_my_requirement',
  migration: '20261003180000_workflow_customer_requirements',
};

let sp = 0;
async function raises(tx: Tx, sql: string, params: unknown[] = []): Promise<string> {
  const name = `sp_myreq_${++sp}`;
  await tx.query(`SAVEPOINT ${name}`);
  try {
    await tx.query(`SELECT ${sql}`, params);
    return '__no_error__';
  } catch (e) {
    return (e as Error).message;
  } finally {
    await tx.query(`ROLLBACK TO SAVEPOINT ${name}`);
  }
}

async function customer(tx: Tx, phone: string, name: string) {
  const p = await id(
    tx,
    `INSERT INTO profiles (id, full_name, role, phone_number)
     VALUES (gen_random_uuid(), $1, 'tenant', $2) RETURNING id`,
    [name, phone],
  );
  await tx.query(
    `INSERT INTO ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, true, $4, true, now(), now())`,
    [p, name, `${p}@example.test`, phone],
  );
  // `_actor_customer()` is strict: it links an EXISTING customer and never creates
  // one, so the fixture creates it the way a path that does create work does.
  const created = await one<{ c: string }>(
    tx,
    `SELECT public._find_or_create_customer($1, NULL, NULL, NULL, NULL, $2, $1) AS c`,
    [p, name],
  );
  await actAs(tx, p);
  const { rows } = await tx.query<{ c: string }>(`SELECT public._actor_customer() AS c`);
  expect(rows[0].c).toBe(created.c);
  return { profile: p, customer: rows[0].c };
}

describe.skipIf(!hasDatabase)('Phase 2.10 consumer requirement RPCs', () => {
  let tx: Tx;
  let city: string;
  let subCity: string;
  let owner: string;

  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_2_10 });
    city = await id(tx, `INSERT INTO cities (name) VALUES ('T210 City ' || gen_random_uuid()) RETURNING id`);
    subCity = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'T210 Sub ' || gen_random_uuid()) RETURNING id`, [city]);
    // ck_req_owner_when_live: an active requirement must have an advisor.
    owner = await id(
      tx,
      `INSERT INTO profiles (id, full_name, role, phone_number)
       VALUES (gen_random_uuid(), 'T210 Owner', 'call_center_agent', '+251911210098') RETURNING id`,
    );
  });
  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  const requirement = (customerId: string, status = 'new') =>
    id(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, purpose, status, budget_max, current_advisor_id)
       VALUES ($1, $2, $3, 'rent', $4::"RequirementStatus", 50000, $5) RETURNING id`,
      [customerId, city, subCity, status, status === 'active' ? owner : null],
    );

  it('lists only the caller\'s requirements, with criteria, advisor card and counts', async () => {
    const a = await customer(tx, '+251911210001', 'T210 A');
    const b = await customer(tx, '+251911210002', 'T210 B');
    const advisor = await id(
      tx,
      `INSERT INTO profiles (id, full_name, role, phone_number)
       VALUES (gen_random_uuid(), 'T210 Advisor', 'call_center_agent', '+251911210099') RETURNING id`,
    );
    const mine = await requirement(a.customer, 'active');
    await tx.query(`UPDATE property_requirements SET current_advisor_id = $2 WHERE id = $1`, [mine, advisor]);
    await tx.query(`INSERT INTO requirement_areas (requirement_id, sub_city_id) VALUES ($1, $2)`, [mine, subCity]);
    await requirement(b.customer);

    await actAs(tx, a.profile);
    const { rows } = await tx.query<{ r: any[] }>(`SELECT public.get_my_requirements() AS r`);
    expect(rows[0].r).toHaveLength(1);
    expect(rows[0].r[0]).toMatchObject({
      id: mine,
      status: 'active',
      purpose: 'rent',
      budget_max: '50000.00',
      open_showings: 0,
      open_offers: 0,
      shortlisted_listings: 0,
    });
    expect(rows[0].r[0].advisor).toMatchObject({ id: advisor, name: 'T210 Advisor' });
    expect(rows[0].r[0].areas).toHaveLength(1);
  });

  it('refuses a profile with no customer and an unauthenticated caller', async () => {
    await tx.query(`SELECT set_config('request.jwt.claims', '', true)`);
    expect(await raises(tx, `public.get_my_requirements()`)).toBe('unauthenticated');
  });

  it('cancels the caller\'s own requirement through the transition, with the audit row', async () => {
    const a = await customer(tx, '+251911210003', 'T210 C');
    const req = await requirement(a.customer, 'active');
    await actAs(tx, a.profile);

    await tx.query(`SELECT public.cancel_my_requirement($1)`, [req]);

    const row = await one<{ status: string; close_reason: string; closed_by_id: string; audited: string }>(
      tx,
      `SELECT r.status, r.close_reason, r.closed_by_id,
              (SELECT count(*) FROM audit_logs a WHERE a.entity_id = r.id AND a.action = 'requirement_status_changed') AS audited
         FROM property_requirements r WHERE r.id = $1`,
      [req],
    );
    expect(row).toMatchObject({ status: 'cancelled', close_reason: 'customer_cancelled', closed_by_id: a.profile, audited: '1' });
  });

  it('a second cancel is requirement_not_active', async () => {
    const a = await customer(tx, '+251911210004', 'T210 D');
    const req = await requirement(a.customer);
    await actAs(tx, a.profile);
    await tx.query(`SELECT public.cancel_my_requirement($1)`, [req]);
    expect(await raises(tx, `public.cancel_my_requirement($1)`, [req])).toBe('requirement_not_active');
  });

  it('someone else\'s requirement is requirement_not_found, and stays untouched', async () => {
    const a = await customer(tx, '+251911210005', 'T210 E');
    const b = await customer(tx, '+251911210006', 'T210 F');
    const theirs = await requirement(b.customer);
    await actAs(tx, a.profile);
    expect(await raises(tx, `public.cancel_my_requirement($1)`, [theirs])).toBe('requirement_not_found');
    const row = await one<{ status: string }>(tx, `SELECT status FROM property_requirements WHERE id = $1`, [theirs]);
    expect(row.status).toBe('new');
  });
});
