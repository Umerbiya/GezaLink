/**
 * Oct-19 plan P2.3 step 2, re-pointed at the v2 matrix in S1.6: every mutating export of the root-level
 * admin modules is authorized by the matrix, except the modules still on their inline role checks.
 *
 * Two parts:
 *   1. A source scan (widened from `actions/` — deleted in v2 S1.4 — to
 *      the root-level `'use server'` modules). A MIGRATED module's every mutating export must call
 *      one of the matrix entry points. A module not yet migrated is on `NOT_YET_MIGRATED`; that
 *      list may only shrink (its length is pinned), so the scan cannot rot into an excuse.
 *   2. The root-level call sites that survive until Stages 3 to 6, each mapped to its v2 key: who gets through, by v2
 *      role, and who is refused.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { actorFromProfile, can, couldAct, type Action, type Actor } from '../core/permissions';

const SRC = join(__dirname, '..');

/** Modules whose mutating exports are fully on the matrix. */
// S6.2: `users.ts` was deleted and `role-assignment.ts` is a thin wrapper over `modules/identity/users-admin.ts#setUserStatus`, whose
// matrix checks and refusals `users-admin.db.test.ts` runs; it is no longer scanned here.
const MIGRATED = [
  'listing-reports.ts',
  'geography.ts', 'listings.ts', 'media.ts',
];

/**
 * Not yet on the matrix; they keep `blockedWriteError()` (P2.3 step 1) and their inline role checks.
 * Migrate one module per change, in the plan's order, and delete it from this list.
 */
const NOT_YET_MIGRATED: string[] = [];

/** Reads and the reconcile preview, which writes nothing; same convention as write-guard.test.ts. */
const READ_PREFIX = /^(get|list|search|fetch|count|find|load|preview|check)/;
const NON_MUTATING = new Set(['ensureListingActor']);

const MATRIX_ENTRY = /\bauthorize\w*\(|\bassertCan\(|\bcan\(|\bcouldAct\(|\bensureCanWriteUsers\(|\bsetStatus\(|\bsuspendUser\(|\breinstateUser\(|\breview\(/;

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

/** A profile row as `getMyProfile()` returns it, which is what the doors turn into an actor. */
const as = (role: string, status = 'active'): Actor => actorFromProfile({ id: `id-${role}`, role, status });

const ROLES = ['admin', 'moderator', 'finance', 'user'];

/**
 * call site → v2 key → the roles that may do it (every other role is denied). The role-only rows
 * (`always` / `deny` cells), so `couldAct` and `can` agree and no resource is needed.
 */
const ROLE_ONLY: { site: string; action: Action; allowed: string[] }[] = [
  { site: 'geography.ts: cities and sub-cities', action: 'location.manage', allowed: ['admin'] },
  // S6.1: the settings editor and the flag console (`modules/admin/{settings,flag-admin}.ts`); their service tests are `console.db.test.ts`.
  { site: 'modules/admin/settings.ts: the settings editor', action: 'settings.manage', allowed: ['admin'] },
  { site: 'modules/admin/flag-admin.ts: the flag console', action: 'feature_flag.manage', allowed: ['admin'] },
  { site: 'listing-reports.ts: updateListingReportStatus', action: 'report.resolve', allowed: ['admin', 'moderator'] },
  { site: 'modules/identity/staff.ts: the staff console, and removing access', action: 'staff.manage', allowed: ['admin'] },
];

describe('the surviving root-level call sites, on the v2 matrix', () => {
  for (const { site, action, allowed } of ROLE_ONLY) {
    describe(`${site} → ${action}`, () => {
      for (const role of ROLES) {
        const should = allowed.includes(role);
        it(`${role}: ${should ? 'allowed' : 'denied'}`, () => {
          expect(can(as(role), action, { ownerId: 'someone-else', listingOwnerId: 'someone-else' })).toBe(should);
          expect(couldAct(as(role), action)).toBe(should);
        });
      }
      it('a suspended or deleted actor is denied even in an allowed role (suspended = read-only)', () => {
        for (const role of allowed) {
          expect(can(as(role, 'suspended'), action, { ownerId: 'someone-else', listingOwnerId: 'someone-else' }), role).toBe(false);
          expect(can(as(role, 'deleted'), action, { ownerId: 'someone-else', listingOwnerId: 'someone-else' }), role).toBe(false);
        }
      });
    });
  }

  describe('modules/identity/users-admin.ts#setUserStatus (via role-assignment.ts): suspendUser / reinstateUser → user.suspend / user.reinstate', () => {
    it.each(['user.suspend', 'user.reinstate'] as Action[])('%s: a moderator on a plain user, an admin on anyone, nobody else', (action) => {
      expect(can(as('moderator'), action, { ownerId: 'x', targetRole: 'user' })).toBe(true);
      expect(can(as('moderator'), action, { ownerId: 'x', targetRole: 'admin' })).toBe(false);
      expect(can(as('admin'), action, { ownerId: 'x', targetRole: 'moderator' })).toBe(true);
      for (const role of ['finance', 'user']) {
        expect(can(as(role), action, { ownerId: 'x', targetRole: 'user' }), role).toBe(false);
      }
    });
    it('nobody acts on their own account (separation of duties)', () => {
      expect(can(as('admin'), 'user.suspend', { ownerId: 'id-admin', targetRole: 'admin' })).toBe(false);
    });
  });

  describe('listings.ts, media.ts: the lister’s own listing, and nobody else', () => {
    const own = { listingOwnerId: 'id-user' };
    const keys: Action[] = ['listing.update', 'listing.submit', 'listing.renew', 'listing.archive', 'listing.mark_rented_sold', 'listing.reopen'];
    it.each(keys)('%s: the lister is allowed, a stranger and every staff role are not', (action) => {
      expect(can(as('user'), action, own)).toBe(true);
      expect(can(as('user'), action, { listingOwnerId: 'someone-else' })).toBe(false);
      for (const role of ['admin', 'moderator', 'finance']) {
        expect(can(as(role), action, { listingOwnerId: `id-${role}` }), role).toBe(false);
        expect(can(as(role), action, own), role).toBe(false);
      }
    });
    it('listing.create: an active user, no staff role, not a suspended user', () => {
      expect(can(as('user'), 'listing.create')).toBe(true);
      for (const role of ['admin', 'moderator', 'finance']) expect(can(as(role), 'listing.create'), role).toBe(false);
      expect(can(as('user', 'suspended'), 'listing.create')).toBe(false);
    });
    it('verification.submit: a user for their own profile only; staff never', () => {
      expect(can(as('user'), 'verification.submit', { ownerId: 'id-user' })).toBe(true);
      expect(can(as('user'), 'verification.submit', { ownerId: 'someone-else' })).toBe(false);
      expect(can(as('moderator'), 'verification.submit', { ownerId: 'id-moderator' })).toBe(false);
    });
  });
});
