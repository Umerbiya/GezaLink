/**
 * Phase 6.2 — authorization audit.
 *
 *   DATABASE_URL=postgres://gezalink_app:…@localhost:55433/<db> \
 *     npx tsx scripts/audit/authz-matrix.ts [--report-out=<file.md>]
 *
 * Part A needs no database: it evaluates `can()` for every PERMISSION_MATRIX action ×
 * every principal, with a RELATED and an UNRELATED resource, prints the table, and asserts
 * the stage-2 invariants (revoked/blocked, D6 showing execution, D10 agreement and
 * closing authority, the advisor never on the property side).
 *
 * Part B runs against the database inside ONE transaction that is always rolled back:
 * grants on `_*` functions, two-customer isolation across the consumer RPCs and the
 * tables, guest -> user linking, and anti-leakage (customer phone before the OTP,
 * activity body / follow-up notes in every consumer or partner RPC).
 *
 * Exit status is non-zero if any check fails.
 */

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Client as PgClient } from 'pg';

// `pg` is a dependency of packages/api, not of the repo root.
const { Client } = createRequire(new URL('../../packages/api/package.json', import.meta.url))('pg') as typeof import('pg');
type Client = PgClient;
import {
  ACTIONS,
  PERMISSION_MATRIX,
  can,
  type Action,
  type Actor,
  type ActorRole,
  type ResourceScope,
} from '../../packages/api/src/domain/permissions';

type Check = { section: string; name: string; expected: string; actual: string; pass: boolean };
const checks: Check[] = [];
const record = (section: string, name: string, expected: string, actual: string) =>
  checks.push({ section, name, expected, actual, pass: expected === actual });

// ===========================================================================
// Part A — the matrix
// ===========================================================================

const ROLES: ActorRole[] = [
  'super_admin', 'city_admin', 'city_finance', 'subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant',
];
type Persona = { label: string; role: ActorRole; relation?: 'customer' | 'property_side' | 'executor' };
const PERSONAS: Persona[] = [
  ...ROLES.map((role) => ({ label: role, role })),
  { label: 'customer (own)', role: 'tenant', relation: 'customer' },
  { label: 'property side', role: 'tenant', relation: 'property_side' },
  { label: 'executor (assigned)', role: 'tenant', relation: 'executor' },
];

const U = 'u-1';
const actorFor = (p: Persona, status: Actor['assignmentStatus'] = 'active'): Actor => ({
  id: U,
  role: p.role,
  assignmentStatus: status,
  cityIds: ['city-1'],
  subCityIds: ['sub-1'],
  isPremiumBroker: p.role === 'local_broker',
});

/** Everything that could tie `U` to the row. Relational personas get only their own tie. */
function related(p: Persona): ResourceScope {
  const base: ResourceScope = {
    cityId: 'city-1', subCityId: 'sub-1', requirementStatus: 'active', showingStatus: 'confirmed',
    currentAdvisorStatus: 'active', currentAdvisorSubCityId: 'sub-1', dealLinked: true,
  };
  if (p.relation === 'customer') return { ...base, customerProfileId: U };
  if (p.relation === 'property_side') return { ...base, listingResponderId: U };
  if (p.relation === 'executor') return { ...base, executorId: U };
  return {
    ...base,
    currentAdvisorId: U, currentAdvisorIds: [U], listingResponderId: U, customerProfileId: U, executorId: U,
    assigneeId: U, filledById: U, designatedCloserId: U, capturerIds: [U], calendarOwnerId: U,
  };
}
const unrelated = (): ResourceScope => ({
  cityId: 'city-x', subCityId: 'sub-x', requirementStatus: 'active', showingStatus: 'confirmed',
  currentAdvisorStatus: 'active', currentAdvisorSubCityId: 'sub-x', dealLinked: false,
  currentAdvisorId: 'x', currentAdvisorIds: ['x'], listingResponderId: 'x', customerProfileId: 'x', executorId: 'x',
  assigneeId: 'x', filledById: 'x', designatedCloserId: 'x', capturerIds: ['x'], calendarOwnerId: 'x',
});

