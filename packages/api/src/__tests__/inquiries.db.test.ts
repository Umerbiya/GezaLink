/**
 * Phase 2.3 against a real database: the acceptance criteria of stage-2.md §2.3,
 * plus the constraints and the compatibility contract that only Postgres can
 * answer.
 *
 * ---------------------------------------------------------------------------
 * Two harnesses, because there are two kinds of caller
 * ---------------------------------------------------------------------------
 * - The **entry-point RPCs** (`create_inquiry`, `create_find_me_request`, and the
 *   `create_contact_attempt` wrapper) authorize from `auth.uid()`, so they are
 *   driven over a raw `pg` session where `request.jwt.claims` can be set —
 *   `db-harness.ts`'s `actAs`, which is what `withUser()` does in production.
 *   Asserting them through Prisma would run them with no `auth.uid()` at all and
 *   silently exercise only the guest branch.
 * - The **staff functions** in `domain/inquiries.ts` run as `service_role` with
 *   the actor passed explicitly (Stage 2 architecture rule 2), so they are driven
 *   through Prisma, in a transaction that is always rolled back.
 *
 * Both roll back, so a run leaves nothing behind.
 *
 * ---------------------------------------------------------------------------
 * What is worth asserting here and nowhere else
 * ---------------------------------------------------------------------------
 * The five-listings case is the whole point of the rewrite: the same customer
 * contacting five properties used to produce five Leads, five qualifications and
 * five advisor assignments. One requirement with five shortlist rows is the
 * difference, and it is a property of D5's SQL, not of any TypeScript.
 *
 * The compat assertions are load-bearing in the other direction: installed
 * marketplace builds read `contact_attempt_id` and `property_request_id` by
 * name, and cannot be updated at the same moment as the server. A rename that
 * type-checks everywhere would break every phone in the field.
 */

import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';
import { isDomainError } from '../domain/errors';
import { isPermissionDenied } from '../domain/permissions';
import {
  actAs,
  closeRolledBackTx,
  id,
  one,
  openRolledBackTx,
  type Tx,
} from './db-harness';
import {
  expireInquiries,
  linkInquiry,
  logInboundInquiry,
  markInquirySpam,
  markInquiryUnreachable,
} from '../domain/inquiries';
import type { Db } from '../domain/customers';
import type { Actor } from '../domain/permissions';

const hasDatabase = Boolean(process.env.DATABASE_URL);

/** Phase 2.3's own objects; a database without them would "pass" by not refusing. */
const PHASE_2_3 = { fn: 'public.create_inquiry', migration: '20261002230000_workflow_inquiry_ingestion' };

// ---------------------------------------------------------------------------
// RPC half: raw pg, so auth.uid() resolves
// ---------------------------------------------------------------------------

/** The jsonb a `RETURNS jsonb` function gave back. */
async function rpc(tx: Tx, sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  const { rows } = await tx.query<{ result: Record<string, unknown> }>(`SELECT ${sql} AS result`, params);
  return rows[0].result;
}

/** The bare `RAISE EXCEPTION` text, or `__no_error__`. Always rolled back. */
let sp = 0;
async function raises(tx: Tx, sql: string, params: unknown[] = []): Promise<string> {
  const name = `sp_rpc_${++sp}`;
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

async function world(tx: Tx) {
  const city = await id(tx, `INSERT INTO cities (name) VALUES ('T23 City ' || gen_random_uuid()) RETURNING id`);
  // Unique per world: these cases share one transaction, so several worlds
  // coexist, and `create_find_me_request` resolves a sub-city BY NAME — a shared
  // name would silently file this brief in an earlier case's sub-city.
  const subCityName = `T23 Sub ${crypto.randomUUID()}`;
  const subCity = await id(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, $2) RETURNING id`, [city, subCityName]);
  const owner = await id(
    tx,
    `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T23 Owner', 'tenant') RETURNING id`,
  );
  // Only ONE active city, so _create_requirement's single-active-city rule has an
  // answer for a brief that names no sub-city (migration 20261002230000, dev. 5).
  await tx.query(`UPDATE cities SET is_active = false WHERE id <> $1`, [city]);

  /**
   * `managed: false` is expressed as a PRICE below the threshold, not as
   * `is_high_value = false`: the column is stamped by `set_listing_high_value`
   * when the listing first goes active (D1), so a literal false is overwritten.
   * Fixing it in the fixture rather than the assertion is the point — the tier
   * has to come from the same trigger production uses.
   */
  const listing = async (title: string, opts: { managed?: boolean; active?: boolean } = {}) =>
    id(
      tx,
      `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id,
                             status, is_public, updated_at)
       VALUES ($1, $2, 'apartment', 'rent', $3, 'owner_self_listed', $4,
               $5::"ListingStatus", $6, now())
       RETURNING id`,
      [title, opts.managed === false ? 1000 : 90000, subCity, owner,
       opts.active === false ? 'draft' : 'active', opts.active !== false],
    );

  /** A signed-in customer with a VERIFIED phone — the only kind that is an identity (D7). */
  const tenant = async (phone: string, name: string) => {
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
    return p;
  };

  return { city, subCity, subCityName, owner, listing, tenant };
}

