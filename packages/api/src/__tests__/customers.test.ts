/**
 * `domain/customers.ts`, the parts that need no database (implementation plan
 * Stage 2, Phase 2.2 acceptance: "`customers.test.ts` … green").
 *
 * Two things are pinned here, and both of them are failure modes rather than
 * features:
 *
 * 1. **Normalization agrees with the SQL, byte for byte.** `_find_or_create_customer`
 *    and this module both write `customer_contacts.value`, through the inquiry
 *    RPCs and through the intake forms respectively. If they disagree for any
 *    input, the same person typing the same number on two paths becomes two
 *    customers — the exact fork D7 and `uq_customer_contact_kind_value` exist to
 *    make impossible. The phone half is asserted against the SHARED fixture
 *    `packages/core-sdk/src/__fixtures__/msisdn.json`, which
 *    `sql-core.db.test.ts` asserts from the Postgres side, so the two suites
 *    together are the parity proof.
 * 2. **A supplied key that does not normalize raises.** The module this replaces
 *    dropped it and returned `null`, so a mistyped number silently produced an
 *    unidentified customer (`workflow_diagnosis.md` §6.5).
 *
 * Scope resolution (`canReachCustomer`) is tested here too, against a stubbed
 * reader, because "a customer has no city of its own" is this phase's one real
 * authorization decision and it is pure once the facts are loaded.
 *
 * `domain/customers.ts` imports the Prisma client, which is a no-op proxy
 * without `DATABASE_URL` (`packages/database/src/client.ts`), so importing it in
 * a unit test is safe. The reads below stub the reader anyway rather than relying
 * on that.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { normalizeEthiopianPhone } from '@Gezalink/core-sdk';
import {
  CONTACT_KINDS,
  canReachCustomer,
  customerFacts,
  normalizeContactValue,
  requireContactValue,
  type CustomerFacts,
} from '../domain/customers';
import type { Actor } from '../domain/permissions';

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

interface MsisdnFixture {
  cases: Array<{ input: string | null; expected: string | null }>;
}

function msisdnFixture(): MsisdnFixture {
  const path = join(__dirname, '..', '..', '..', 'core-sdk', 'src', '__fixtures__', 'msisdn.json');
  return JSON.parse(readFileSync(path, 'utf8')) as MsisdnFixture;
}

describe('normalizeContactValue', () => {
  it('phone: agrees with core-sdk (and therefore with SQL _normalize_phone) on every shared case', () => {
    const { cases } = msisdnFixture();
    expect(cases.length).toBeGreaterThan(10);
    for (const c of cases) {
      const where = `input ${JSON.stringify(c.input)}`;
      expect(normalizeContactValue('phone', c.input), where).toBe(c.expected);
      // …and the module really is routing through the declared reference
      // implementation rather than reproducing it.
      expect(normalizeContactValue('phone', c.input), where).toBe(normalizeEthiopianPhone(c.input));
    }
  });

  it('phone: rejects what ck_phone_normalized would reject', () => {
    // Non-Ethiopian numbers are the ones `public/auth-core.ts#normalizePhone`
    // accepts and the CHECK constraint does not — which is why this module uses
    // core-sdk's Ethiopian normalizer and not that one.
    expect(normalizeContactValue('phone', '+14155550123')).toBeNull();
    expect(normalizeContactValue('phone', '')).toBeNull();
    expect(normalizeContactValue('phone', 'not a phone')).toBeNull();
    expect(normalizeContactValue('phone', '+2519123')).toBeNull();
  });

  it('email: lowercases, strips SPACES ONLY, and demands a shape', () => {
    expect(normalizeContactValue('email', '  Abebe@Example.COM ')).toBe('abebe@example.com');
    expect(normalizeContactValue('email', 'abebe@example.com')).toBe('abebe@example.com');
    // `btrim(x)` in `_find_or_create_customer` strips spaces, not tabs. JS
    // `.trim()` would strip the tab, accept this, and store a key the SQL path
    // could never produce — so it must be rejected here too.
    expect(normalizeContactValue('email', '\tabebe@example.com')).toBeNull();
    expect(normalizeContactValue('email', 'abebe@example')).toBeNull();
    expect(normalizeContactValue('email', 'abebe')).toBeNull();
    expect(normalizeContactValue('email', 'a b@example.com')).toBeNull();
  });

  it('telegram: drops leading @, lowercases, 2–64 of [a-z0-9_]', () => {
    expect(normalizeContactValue('telegram', '@@Abebe_K')).toBe('abebe_k');
    expect(normalizeContactValue('telegram', ' abebe ')).toBe('abebe');
    expect(normalizeContactValue('telegram', 'a')).toBeNull();
    expect(normalizeContactValue('telegram', 'abebe-k')).toBeNull();
    expect(normalizeContactValue('telegram', `${'a'.repeat(65)}`)).toBeNull();
    // Exactly the SQL's bounds, not Telegram's own 5–32 rule the old
    // `customer-identity-keys.ts` used: the constraint that matters is the one
    // the database enforces.
    expect(normalizeContactValue('telegram', 'ab')).toBe('ab');
    expect(normalizeContactValue('telegram', 'a'.repeat(64))).toBe('a'.repeat(64));
  });

  it('null and undefined are not keys', () => {
    for (const kind of CONTACT_KINDS) {
      expect(normalizeContactValue(kind, null)).toBeNull();
      expect(normalizeContactValue(kind, undefined)).toBeNull();
    }
  });
});

describe('requireContactValue', () => {
  it('raises the SQL code rather than dropping the key', () => {
    expect(() => requireContactValue('phone', '0911')).toThrowError('invalid_phone');
    expect(() => requireContactValue('email', 'abebe')).toThrowError('invalid_email');
    expect(() => requireContactValue('telegram', 'a')).toThrowError('invalid_telegram');
  });

  it('returns the stored form on success', () => {
    expect(requireContactValue('phone', '0911639555')).toBe('+251911639555');
    expect(requireContactValue('email', 'A@B.CO')).toBe('a@b.co');
    expect(requireContactValue('telegram', '@Abebe')).toBe('abebe');
  });
});

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

const CITY_A = '11111111-1111-1111-1111-111111111111';
const CITY_B = '22222222-2222-2222-2222-222222222222';
const SUB_A = '33333333-3333-3333-3333-333333333333';
const ADVISOR = '44444444-4444-4444-4444-444444444444';
const OTHER_ADVISOR = '55555555-5555-5555-5555-555555555555';
const AGENT = '66666666-6666-6666-6666-666666666666';
const CUSTOMER_PROFILE = '77777777-7777-7777-7777-777777777777';

function actor(over: Partial<Actor> & Pick<Actor, 'id' | 'role'>): Actor {
  return { assignmentStatus: 'active', ...over };
}

function facts(over: Partial<CustomerFacts> = {}): CustomerFacts {
  return {
    id: 'c1',
    profileId: null,
    status: 'active',
    mergedIntoId: null,
    createdById: null,
    places: [{ cityId: CITY_A, subCityId: SUB_A }],
    advisorIds: [],
    ...over,
  };
}

describe('canReachCustomer', () => {
  const intakeA = actor({ id: AGENT, role: 'intake_agent', cityIds: [CITY_A] });
  const intakeB = actor({ id: AGENT, role: 'intake_agent', cityIds: [CITY_B] });

  it('an intake agent reaches a customer with work in their city, and not one without', () => {
    expect(canReachCustomer(intakeA, 'customer.read', facts())).toBe(true);
    expect(canReachCustomer(intakeB, 'customer.read', facts())).toBe(false);
  });

  it('ANY of the customer’s places grants — cross-city history is not a lockout', () => {
    // The point of evaluating per place: a customer who called about Addis last
    // month and Adama today is one record, and the Adama agent can work them.
    const spanning = facts({ places: [{ cityId: CITY_B, subCityId: null }, { cityId: CITY_A, subCityId: SUB_A }] });
    expect(canReachCustomer(intakeA, 'customer.read', spanning)).toBe(true);
    expect(canReachCustomer(intakeB, 'customer.read', spanning)).toBe(true);
  });

  it('the owning advisor reaches them wherever the work is; another advisor does not', () => {
    const owned = facts({ advisorIds: [ADVISOR] });
    const advisor = actor({ id: ADVISOR, role: 'advisor', cityIds: [CITY_B], subCityIds: [] });
    const stranger = actor({ id: OTHER_ADVISOR, role: 'advisor', cityIds: [CITY_A], subCityIds: [SUB_A] });
    expect(canReachCustomer(advisor, 'customer.read', owned)).toBe(true);
    // `customer.read`'s advisor cell is ownership, not geography: being in the
    // listing's city is not a grant on the customer.
    expect(canReachCustomer(stranger, 'customer.read', owned)).toBe(false);
  });

  it('the customer themselves reads their own record', () => {
    const self = actor({ id: CUSTOMER_PROFILE, role: 'tenant' });
    expect(canReachCustomer(self, 'customer.read', facts({ profileId: CUSTOMER_PROFILE }))).toBe(true);
    expect(canReachCustomer(self, 'customer.read', facts())).toBe(false);
    // …and may not change anybody's status, which is the city admin's row.
    expect(canReachCustomer(self, 'customer.set_status', facts({ profileId: CUSTOMER_PROFILE }))).toBe(false);
  });

  it('a placeless customer is reachable only by whoever captured them', () => {
    const unfiled = facts({ places: [] });
    expect(canReachCustomer(intakeA, 'customer.update', unfiled)).toBe(false);
    expect(canReachCustomer(intakeA, 'customer.update', facts({ places: [], createdById: AGENT }))).toBe(true);
    // Narrow on purpose: it is one actor, not one city. A second agent in the
    // same city still waits for the requirement that files the city.
    const colleague = actor({ id: 'other-agent', role: 'intake_agent', cityIds: [CITY_A] });
    expect(canReachCustomer(colleague, 'customer.update', facts({ places: [], createdById: AGENT }))).toBe(false);
  });

  it('the creator fallback does NOT apply once the customer has a place', () => {
    // Otherwise it would quietly become "whoever typed the name keeps access
    // forever", outside the city scope the matrix grants.
    const filed = facts({ places: [{ cityId: CITY_B, subCityId: null }], createdById: AGENT });
    expect(canReachCustomer(intakeA, 'customer.update', filed)).toBe(false);
  });

  it('set_status and merge stay the city admin’s, not intake’s', () => {
    const cityAdmin = actor({ id: 'ca', role: 'city_admin', cityIds: [CITY_A] });
    const subCityAdmin = actor({ id: 'sa', role: 'subcity_admin', cityIds: [CITY_A], subCityIds: [SUB_A] });
    expect(canReachCustomer(cityAdmin, 'customer.set_status', facts())).toBe(true);
    expect(canReachCustomer(cityAdmin, 'customer.merge', facts())).toBe(true);
    expect(canReachCustomer(intakeA, 'customer.set_status', facts())).toBe(false);
    expect(canReachCustomer(intakeA, 'customer.merge', facts())).toBe(false);
    // §2.1 denies subcity_admin both rows, while granting it `customer.read`.
    expect(canReachCustomer(subCityAdmin, 'customer.read', facts())).toBe(true);
    expect(canReachCustomer(subCityAdmin, 'customer.merge', facts())).toBe(false);
  });

  it('a revoked actor reaches nothing; a blocked one keeps reads and loses writes', () => {
    const revoked = actor({ id: AGENT, role: 'intake_agent', cityIds: [CITY_A], assignmentStatus: 'revoked' });
    const blocked = actor({ id: AGENT, role: 'intake_agent', cityIds: [CITY_A], assignmentStatus: 'blocked' });
    expect(canReachCustomer(revoked, 'customer.read', facts())).toBe(false);
    expect(canReachCustomer(blocked, 'customer.read', facts())).toBe(true);
    expect(canReachCustomer(blocked, 'customer.update', facts())).toBe(false);
    // The creator fallback is not a way around assignment status either.
    expect(canReachCustomer(blocked, 'customer.update', facts({ places: [], createdById: AGENT }))).toBe(false);
  });

  it('super_admin is unscoped', () => {
    const su = actor({ id: 'su', role: 'super_admin' });
    expect(canReachCustomer(su, 'customer.read', facts({ places: [] }))).toBe(true);
    expect(canReachCustomer(su, 'customer.merge', facts({ places: [] }))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// customerFacts
// ---------------------------------------------------------------------------

describe('customerFacts', () => {
  const row = {
    id: 'c1',
    profile_id: null,
    status: 'active' as const,
    merged_into_id: null,
    created_by_id: AGENT,
    requirements: [
      { city_id: CITY_A, primary_sub_city_id: SUB_A, current_advisor_id: ADVISOR },
      { city_id: CITY_A, primary_sub_city_id: SUB_A, current_advisor_id: ADVISOR },
      { city_id: CITY_B, primary_sub_city_id: null, current_advisor_id: null },
    ],
    inquiries: [
      { listing: { sub_city_id: SUB_A, sub_city: { city_id: CITY_A } } },
      { listing: { sub_city_id: 'sub-b', sub_city: { city_id: CITY_B } } },
    ],
  };

  const reader = (value: unknown) =>
    ({ customer: { findUnique: async () => value } }) as unknown as Parameters<typeof customerFacts>[0];

  it('collects distinct places from requirements AND inquiry listings, de-duplicated', async () => {
    const f = await customerFacts(reader(row), 'c1');
    expect(f.places).toEqual([
      { cityId: CITY_A, subCityId: SUB_A },
      { cityId: CITY_B, subCityId: null },
      { cityId: CITY_B, subCityId: 'sub-b' },
    ]);
    // The inquiry leg is not decoration: between "the phone rang" and "a
    // requirement was filed" it is the only thing that says which city this is.
    expect(f.advisorIds).toEqual([ADVISOR, ADVISOR]);
    expect(f.createdById).toBe(AGENT);
  });

  it('raises customer_not_found rather than returning an empty shell', async () => {
    await expect(customerFacts(reader(null), 'c1')).rejects.toThrowError('customer_not_found');
  });
});