const mark = (b: boolean) => (b ? 'A' : '·');
const matrixRows: string[] = [];
const header = `| action | ${PERSONAS.map((p) => p.label).join(' | ')} |`;
matrixRows.push(header, `|${' --- |'.repeat(PERSONAS.length + 1)}`);
for (const action of ACTIONS) {
  const cells = PERSONAS.map((p) => {
    const rel = can(actorFor(p), action, related(p));
    const unrel = can(actorFor(p), action, unrelated());
    return `${mark(rel)}/${mark(unrel)}`;
  });
  matrixRows.push(`| ${action} | ${cells.join(' | ')} |`);
}

const persona = (label: string) => PERSONAS.find((p) => p.label === label)!;
const allow = (label: string, action: Action, res: ResourceScope, status: Actor['assignmentStatus'] = 'active') =>
  can(actorFor(persona(label)), action, res) ? 'allow' : 'deny';

// Revoked is a hard block; blocked keeps reads and loses writes.
{
  let revokedAllowed = 0;
  let blockedWriteAllowed = 0;
  for (const p of PERSONAS) {
    for (const action of ACTIONS) {
      if (can(actorFor(p, 'revoked'), action, related(p))) revokedAllowed++;
      if (PERMISSION_MATRIX[action].mode === 'write' && can(actorFor(p, 'blocked'), action, related(p))) blockedWriteAllowed++;
    }
  }
  record('A', 'revoked actor is allowed nothing (all actions, all personas)', '0', String(revokedAllowed));
  record('A', 'blocked actor is allowed no write action', '0', String(blockedWriteAllowed));
}

// D6 — showing execution is authorized by assignment, never by role.
for (const action of ['showing.start', 'showing.verify_otp', 'showing.complete', 'showing.no_show'] as Action[]) {
  for (const role of ['advisor', 'local_broker', 'subcity_admin', 'city_admin'] as ActorRole[]) {
    const p: Persona = { label: role, role };
    const base = { cityId: 'city-1', subCityId: 'sub-1', showingStatus: 'in_progress' as const };
    record('A/D6', `${action}: assigned ${role}`, 'allow', can(actorFor(p), action, { ...base, executorId: U }) ? 'allow' : 'deny');
    record('A/D6', `${action}: same role, not assigned`, 'deny', can(actorFor(p), action, { ...base, executorId: 'x' }) ? 'allow' : 'deny');
  }
  record('A/D6', `${action}: super_admin, not assigned`, 'deny', allow('super_admin', action, { executorId: 'x', showingStatus: 'in_progress' }));
}

// D10 — closing authority and agreement authority.
record('A/D10', 'deal.close: designated closer (premium broker)', 'allow',
  allow('local_broker', 'deal.close', { designatedCloserId: U, cityId: 'city-1', subCityId: 'sub-1' }));
record('A/D10', 'deal.close: advisor even when named closer', 'deny', allow('advisor', 'deal.close', { designatedCloserId: U }));
record('A/D10', 'F2 deal.close: super_admin, not the closer (stage-6 6b says only the designated closer; the matrix says ✓ support)', 'deny', allow('super_admin', 'deal.close', { designatedCloserId: 'x' }));
record('A/D10', 'deal.close: unrelated broker', 'deny', allow('local_broker', 'deal.close', { designatedCloserId: 'x' }));
for (const action of ['agreement.create', 'agreement.edit', 'agreement.tenant_signed', 'agreement.owner_signed', 'agreement.photo'] as Action[]) {
  const cap = { capturerIds: [U], filledById: U, cityId: 'city-1', subCityId: 'sub-1' };
  const none = { capturerIds: ['x'], filledById: 'x', cityId: 'city-x', subCityId: 'sub-x' };
  record('A/D10', `${action}: capturer (requirement advisor)`, 'allow', allow('advisor', action, cap));
  record('A/D10', `${action}: unrelated advisor`, 'deny', allow('advisor', action, none));
  record('A/D10', `${action}: unrelated broker`, 'deny', allow('local_broker', action, none));
  record('A/D10', `${action}: unrelated subcity_admin`, 'deny', allow('subcity_admin', action, none));
  record('A/D10', `${action}: intake_agent`, 'deny', allow('intake_agent', action, none));
  record('A/D10', `${action}: super_admin, not a capturer`, 'deny', allow('super_admin', action, none));
}