describe.skipIf(!hasDatabase)('Phase 2.3 entry-point RPCs', () => {
  let tx: Tx;
  beforeAll(async () => {
    tx = await openRolledBackTx({ requires: PHASE_2_3 });
  });
  afterAll(async () => {
    await closeRolledBackTx(tx);
  });

  it('a signed-in customer contacting five listings: one customer, ONE requirement, five of everything else', async () => {
    const w = await world(tx);
    const listings: string[] = [];
    for (let i = 1; i <= 5; i++) listings.push(await w.listing(`T23 Five ${i}`));
    const me = await w.tenant('+251911000001', 'T23 Five');
    await actAs(tx, me);

    for (const l of listings) {
      const out = await rpc(tx, `public.create_inquiry($1::uuid)`, [l]);
      expect(out.requirement_id).toBeTruthy();
    }

    const counts = await one<{
      customers: string; requirements: string; shortlist: string; inquiries: string; linked: string;
    }>(
      tx,
      `SELECT (SELECT count(*) FROM customers c WHERE c.profile_id = $1)                       AS customers,
              (SELECT count(*) FROM property_requirements r JOIN customers c ON c.id = r.customer_id
                WHERE c.profile_id = $1)                                                       AS requirements,
              (SELECT count(*) FROM requirement_listings rl JOIN property_requirements r ON r.id = rl.requirement_id
                JOIN customers c ON c.id = r.customer_id WHERE c.profile_id = $1)              AS shortlist,
              (SELECT count(*) FROM inquiries i WHERE i.profile_id = $1)                       AS inquiries,
              (SELECT count(*) FROM inquiries i WHERE i.profile_id = $1 AND i.outcome = 'linked') AS linked`,
      [me],
    );
    expect(counts).toEqual({
      customers: '1', requirements: '1', shortlist: '5', inquiries: '5', linked: '5',
    });

    // Seeded from the listing, and owned by nobody: qualification and advisor
    // assignment are Phase 2.4's, and no entry point may shortcut them.
    const req = await one<{
      status: string; purpose: string; types: string[]; right_city: boolean; right_sub: boolean;
      budget_min: string; budget_max: string; advisor: string | null;
    }>(
      tx,
      `SELECT r.status, r.purpose, r.property_types::text[] AS types,
              r.city_id = $2 AS right_city, r.primary_sub_city_id = $3 AS right_sub,
              r.budget_min, r.budget_max, r.current_advisor_id AS advisor
         FROM property_requirements r JOIN customers c ON c.id = r.customer_id
        WHERE c.profile_id = $1`,
      [me, w.city, w.subCity],
    );
    expect(req).toMatchObject({ status: 'new', purpose: 'rent', right_city: true, right_sub: true, advisor: null });
    expect(req.types).toEqual(['apartment']);
    // The listing's price +/- 20%.
    expect(Number(req.budget_min)).toBe(72000);
    expect(Number(req.budget_max)).toBe(108000);

    // The shortlist rows are the customer's interest, sourced from the inquiry.
    const rl = await one<{ all_interested: boolean; all_inquiry: boolean }>(
      tx,
      `SELECT bool_and(rl.status = 'interested') AS all_interested,
              bool_and(rl.source = 'inquiry')   AS all_inquiry
         FROM requirement_listings rl JOIN property_requirements r ON r.id = rl.requirement_id
         JOIN customers c ON c.id = r.customer_id WHERE c.profile_id = $1`,
      [me],
    );
    expect(rl).toEqual({ all_interested: true, all_inquiry: true });
  });

  it('a guest dial tap: an open inquiry with a TTL, and NO customer', async () => {
    const w = await world(tx);
    const listing = await w.listing('T23 Guest');
    await actAs(tx, null);

    const before = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM customers`);
    const out = await rpc(tx, `public.create_inquiry($1::uuid, 'dev-guest')`, [listing]);
    expect(out.inquiry_id).toBeTruthy();
    expect(out.requirement_id).toBeNull();

    const row = await one<{
      channel: string; customer: string | null; requirement: string | null; profile: string | null;
      outcome: string | null; handled: Date | null; has_ttl: boolean; device: string;
    }>(
      tx,
      `SELECT i.channel, i.customer_id AS customer, i.requirement_id AS requirement, i.profile_id AS profile,
              i.outcome, i.handled_at AS handled, i.expires_at > now() AS has_ttl, i.device_id AS device
         FROM inquiries i WHERE i.id = $1`,
      [out.inquiry_id],
    );
    expect(row).toEqual({
      channel: 'contact_property', customer: null, requirement: null, profile: null,
      outcome: null, handled: null, has_ttl: true, device: 'dev-guest',
    });
    // Nothing is typed on a dial tap, so there is no key to dedupe on and
    // inventing one would be the adopt_guest_activity hijack (D7).
    const after = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM customers`);
    expect(after.n).toBe(before.n);
  });

  it('contact then find-me within seconds: one customer, TWO requirements', async () => {
    // A find-me is an explicit new brief, not an attach (D5) — which is exactly
    // what distinguishes it from a second dial tap.
    const w = await world(tx);
    const listing = await w.listing('T23 Both');
    const me = await w.tenant('+251911000002', 'T23 Both');
    await actAs(tx, me);

    await rpc(tx, `public.create_inquiry($1::uuid)`, [listing]);
    await rpc(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'also looking')`, [
      '+251911000002',
    ]);

    const counts = await one<{ customers: string; requirements: string; channels: string }>(
      tx,
      `SELECT (SELECT count(*) FROM customers c WHERE c.profile_id = $1) AS customers,
              (SELECT count(*) FROM property_requirements r JOIN customers c ON c.id = r.customer_id
                WHERE c.profile_id = $1)                                 AS requirements,
              (SELECT count(DISTINCT i.channel) FROM inquiries i WHERE i.profile_id = $1) AS channels`,
      [me],
    );
    expect(counts).toEqual({ customers: '1', requirements: '2', channels: '2' });
  });

  it('a second find-me from the same phone never merges into the first brief', async () => {
    const w = await world(tx);
    await actAs(tx, null);
    const phone = '+251911000003';
    const first = await rpc(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'one')`, [phone]);
    const second = await rpc(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'two')`, [phone]);

    expect(second.request_id).not.toBe(first.request_id);
    // The old create_find_me_request UPDATEd the customer's open property_requests
    // row in place, so a refined brief overwrote the earlier one and its history.
    expect(second.merged).toBe(false);

    const counts = await one<{ customers: string; requirements: string }>(
      tx,
      `SELECT (SELECT count(*) FROM customer_contacts WHERE kind = 'phone' AND value = $1) AS customers,
              (SELECT count(*) FROM property_requirements r
                WHERE r.customer_id = (SELECT customer_id FROM customer_contacts WHERE kind='phone' AND value=$1)) AS requirements`,
      [phone],
    );
    expect(counts).toEqual({ customers: '1', requirements: '2' });
  });

  it('a find-me brief keeps every tolerance the form relies on', async () => {
    const w = await world(tx);
    await actAs(tx, null);
    const out = await rpc(
      tx,
      `public.create_find_me_request(
         p_contact => $1::text, p_name => 'T23 Tolerant', p_purpose => 'rent',
         p_property_types => ARRAY['apartment','spaceship']::text[],
         p_sub_city_name => $2::text,
         p_budget_min => 50000, p_budget_max => 20000,
         p_area_min => 200, p_area_max => 100,
         p_occupant_count => 3, p_notes => 'needs parking')`,
      ['0911000004', w.subCityName],
    );

    const r = await one<{
      purpose: string; types: string[]; bmin: string; bmax: string; amin: number; amax: number;
      occupants: number; notes: string; right_sub: boolean;
    }>(
      tx,
      `SELECT purpose, property_types::text[] AS types, budget_min AS bmin, budget_max AS bmax,
              area_min AS amin, area_max AS amax, occupant_count AS occupants, notes,
              primary_sub_city_id = $2 AS right_sub
         FROM property_requirements WHERE id = $1`,
      [out.requirement_id, w.subCity],
    );
    // An unrecognised property type is DROPPED, not fatal: losing one filter
    // degrades the brief, rejecting it loses the customer.
    expect(r.types).toEqual(['apartment']);
    // Inverted bands are swapped, not stored: ck_req_budget would reject them,
    // and a brief that can never match is worse than a reordered one.
    expect([Number(r.bmin), Number(r.bmax)]).toEqual([20000, 50000]);
    expect([r.amin, r.amax]).toEqual([100, 200]);
    expect(r).toMatchObject({ purpose: 'rent', occupants: 3, notes: 'needs parking', right_sub: true });

    // The phone is stored in the ONE normalized spelling, so the same person
    // typing it either way is one customer (D7).
    const contact = await one<{ value: string }>(
      tx,
      `SELECT cc.value FROM customer_contacts cc
         JOIN property_requirements r ON r.customer_id = cc.customer_id WHERE r.id = $1`,
      [out.requirement_id],
    );
    expect(contact.value).toBe('+251911000004');
  });

  it('the find-me inquiry is linked to its requirement and auto-handled', async () => {
    const w = await world(tx);
    await actAs(tx, null);
    const out = await rpc(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'brief')`, [
      '+251911000005',
    ]);
    const row = await one<{ channel: string; outcome: string; handler: string | null; message: string; contact: string }>(
      tx,
      `SELECT channel, outcome, handled_by_id AS handler, message, contact_value AS contact
         FROM inquiries WHERE requirement_id = $1`,
      [out.requirement_id],
    );
    // handled_by_id NULL is what marks a SYSTEM resolution, as opposed to an
    // intake agent's linkInquiry.
    expect(row).toEqual({
      channel: 'find_me', outcome: 'linked', handler: null, message: 'brief', contact: '+251911000005',
    });
  });

  // -- compatibility ---------------------------------------------------------

  it('the old 3-argument create_contact_attempt still returns every key installed builds read', async () => {
    const w = await world(tx);
    const listing = await w.listing('T23 Compat');
    await actAs(tx, null);
    const out = await rpc(tx, `public.create_contact_attempt($1::uuid, '0911999999', 'dev-old')`, [listing]);
    // marketplace-app/src/services/contact.ts reads exactly these four.
    expect(Object.keys(out)).toEqual(expect.arrayContaining([
      'contact_attempt_id', 'call_center_phone', 'company_whatsapp', 'company_telegram',
    ]));
    expect(out.contact_attempt_id).toBe(out.inquiry_id);
    // And it writes an inquiry, not a contact_attempt.
    const legacy = await one<{ n: string }>(
      tx, `SELECT count(*)::text AS n FROM contact_attempts WHERE listing_id = $1`, [listing],
    );
    expect(legacy.n).toBe('0');
  });

  it('create_find_me_request still returns property_request_id and merged', async () => {
    await actAs(tx, null);
    const out = await rpc(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'x')`, [
      '+251911000006',
    ]);
    // marketplace-app/src/services/find-me.ts reads exactly these two.
    expect(out.property_request_id).toBe(out.request_id);
    expect(out.merged).toBe(false);
    const legacy = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM property_requests`);
    expect(legacy.n).toBe('0');
  });

  it('submit_lead is gone, and nothing writes lead_submission_log', async () => {
    const gone = await one<{ n: string }>(
      tx, `SELECT count(*)::text AS n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'submit_lead'`,
    );
    expect(gone.n).toBe('0');
    const log = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM lead_submission_log`);
    expect(log.n).toBe('0');
  });

  // -- refusals --------------------------------------------------------------

  it('refuses a direct-tier listing with not_high_value, on the FROZEN column', async () => {
    const w = await world(tx);
    const direct = await w.listing('T23 Direct', { managed: false });
    await actAs(tx, null);
    expect(await raises(tx, `public.create_inquiry($1::uuid)`, [direct])).toBe('not_high_value');

    // And not on a live price comparison: raising the threshold above the
    // listing's price must NOT re-tier a listing that is already managed.
    //
    // In its own savepoint, because the new config row would otherwise outlive
    // this case — and `set_listing_high_value` reads the threshold at INSERT, so
    // every later fixture listing would be stamped direct-tier.
    const managed = await w.listing('T23 Managed');
    await tx.query(`SAVEPOINT sp_threshold`);
    await tx.query(
      `INSERT INTO system_configuration (id, anti_leakage_threshold_etb, contact_attempt_ttl_hours)
       VALUES (gen_random_uuid(), 999999999, 2)`,
    );
    const stillManaged = await raises(tx, `public.create_inquiry($1::uuid)`, [managed]);
    await tx.query(`ROLLBACK TO SAVEPOINT sp_threshold`);
    expect(stillManaged).toBe('__no_error__');
  });

  it('refuses a listing that is not publicly visible', async () => {
    const w = await world(tx);
    const draft = await w.listing('T23 Draft', { active: false });
    await actAs(tx, null);
    expect(await raises(tx, `public.create_inquiry($1::uuid)`, [draft])).toBe('listing_not_found');
    expect(await raises(tx, `public.create_inquiry(gen_random_uuid())`)).toBe('listing_not_found');
  });

  it('refuses a blank find-me contact with contact_required', async () => {
    await actAs(tx, null);
    expect(await raises(tx, `public.create_find_me_request('   ')`)).toBe('contact_required');
  });

  it('refuses a listing-less brief with sub_city_required once a second city is active', async () => {
    await world(tx);
    await actAs(tx, null);
    const name = `T23 Second ${Math.random()}`;
    await tx.query(`INSERT INTO cities (name, is_active) VALUES ($1, true)`, [name]);
    expect(
      await raises(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'x')`, [
        '+251911000007',
      ]),
    ).toBe('sub_city_required');
    await tx.query(`UPDATE cities SET is_active = false WHERE name = $1`, [name]);
  });

  it('caps velocity per device, per contact and per IP', async () => {
    const w = await world(tx);
    const listing = await w.listing('T23 Velocity');

    // device: 10/hour
    await actAs(tx, null);
    for (let i = 0; i < 10; i++) await rpc(tx, `public.create_inquiry($1::uuid, 'dev-cap')`, [listing]);
    expect(await raises(tx, `public.create_inquiry($1::uuid, 'dev-cap')`, [listing])).toBe('rate_limited');
    // A different device is unaffected: the cap is per key, not global.
    expect(await raises(tx, `public.create_inquiry($1::uuid, 'dev-other')`, [listing])).toBe('__no_error__');

    // ip: 30/hour
    for (let i = 0; i < 30; i++) await rpc(tx, `public.create_inquiry($1::uuid, NULL, '10.1.2.3')`, [listing]);
    expect(await raises(tx, `public.create_inquiry($1::uuid, NULL, '10.1.2.3')`, [listing])).toBe('rate_limited');

    // contact: 5/hour, keyed on the signed-in caller's VERIFIED phone
    const me = await w.tenant('+251911000008', 'T23 Velocity');
    await actAs(tx, me);
    for (let i = 0; i < 5; i++) await rpc(tx, `public.create_inquiry($1::uuid)`, [listing]);
    expect(await raises(tx, `public.create_inquiry($1::uuid)`, [listing])).toBe('rate_limited');

    // find-me keeps its own, lower cap: a brief is considered, not a tap.
    await actAs(tx, null);
    for (let i = 0; i < 3; i++) {
      await rpc(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'x', p_device_id => 'dev-fm')`, [
        `+2519110001${i}0`,
      ]);
    }
    expect(
      await raises(tx, `public.create_find_me_request($1::text, p_purpose => 'rent', p_notes => 'x', p_device_id => 'dev-fm')`, [
        '+251911000199',
      ]),
    ).toBe('rate_limited');
  });

  it('keeps _create_requirement out of reach of anon and authenticated', async () => {
    const grants = await one<{ anon: boolean; authenticated: boolean; inquiry_anon: boolean }>(
      tx,
      `SELECT has_function_privilege('anon', 'public._create_requirement(uuid, jsonb, uuid)', 'EXECUTE') AS anon,
              has_function_privilege('authenticated', 'public._create_requirement(uuid, jsonb, uuid)', 'EXECUTE') AS authenticated,
              has_function_privilege('anon', 'public.create_inquiry(uuid, text, text)', 'EXECUTE') AS inquiry_anon`,
    );
    expect(grants).toEqual({ anon: false, authenticated: false, inquiry_anon: true });
  });
});

// ---------------------------------------------------------------------------
// Staff half: Prisma, service_role, explicit actor
// ---------------------------------------------------------------------------

class Rollback extends Error {
  constructor(readonly result: unknown) {
    super('rollback');
  }
}

/** A transaction that is always rolled back. Generous timeout: advisory locks. */
async function rolledBack<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  try {
    await prisma.$transaction(
      async (t) => {
        throw new Rollback(await fn(t));
      },
      { timeout: 60_000, maxWait: 20_000 },
    );
  } catch (e) {
    if (e instanceof Rollback) return e.result as T;
    throw e;
  }
  throw new Error('unreachable');
}

let psp = 0;
/**
 * The code a caller actually sees: a `DomainError.code`, a permission denial's
 * message, or the bare `RAISE EXCEPTION` text `extractPgMessage` recovers from
 * Prisma's wrapper. Reading `PrismaClientKnownRequestError.code` instead would
 * assert `P2010` for every SQL refusal alike.
 */
async function attemptP(tx: Db, fn: () => Promise<unknown>): Promise<string> {
  const name = `sp_p_${++psp}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
  try {
    await fn();
    return '__no_error__';
  } catch (e) {
    return isDomainError(e) ? e.code : isPermissionDenied(e) ? e.appError.message : extractPgMessage(e);
  } finally {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
  }
}

async function pWorld(tx: Db) {
  const [{ id: cityId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO cities (name) VALUES ('P23 City ' || gen_random_uuid()) RETURNING id`;
  const [{ id: subCityId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO sub_cities (city_id, name) VALUES (${cityId}::uuid, 'P23 Sub') RETURNING id`;
  const [{ id: ownerId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'P23 Owner', 'tenant') RETURNING id`;
  const [{ id: agentId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'P23 Agent', 'intake_agent') RETURNING id`;
  await tx.$executeRaw`INSERT INTO call_center_assignments (profile_id, city_id) VALUES (${agentId}::uuid, ${cityId}::uuid)`;
  const [{ id: listingId }] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id,
                          status, is_public, is_high_value, updated_at)
    VALUES ('P23 Listing', 90000, 'apartment', 'rent', ${subCityId}::uuid, 'owner_self_listed', ${ownerId}::uuid,
            'active', true, true, now())
    RETURNING id`;
  await tx.$executeRaw`UPDATE cities SET is_active = false WHERE id <> ${cityId}::uuid`;

  const agent: Actor = { id: agentId, role: 'intake_agent', assignmentStatus: 'active', cityIds: [cityId] };
  return { cityId, subCityId, ownerId, listingId, agent };
}

describe.skipIf(!hasDatabase)('domain/inquiries against the database', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('logInboundInquiry captures the customer, files the requirement and logs the call', async () => {
    const out = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const res = await logInboundInquiry(
        {
          channel: 'phone_call',
          phone: '0922000001',
          name: 'P23 Caller',
          criteria: { purpose: 'rent', property_types: ['apartment'], sub_city_id: w.subCityId, notes: 'wants Bole' },
          disposition: 'connected',
          note: 'agreed we would call back with options',
        },
        w.agent,
        tx,
      );
      const inquiry = await tx.inquiry.findUniqueOrThrow({ where: { id: res.inquiryId } });
      const requirement = await tx.propertyRequirement.findUniqueOrThrow({ where: { id: res.requirementId! } });
      const activity = await tx.activity.findUniqueOrThrow({ where: { id: res.activityId! } });
      const contacts = await tx.customerContact.findMany({ where: { customer_id: res.customerId } });
      return { res, inquiry, requirement, activity, contacts, agentId: w.agent.id, subCityId: w.subCityId };
    });

    expect(out.inquiry).toMatchObject({
      channel: 'phone_call',
      listing_id: null,
      customer_id: out.res.customerId,
      requirement_id: out.res.requirementId,
      outcome: 'linked',
      handled_by_id: out.agentId,
    });
    expect(out.inquiry.handled_at).not.toBeNull();
    // Filing the requirement in the same call is what opens the customer to the
    // rest of the city: a placeless customer is reachable only by their creator.
    expect(out.requirement).toMatchObject({ status: 'new', purpose: 'rent', primary_sub_city_id: out.subCityId });
    expect(out.activity).toMatchObject({ type: 'call', direction: 'inbound', disposition: 'connected' });
    expect(out.contacts.map((c) => c.value)).toEqual(['+251922000001']);
  });

  it('logInboundInquiry leaves the inquiry OPEN when it has no listing and no criteria', async () => {
    const inquiry = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const res = await logInboundInquiry(
        { channel: 'walk_in', phone: '0922000002', name: 'P23 Walk' },
        w.agent,
        tx,
      );
      return tx.inquiry.findUniqueOrThrow({ where: { id: res.inquiryId } });
    });
    // `linked` needs a requirement (ck_inquiry_linked), so an unresolved capture
    // stays open for whoever picks it up next rather than claiming it is filed.
    expect(inquiry.outcome).toBeNull();
    expect(inquiry.handled_at).toBeNull();
  });

  it('logInboundInquiry refuses a bad channel, a missing contact and an unusable one', async () => {
    const codes = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      return {
        channel: await attemptP(tx, () =>
          logInboundInquiry({ channel: 'contact_property' as never, phone: '0922000003' }, w.agent, tx)),
        noContact: await attemptP(tx, () => logInboundInquiry({ channel: 'phone_call' }, w.agent, tx)),
        badPhone: await attemptP(tx, () =>
          logInboundInquiry({ channel: 'phone_call', phone: '0911' }, w.agent, tx)),
        badCall: await attemptP(tx, () =>
          logInboundInquiry({ channel: 'phone_call', phone: '0922000004', disposition: 'connected' }, w.agent, tx)),
      };
    });
    // contact_property requires a listing (ck_inquiry_listing_channels), so an
    // agent asserting it would be filing an inquiry nobody made.
    expect(codes.channel).toBe('invalid_input');
    expect(codes.noContact).toBe('contact_required');
    // A key that was supplied and does not normalize raises; dropping it would
    // fork one person into several customers.
    expect(codes.badPhone).toBe('invalid_phone');
    // `connected` with no note: validateCallLog's rule, kept.
    expect(codes.badCall).toBe('invalid_input');
  });

  it('logInboundInquiry denies an agent scoped to another city', async () => {
    const codes = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const elsewhere: Actor = { ...w.agent, cityIds: ['00000000-0000-4000-8000-000000000000'] };
      return {
        // The LISTING's city is what puts this inquiry out of their reach. A
        // brand-new customer has no place of their own, so `canReachCustomer`'s
        // created_by fallback would otherwise grant it — which is correct for a
        // bare capture and wrong the moment a listing is named.
        listing: await attemptP(tx, () =>
          logInboundInquiry({ channel: 'phone_call', phone: '0922000005', listingId: w.listingId }, elsewhere, tx)),
        // The requirement a criteria-only brief lands in is checked the same way,
        // after it is created.
        criteria: await attemptP(tx, () =>
          logInboundInquiry(
            { channel: 'phone_call', phone: '0922000015', criteria: { purpose: 'rent', sub_city_id: w.subCityId } },
            elsewhere,
            tx,
          )),
        // A bare capture with no listing and no criteria stays theirs: a
        // placeless customer is reachable by whoever took the call.
        bare: await attemptP(tx, () =>
          logInboundInquiry({ channel: 'phone_call', phone: '0922000025' }, elsewhere, tx)),
      };
    });
    expect(codes.listing).toContain('not allowed');
    expect(codes.criteria).toContain('not allowed');
    expect(codes.bare).toBe('__no_error__');
  });

  it('linkInquiry attaches a guest dial tap to ONE requirement and shortlists the listing', async () => {
    const out = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const [{ id: inquiryId }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO inquiries (channel, listing_id, device_id, expires_at)
        VALUES ('contact_property', ${w.listingId}::uuid, 'dev-link', now() + interval '2 hours')
        RETURNING id`;
      const res = await linkInquiry(inquiryId, { phone: '0922000006', name: 'P23 Linked' }, {}, w.agent, tx);
      const inquiry = await tx.inquiry.findUniqueOrThrow({ where: { id: inquiryId } });
      const shortlist = await tx.requirementListing.findMany({ where: { requirement_id: res.requirementId } });
      return { res, inquiry, shortlist, agentId: w.agent.id, listingId: w.listingId };
    });

    expect(out.res.shortlisted).toBe(true);
    expect(out.inquiry).toMatchObject({
      outcome: 'linked',
      handled_by_id: out.agentId,
      customer_id: out.res.customerId,
      requirement_id: out.res.requirementId,
    });
    expect(out.shortlist).toHaveLength(1);
    expect(out.shortlist[0]).toMatchObject({ listing_id: out.listingId, status: 'interested' });
  });

  it('linkInquiry refuses a requirement belonging to someone else, with a code the UI can act on', async () => {
    const code = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const [{ id: inquiryId }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO inquiries (channel, listing_id, device_id) VALUES ('contact_property', ${w.listingId}::uuid, 'dev-x')
        RETURNING id`;
      const [{ id: otherCustomer }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO customers (full_name) VALUES ('P23 Other') RETURNING id`;
      const [{ id: otherReq }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO property_requirements (customer_id, city_id, purpose)
        VALUES (${otherCustomer}::uuid, ${w.cityId}::uuid, 'rent') RETURNING id`;
      return attemptP(tx, () =>
        linkInquiry(inquiryId, { phone: '0922000007' }, { requirementId: otherReq }, w.agent, tx));
    });
    // fk_inquiry_requirement would refuse it too, but as an opaque FK error.
    expect(code).toBe('requirement_customer_mismatch');
  });

  it('linkInquiry never re-resolves an inquiry that is already handled', async () => {
    const code = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const [{ id: inquiryId }] = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO inquiries (channel, listing_id, device_id, handled_at, outcome, outcome_note)
        VALUES ('contact_property', ${w.listingId}::uuid, 'dev-done', now(), 'spam', 'robo-dialler')
        RETURNING id`;
      return attemptP(tx, () => linkInquiry(inquiryId, { phone: '0922000008' }, {}, w.agent, tx));
    });
    expect(code).toBe('inquiry_already_handled');
  });

  it('markInquiryUnreachable and markInquirySpam write the note onto the row', async () => {
    const out = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const open = async (device: string) => {
        const [{ id }] = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO inquiries (channel, listing_id, device_id, expires_at)
          VALUES ('contact_property', ${w.listingId}::uuid, ${device}, now() + interval '2 hours') RETURNING id`;
        return id;
      };
      const a = await open('dev-unreachable');
      const b = await open('dev-spam');
      await markInquiryUnreachable(a, '  three attempts, no answer  ', w.agent, tx);
      await markInquirySpam(b, 'robo-dialler', w.agent, tx);
      const blank = await open('dev-nonote');
      const noNote = await attemptP(tx, () => markInquiryUnreachable(blank, '   ', w.agent, tx));
      return {
        a: await tx.inquiry.findUniqueOrThrow({ where: { id: a } }),
        b: await tx.inquiry.findUniqueOrThrow({ where: { id: b } }),
        noNote,
        agentId: w.agent.id,
      };
    });

    // The note lives on the row (outcome_note), not in an audit log: that is the
    // only reason the old action wrote contact_attempt_marked_unreachable.
    expect(out.a).toMatchObject({
      outcome: 'unreachable', outcome_note: 'three attempts, no answer', handled_by_id: out.agentId,
    });
    expect(out.b).toMatchObject({ outcome: 'spam', outcome_note: 'robo-dialler' });
    expect(out.noNote).toBe('reason_required');
  });

  it('expireInquiries sweeps only open dial taps past their TTL, and stamps the window', async () => {
    const out = await rolledBack(async (tx) => {
      const w = await pWorld(tx);
      const mk = async (device: string, expires: string | null, handled = false) => {
        const [{ id }] = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO inquiries (channel, listing_id, device_id, expires_at, handled_at, outcome)
          VALUES ('contact_property', ${w.listingId}::uuid, ${device},
                  ${expires}::timestamptz,
                  ${handled ? new Date() : null}::timestamptz,
                  ${handled ? 'spam' : null}::"InquiryOutcome")
          RETURNING id`;
        return id;
      };
      const past = await mk('dev-past', '2020-01-01T00:00:00Z');
      const future = await mk('dev-future', '2999-01-01T00:00:00Z');
      const noTtl = await mk('dev-nottl', null);
      const alreadyHandled = await mk('dev-handled', '2020-01-01T00:00:00Z', true);
      const res = await expireInquiries(tx);
      return {
        res,
        past: await tx.inquiry.findUniqueOrThrow({ where: { id: past } }),
        future: await tx.inquiry.findUniqueOrThrow({ where: { id: future } }),
        noTtl: await tx.inquiry.findUniqueOrThrow({ where: { id: noTtl } }),
        alreadyHandled: await tx.inquiry.findUniqueOrThrow({ where: { id: alreadyHandled } }),
      };
    });

    expect(out.res.expired).toBe(1);
    expect(out.past.outcome).toBe('expired');
    // handled_at is the moment the window CLOSED, not the moment the sweep ran, so
    // a late cron does not make an inquiry look like it was worked on time.
    expect(out.past.handled_at?.toISOString()).toBe('2020-01-01T00:00:00.000Z');
    expect(out.past.handled_by_id).toBeNull();
    // A linked inquiry has no expires_at at all, so it can never be swept.
    expect(out.future.outcome).toBeNull();
    expect(out.noTtl.outcome).toBeNull();
    expect(out.alreadyHandled.outcome).toBe('spam');
  });
});
