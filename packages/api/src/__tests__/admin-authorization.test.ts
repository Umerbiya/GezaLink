/**
 * Oct-19 plan P2.3 step 2, re-pointed at the v2 matrix in S1.6: every mutating export of the root-level
 * admin modules is authorized by the matrix, except the modules still on their inline role checks.
 *
 * Two parts:
 *   1. A source scan (widened from `actions/` — deleted in v2 S1.4 — to
 *      the root-level `'use server'` modules). A MIGRATED module's every mutating export must call
 *      one of the matrix entry points. A module not yet migrated is on `NOT_YET_MIGRATED`; that
 *      list may only shrink (its length is pinned), so the scan cannot rot into an excuse.
 *   2. The v1 call sites that survive until Stages 2 to 6, each mapped to its v2 key: who gets through, by v1
 *      role (the mapping `toV2Role()` makes real), and who is refused.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { actorFromProfile, can, couldAct, type Action, type Actor } from '../core/permissions';

const SRC = join(__dirname, '..');

/** Modules whose mutating exports are fully on the matrix. */
const MIGRATED = [
  'users.ts', 'boost.ts', 'company-payment-accounts.ts', 'listing-reports.ts',
  'system-config.ts', 'geography.ts', 'listings.ts', 'media.ts',
  'verifications.ts', 'documents.ts',
];

/**
 * Not yet on the matrix; they keep `blockedWriteError()` (P2.3 step 1) and their inline role checks.
 * Migrate one module per change, in the plan's order, and delete it from this list.
 */
const NOT_YET_MIGRATED: string[] = [];

/** Reads and the reconcile preview, which writes nothing; same convention as write-guard.test.ts. */
const READ_PREFIX = /^(get|list|search|fetch|count|find|load|preview|check|verifyDocumentHash)/;
const NON_MUTATING = new Set(['reconcileBankStatement', 'ensureListingActor']);