// The advisor never acts for the property side.
for (const action of ['offer.property_side_respond', 'offer.report_fall_through', 'deal.verify', 'deal.finance'] as Action[]) {
  // The property-side column is a relationship, so it is the role-only advisor (no tie to the listing) that must be denied.
  record('A', `${action}: advisor with no tie to the listing`, 'deny', allow('advisor', action, unrelated()));
}

// ===========================================================================
// Part B — the database
// ===========================================================================

type Call = { ok: true; value: unknown } | { ok: false; error: string };
let sp = 0;

async function connect(): Promise<Client> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const c = new Client({ connectionString: url, options: '-c role=service_role' });
  await c.connect();
  return c;
}

/** Runs `fn` as `profile` (authenticated) or as a guest (anon); always returns to service_role. */
async function asRole<T>(tx: Client, profile: string | null, fn: () => Promise<T>): Promise<Call> {
  const name = `sp_${++sp}`;
  await tx.query(`SAVEPOINT ${name}`);
  try {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(profile ? { sub: profile, role: 'authenticated' } : { role: 'anon' }),
    ]);
    await tx.query(`SET LOCAL ROLE ${profile ? 'authenticated' : 'anon'}`);
    const value = await fn();
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    // ROLLBACK TO also reverts the SET LOCAL ROLE and the claims.
    await tx.query(`ROLLBACK TO SAVEPOINT ${name}`);
  }
}

const q1 = async <T = Record<string, unknown>>(tx: Client, sql: string, params: unknown[] = []): Promise<T> =>
  (await tx.query(sql, params)).rows[0] as T;
const uid = async (tx: Client, sql: string, params: unknown[] = []) => (await q1<{ id: string }>(tx, sql, params)).id;
const text = (v: unknown) => JSON.stringify(v ?? null);

async function partB(tx: Client) {
  // ---- B1: grants --------------------------------------------------------
  const exposed = (
    await tx.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE '\\_%'
         AND (has_function_privilege('anon', p.oid, 'execute') OR has_function_privilege('authenticated', p.oid, 'execute'))
       ORDER BY 1`,
    )
  ).rows.map((r) => r.proname);
  record('B1', '_* functions executable by anon/authenticated (only the RLS helper may be)', '_is_my_customer', exposed.join(','));
  const anonExposed = (
    await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE '\\_%'
         AND has_function_privilege('anon', p.oid, 'execute')`,
    )
  ).rows[0].n;
  record('B1', '_* functions executable by anon', '0', anonExposed);
  record('B1', '_require_scheduler no longer exists', '0',
    (await q1<{ n: string }>(tx, `SELECT count(*) AS n FROM pg_proc WHERE proname='_require_scheduler'`)).n);
  record('B1', 'UserRole has no call_center_agent', 'false',
    String((await q1<{ r: string }>(tx, `SELECT enum_range(null::"UserRole")::text AS r`)).r.includes('call_center_agent')));

  const unchecked = (
    await tx.query<{ proname: string }>(
      `SELECT proname FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prosecdef AND p.proname NOT LIKE '\\_%'
         AND has_function_privilege('authenticated', p.oid, 'execute')
         AND p.prosrc !~* 'auth\\.uid\\(\\)|_require_|_actor_customer|_is_staff|auth\\.role|_mark_agreement_signed|_register_agreement_photo'
       ORDER BY 1`,
    )
  ).rows.map((r) => r.proname);
  record('B1', 'F3 authenticated-callable SECURITY DEFINER fns with no actor check (allow-list: public reads and a trigger function; notify_saved_search_matches is the finding)',
    'get_boost_options,get_public_offer_counts,handle_new_user,list_cities,list_sub_cities',
    unchecked.join(','));

  // ---- fixture: two customers, an owner, a premium broker ---------------
  const newProfile = async (role: string, name: string, phone: string | null) =>
    uid(tx, `INSERT INTO profiles (id, full_name, role, phone_number) VALUES (gen_random_uuid(), $1, $2::"UserRole", $3) RETURNING id`, [name, role, phone]);
  const city = await uid(tx, `INSERT INTO cities (name) VALUES ('AUDIT City ' || gen_random_uuid()) RETURNING id`);
  const sub = await uid(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1, 'AUDIT Sub') RETURNING id`, [city]);
  const subAdmin = await newProfile('subcity_admin', 'Audit SubAdmin', null);
  await tx.query(`INSERT INTO subcity_admin_profiles (id, assigned_sub_city_id, assignment_status) VALUES ($1,$2,'active')`, [subAdmin, sub]);
  const broker = await newProfile('local_broker', 'Audit Broker', null);
  await tx.query(
    `INSERT INTO local_broker_profiles (id, primary_sub_city_id, managed_by_subcity_admin_id, tier, assignment_status) VALUES ($1,$2,$3,'premium','active')`,
    [broker, sub, subAdmin],
  );
  const owner = await newProfile('tenant', 'Audit Owner', null);
  const listing = await uid(
    tx,
    `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, listing_source, owner_id, local_broker_id, status, updated_at)
     VALUES ('AUDIT Listing', 10000, 'apartment', 'rent', $1, 'owner_self_listed', $2, $3, 'active', now()) RETURNING id`,
    [sub, owner, broker],
  );

  const mkCustomer = async (name: string, phone: string) => {
    const p = await newProfile('tenant', name, phone);
    await tx.query(
      `INSERT INTO ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt") VALUES ($1,$2,$3,true,$4,true,now(),now())`,
      [p, name, `${p}@audit.test`, phone],
    );
    const { c } = await q1<{ c: string }>(tx, `SELECT public._find_or_create_customer($1, NULL, NULL, NULL, NULL, $2, $1) AS c`, [p, name]);
    const requirement = await uid(
      tx,
      `INSERT INTO property_requirements (customer_id, city_id, primary_sub_city_id, purpose, status, budget_max) VALUES ($1,$2,$3,'rent','new',50000) RETURNING id`,
      [c, city, sub],
    );
    const offer = await uid(
      tx,
      `INSERT INTO offers (listing_id, customer_id, requirement_id, occupant_count, move_in_date, initial_amount, current_amount, status)
       VALUES ($1,$2,$3,1,current_date,9000,9000,'submitted') RETURNING id`,
      [listing, c, requirement],
    );
    const showing = await uid(
      tx,
      `INSERT INTO showing_requests (listing_id, customer_id, requirement_id, status, executor_id, verification_code, scheduled_at)
       VALUES ($1,$2,$3,'confirmed',$4,'123456', now() + interval '2 days') RETURNING id`,
      [listing, c, requirement, broker],
    );
    return { profile: p, customer: c, requirement, offer, showing, name, phone };
  };
  const A = await mkCustomer('Alpha Audit', '+251911990001');
  const B = await mkCustomer('Bravo Zulu', '+251911990002');

  // Secrets that must never reach a consumer or partner response.
  const ACT = 'ZZ-ACTIVITY-BODY-MARKER';
  const FU = 'ZZ-FOLLOWUP-NOTES-MARKER';
  await tx.query(`INSERT INTO activities (customer_id, requirement_id, type, body, actor_id) VALUES ($1,$2,'note',$3,$4)`, [A.customer, A.requirement, ACT, subAdmin]);
  await tx.query(
    `INSERT INTO follow_ups (customer_id, requirement_id, reason, due_at, notes) VALUES ($1,$2,'other', now() + interval '1 day', $3)`,
    [A.customer, A.requirement, FU],
  );

  // ---- B2: two-customer isolation ---------------------------------------
  const consumer: Array<[string, string, unknown[]]> = [
    ['get_my_requirements', 'SELECT get_my_requirements() AS r', []],
    ['get_my_appointments', 'SELECT get_my_appointments() AS r', []],
    ['get_my_offers', 'SELECT get_my_offers(50, NULL, NULL) AS r', []],
    ['get_my_notifications', 'SELECT get_my_notifications() AS r', []],
  ];
  for (const [me, other] of [[A, B], [B, A]] as const) {
    for (const [name, sql, params] of consumer) {
      const r = await asRole(tx, me.profile, async () => (await tx.query(sql, params)).rows[0].r);
      const s = r.ok ? text(r.value) : '';
      const leaked = [other.requirement, other.offer, other.showing, other.customer, other.name, other.phone.slice(-9)].filter((x) => s.includes(x));
      record('B2', `${name} as ${me.name} leaks none of ${other.name}'s data`, 'none', r.ok ? (leaked.length ? leaked.join(',') : 'none') : `error: ${r.error}`);
    }
    for (const [name, sql, key] of [
      ['get_my_requirements', 'SELECT get_my_requirements() AS r', me.requirement],
      ['get_my_appointments', 'SELECT get_my_appointments() AS r', me.showing],
      ['get_my_offers', 'SELECT get_my_offers(50, NULL, NULL) AS r', me.offer],
    ] as const) {
      const r = await asRole(tx, me.profile, async () => (await tx.query(sql)).rows[0].r);
      record('B2', `positive control: ${name} as ${me.name} returns the caller's own row`, 'present', r.ok && text(r.value).includes(key) ? 'present' : 'missing');
    }
    for (const [name, sql] of [
      ['get_offer_thread', 'SELECT get_offer_thread($1::uuid) AS r'],
      ['get_offer_contact', 'SELECT get_offer_contact($1::uuid) AS r'],
      ['get_offer_agreement', 'SELECT get_offer_agreement($1::uuid) AS r'],
    ] as const) {
      const r = await asRole(tx, me.profile, async () => (await tx.query(sql, [other.offer])).rows[0].r);
      const s = r.ok ? text(r.value) : '';
      const leaked = [other.name, other.phone.slice(-9), other.customer].filter((x) => s.includes(x));
      record('B2', `${name}(${other.name}'s offer) as ${me.name}`, 'denied or empty', !r.ok || leaked.length === 0 ? 'denied or empty' : `leaked ${leaked.join(',')}`);
    }
    // Direct table reads as the authenticated role: only the caller's own rows, if any.
    for (const [table, col, ownCol] of [
      ['offers', 'customer_id', me.customer], ['property_requirements', 'customer_id', me.customer],
      ['showing_requests', 'customer_id', me.customer], ['customers', 'id', me.customer],
      ['activities', 'customer_id', me.customer], ['follow_ups', 'customer_id', me.customer],
      ['customer_contacts', 'customer_id', me.customer],
    ] as const) {
      const r = await asRole(tx, me.profile, async () =>
        (await tx.query(`SELECT count(*)::int AS n FROM public.${table} WHERE ${col} <> $1::uuid`, [ownCol])).rows[0].n);
      record('B2', `direct SELECT public.${table} as ${me.name}: rows of other customers visible`, '0 (or no access)',
        !r.ok ? '0 (or no access)' : r.value === 0 ? '0 (or no access)' : `${r.value}`);
    }
  }
  for (const [name, sql] of consumer) {
    const r = await asRole(tx, null, async () => (await tx.query(sql, [])).rows[0].r);
    const s = r.ok ? text(r.value) : '';
    const leaked = [A, B].some((x) => s.includes(x.requirement) || s.includes(x.offer) || s.includes(x.showing));
    record('B2', `${name} as anonymous guest`, 'denied or empty', !r.ok || !leaked ? 'denied or empty' : 'leaked');
  }

  // ---- B3: guest -> user linking ----------------------------------------
  {
    const phoneX = '+251911990101';
    const guest = await uid(tx, `INSERT INTO customers (full_name) VALUES ('Guest X') RETURNING id`);
    await tx.query(`INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1,'phone',$2,true)`, [guest, phoneX]);
    const p = await newProfile('tenant', 'Signed Up X', phoneX);
    await tx.query(
      `INSERT INTO ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt") VALUES ($1,'X',$2,true,$3,true,now(),now())`,
      [p, `${p}@audit.test`, phoneX],
    );
    await tx.query(`SELECT public._link_customer_profile($1)`, [p]);
    record('B3', '4a: guest phone X + signup with phone X VERIFIED -> linked', p,
      (await q1<{ profile_id: string | null }>(tx, `SELECT profile_id FROM customers WHERE id=$1`, [guest])).profile_id ?? 'null');

    const phoneY = '+251911990102';
    const guestY = await uid(tx, `INSERT INTO customers (full_name) VALUES ('Guest Y') RETURNING id`);
    await tx.query(`INSERT INTO customer_contacts (customer_id, kind, value, is_primary) VALUES ($1,'phone',$2,true)`, [guestY, phoneY]);
    const py = await newProfile('tenant', 'Signed Up Y', phoneY); // phone typed into the profile
    await tx.query(
      `INSERT INTO ba_user (id, name, email, "emailVerified", "phoneNumber", "phoneNumberVerified", "createdAt", "updatedAt") VALUES ($1,'Y',$2,true,$3,false,now(),now())`,
      [py, `${py}@audit.test`, phoneY],
    );
    await tx.query(`SELECT public._link_customer_profile($1)`, [py]);
    record('B3', '4b: email-only signup, phone Y typed but UNVERIFIED -> not linked', 'null',
      (await q1<{ profile_id: string | null }>(tx, `SELECT profile_id FROM customers WHERE id=$1`, [guestY])).profile_id ?? 'null');
    await tx.query('SAVEPOINT pvc');
    const verified = await tx.query(`SELECT * FROM public._profile_verified_contacts($1)`, [py]).then((r) => r.rows, () => null);
    await tx.query('ROLLBACK TO SAVEPOINT pvc');
    record('B3', '4b: the unverified phone is not reported as a verified contact', '0',
      verified === null ? 'function error' : String(verified.filter((r) => JSON.stringify(r).includes(phoneY)).length));
  }

  // ---- B4: anti-leakage -------------------------------------------------
  {
    const digits = A.phone.slice(-9);
    const showingBefore = await asRole(tx, broker, async () => (await tx.query(`SELECT get_broker_showing($1::uuid) AS r`, [A.showing])).rows[0].r);
    const s = showingBefore.ok ? text(showingBefore.value) : `error ${showingBefore.error}`;
    record('B4', 'get_broker_showing before the OTP: customer phone absent', 'absent', s.includes(digits) ? 'LEAKED' : 'absent');
    record('B4', 'get_broker_showing before the OTP: only the customer first name', 'absent', s.includes('Audit') && s.includes('Alpha Audit') ? 'full name' : 'absent');

    const probes: Array<[string, string | null, string, unknown[]]> = [
      ['get_offer_thread', owner, 'SELECT get_offer_thread($1::uuid) AS r', [A.offer]],
      ['get_offer_thread', broker, 'SELECT get_offer_thread($1::uuid) AS r', [A.offer]],
      ['get_offer_contact', owner, 'SELECT get_offer_contact($1::uuid) AS r', [A.offer]],
      ['get_offer_contact', broker, 'SELECT get_offer_contact($1::uuid) AS r', [A.offer]],
      ['owner_list_offers', owner, `SELECT owner_list_offers(50, NULL, NULL, NULL) AS r`, []],
      ['get_broker_dashboard', broker, 'SELECT get_broker_dashboard() AS r', []],
      ['get_broker_notifications', broker, 'SELECT get_broker_notifications() AS r', []],
      ['list_broker_deals', broker, `SELECT list_broker_deals('all') AS r`, []],
      ['list_broker_listings', broker, `SELECT list_broker_listings('all') AS r`, []],
      ['get_my_requirements', A.profile, 'SELECT get_my_requirements() AS r', []],
      ['get_my_appointments', A.profile, 'SELECT get_my_appointments() AS r', []],
      ['get_my_offers', A.profile, 'SELECT get_my_offers(50, NULL, NULL) AS r', []],
      ['get_my_notifications', A.profile, 'SELECT get_my_notifications() AS r', []],
      ['get_broker_showing', broker, 'SELECT get_broker_showing($1::uuid) AS r', [A.showing]],
    ];
    for (const [name, who, sql, params] of probes) {
      const r = await asRole(tx, who, async () => (await tx.query(sql, params)).rows[0].r);
      const out = r.ok ? text(r.value) : '';
      const bad: string[] = [];
      if (out.includes(ACT)) bad.push('activity body');
      if (out.includes(FU)) bad.push('follow-up notes');
      if (who !== A.profile && out.includes(digits)) bad.push('customer phone before OTP');
      const role = who === owner ? 'owner' : who === broker ? 'broker' : 'customer';
      record('B4', `${name} as ${role}: no activity body / follow-up notes${who !== A.profile ? ' / customer phone' : ''}`, 'clean',
        bad.length ? `LEAKED ${bad.join(', ')}` : 'clean');
    }
    // Static: which SECURITY DEFINER RPCs read activities / follow_ups at all.
    const readers = (
      await tx.query<{ proname: string }>(
        `SELECT proname FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosecdef AND proname NOT LIKE '\\_%' AND proname NOT LIKE 'fn\\_%'
           AND prosrc ~* '(activities|follow_ups)' ORDER BY 1`,
      )
    ).rows.map((r) => r.proname);
    record('B4', 'public RPCs whose body touches activities/follow_ups (write-only: complete_broker_showing logs an activity)',
      'complete_broker_showing', readers.join(','));
    const bodyReaders = (
      await tx.query<{ proname: string }>(
        `SELECT proname FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosecdef AND proname NOT LIKE '\\_%' AND proname NOT LIKE 'fn\\_%'
           AND prosrc ~* '(a\\.body|activities\\.body|f\\.notes|follow_ups\\.notes)' ORDER BY 1`,
      )
    ).rows.map((r) => r.proname);
    record('B4', 'public RPCs that SELECT activity body or follow-up notes', '', bodyReaders.join(','));
  }
}