const MATRIX_ENTRY = /\bauthorize\w*\(|\bassertCan\(|\bcan\(|\bcouldAct\(|\bensureCanWriteUsers\(/;

function mutatingExports(file: string): { name: string; body: string }[] {
  const src = readFileSync(join(SRC, file), 'utf8');
  const out: { name: string; body: string }[] = [];
  for (const m of src.matchAll(/export async function (\w+)/g)) {
    const name = m[1]!;
    if (READ_PREFIX.test(name) || NON_MUTATING.has(name)) continue;
    const rest = src.slice(m.index! + m[0].length);
    const next = rest.search(/\nexport |\nasync function |\nfunction /);
    out.push({ name, body: next === -1 ? rest : rest.slice(0, next) });
  }
  return out;
}

describe('root-level admin modules are authorized by the matrix', () => {
  for (const file of MIGRATED) {
    it(`${file}: every mutating export reaches the matrix`, () => {
      const bare = mutatingExports(file).filter((e) => !MATRIX_ENTRY.test(e.body)).map((e) => e.name);
      expect(bare, `mutating exports in ${file} with no matrix call`).toEqual([]);
    });
  }

  it('the not-yet-migrated list only shrinks', () => {
    expect(NOT_YET_MIGRATED.length).toBe(0);
    for (const f of NOT_YET_MIGRATED) expect(MIGRATED).not.toContain(f);
  });

  it('the migrated and not-yet-migrated lists cover every guarded module (nothing slips through)', () => {
    const guarded = readFileSync(join(SRC, '__tests__', 'write-guard.test.ts'), 'utf8');
    const listed = [...guarded.matchAll(/'([\w-]+\.ts)'/g)].map((m) => m[1]!);
    const covered = new Set([...MIGRATED, ...NOT_YET_MIGRATED, 'notifications.ts']);
    for (const f of listed) {
      if (f === 'write-guard.ts') continue;
      expect(covered.has(f), `${f} is guarded but neither migrated nor on the allowlist`).toBe(true);
    }
  });
});

/** A v1 profile row, as `getMyProfile()` returns it, which is what the doors turn into an actor. */
const asV1 = (role: string, assignment_status = 'active'): Actor => actorFromProfile({ id: `id-${role}`, role, assignment_status });

const V1_ROLES = ['super_admin', 'city_admin', 'city_finance', 'subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant'];

/**
 * call site → v2 key → the v1 roles that may do it (every other v1 role is denied). The role-only rows
 * (`always` / `deny` cells), so `couldAct` and `can` agree and no resource is needed.
 */
const ROLE_ONLY: { site: string; action: Action; allowed: string[] }[] = [
  { site: 'boost.ts: package and bank-account configuration', action: 'catalog.manage', allowed: ['super_admin'] },
  { site: 'boost.ts: approveBoostRequest (confirms the receipt)', action: 'payment.confirm', allowed: ['super_admin', 'city_finance'] },
  { site: 'boost.ts: rejectBoostRequest', action: 'payment.reject', allowed: ['super_admin', 'city_finance'] },
  { site: 'company-payment-accounts.ts', action: 'bank_account.manage', allowed: ['super_admin'] },
  { site: 'geography.ts: cities and sub-cities', action: 'location.manage', allowed: ['super_admin'] },
  { site: 'system-config.ts, and reclassifyAllListings', action: 'settings.manage', allowed: ['super_admin'] },
  { site: 'listing-reports.ts: updateListingReportStatus', action: 'report.resolve', allowed: ['super_admin', 'city_admin'] },
  { site: 'listings.ts: approveListing', action: 'listing.approve', allowed: ['super_admin', 'city_admin'] },
  { site: 'listings.ts: rejectListing', action: 'listing.reject', allowed: ['super_admin', 'city_admin'] },
  { site: 'listings.ts: boostListing / unboostListing', action: 'entitlement.grant', allowed: ['super_admin', 'city_finance'] },
  { site: 'verifications.ts: approve / reject ownership and identity', action: 'verification.review', allowed: ['super_admin', 'city_admin'] },
  { site: 'users.ts: create, re-role, edit and delete accounts', action: 'staff.manage', allowed: ['super_admin'] },
];

describe('the surviving v1 call sites, on the v2 matrix', () => {
  for (const { site, action, allowed } of ROLE_ONLY) {
    describe(`${site} → ${action}`, () => {
      for (const role of V1_ROLES) {
        const should = allowed.includes(role);
        it(`${role}: ${should ? 'allowed' : 'denied'}`, () => {
          expect(can(asV1(role), action, { ownerId: 'someone-else', listingOwnerId: 'someone-else' })).toBe(should);
          expect(couldAct(asV1(role), action)).toBe(should);
        });
      }
      it('a blocked actor is denied even in an allowed role (blocked = read-only)', () => {
        for (const role of allowed) {
          expect(can(asV1(role, 'blocked'), action, { ownerId: 'someone-else', listingOwnerId: 'someone-else' }), role).toBe(false);
          expect(can(asV1(role, 'revoked'), action, { ownerId: 'someone-else', listingOwnerId: 'someone-else' }), role).toBe(false);
        }
      });
    });
  }

  describe('users.ts: deactivateUser / reactivateUser → user.suspend / user.reinstate', () => {
    it.each(['user.suspend', 'user.reinstate'] as Action[])('%s: a City Admin (moderator) on a plain user, a Super Admin on anyone, nobody else', (action) => {
      expect(can(asV1('city_admin'), action, { ownerId: 'x', targetRole: 'user' })).toBe(true);
      expect(can(asV1('city_admin'), action, { ownerId: 'x', targetRole: 'admin' })).toBe(false);
      expect(can(asV1('super_admin'), action, { ownerId: 'x', targetRole: 'moderator' })).toBe(true);
      for (const role of ['city_finance', 'subcity_admin', 'intake_agent', 'advisor', 'local_broker', 'tenant']) {
        expect(can(asV1(role), action, { ownerId: 'x', targetRole: 'user' }), role).toBe(false);
      }
    });
  });

  describe('listings.ts, media.ts, documents.ts: the lister’s own listing, and nobody else', () => {
    const own = { listingOwnerId: 'id-tenant' };
    const keys: Action[] = ['listing.update', 'listing.submit', 'listing.renew', 'listing.archive', 'listing.mark_rented_sold', 'listing.reopen'];
    it.each(keys)('%s: the responder is allowed, a stranger and every staff role are not', (action) => {
      expect(can(asV1('tenant'), action, own)).toBe(true);
      expect(can(asV1('local_broker', 'active'), action, { listingOwnerId: 'id-local_broker' })).toBe(true);
      expect(can(asV1('tenant'), action, { listingOwnerId: 'someone-else' })).toBe(false);
      for (const role of ['super_admin', 'city_admin', 'city_finance']) {
        expect(can(asV1(role), action, { listingOwnerId: `id-${role}` }), role).toBe(false);
        expect(can(asV1(role), action, own), role).toBe(false);
      }
    });
    it('listing.create: any active user, no staff role', () => {
      for (const role of ['tenant', 'local_broker', 'advisor', 'subcity_admin', 'intake_agent']) expect(can(asV1(role), 'listing.create'), role).toBe(true);
      for (const role of ['super_admin', 'city_admin', 'city_finance']) expect(can(asV1(role), 'listing.create'), role).toBe(false);
      expect(can(asV1('tenant', 'blocked'), 'listing.create')).toBe(false);
    });
    it('verification.submit: a user for their own profile only; staff never', () => {
      expect(can(asV1('tenant'), 'verification.submit', { ownerId: 'id-tenant' })).toBe(true);
      expect(can(asV1('tenant'), 'verification.submit', { ownerId: 'someone-else' })).toBe(false);
      expect(can(asV1('city_admin'), 'verification.submit', { ownerId: 'id-city_admin' })).toBe(false);
    });
  });
});