async function main() {
  const reportArg = process.argv.find((a) => a.startsWith('--report-out='))?.slice('--report-out='.length);
  const tx = await connect();
  try {
    await tx.query('BEGIN');
    await partB(tx);
  } finally {
    await tx.query('ROLLBACK').catch(() => undefined);
    await tx.end();
  }

  const failed = checks.filter((c) => !c.pass);
  const lines: string[] = [];
  lines.push('# Phase 6.2 authorization audit', '');
  lines.push(`Run against \`${(process.env.DATABASE_URL ?? '').replace(/:[^:@/]+@/, ':***@')}\`.`, '');
  lines.push(`**${checks.length - failed.length}/${checks.length} checks passed, ${failed.length} failed.**`, '');
  lines.push('## A. Permission matrix (every action x principal)', '');
  lines.push('Cell = `related/unrelated`: `A` allowed, `·` denied. Related = the principal holds every tie that could grant (scope, ownership, assignment); unrelated = no tie at all. Relational personas hold only their own tie.', '');
  lines.push(...matrixRows, '');
  lines.push('## Checks', '', '| section | check | expected | actual | |', '| --- | --- | --- | --- | --- |');
  for (const c of checks) lines.push(`| ${c.section} | ${c.name} | ${c.expected || '(none)'} | ${c.actual || '(none)'} | ${c.pass ? 'PASS' : '**FAIL**'} |`);
  const out = lines.join('\n') + '\n';
  if (reportArg) writeFileSync(reportArg, out);
  console.log(out.split('## Checks')[1] ? '## Checks' + out.split('## Checks')[1] : out);
  console.log(`\n${checks.length - failed.length}/${checks.length} passed; ${ACTIONS.length} actions x ${PERSONAS.length} principals in the matrix.`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
