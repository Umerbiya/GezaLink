/**
 * Oct-19 plan P2.3 step 2: every mutating export of the root-level admin modules is authorized by
 * the matrix, except the modules still on their inline role checks.
 *
 * Two parts:
 *   1. A source scan (in the style of `actions-permissions.test.ts`, widened from `actions/` to
 *      the root-level `'use server'` modules). A MIGRATED module's every mutating export must call
 *      one of the matrix entry points. A module not yet migrated is on `NOT_YET_MIGRATED`; that
 *      list may only shrink (its length is pinned), so the scan cannot rot into an excuse.
 *   2. Allow and deny cells for each admin row added by step 2 (`PERMISSION_MATRIX`, §2.7).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { can, type Action, type Actor, type ActorRole } from '../domain/permissions';

const SRC = join(__dirname, '..');

/** Modules whose mutating exports are fully on the matrix. */
const MIGRATED = ['finance.ts', 'payouts.ts', 'agreement-codes.ts', 'users.ts'];

/**
 * Not yet on the matrix; they keep `blockedWriteError()` (P2.3 step 1) and their inline role checks.
 * Migrate one module per change, in the plan's order, and delete it from this list.
 */
const NOT_YET_MIGRATED = [
  'agreements.ts', 'boost.ts', 'broker-applications.ts', 'brokers.ts', 'commission-rules.ts',
  'company-payment-accounts.ts', 'disputes.ts', 'documents.ts', 'geography.ts', 'leases.ts', 'ledger.ts',
  'listing-reports.ts', 'listings.ts', 'media.ts', 'reservations.ts', 'subcity-profile.ts',
  'system-config.ts', 'verifications.ts',
];

/** Reads and the reconcile preview, which writes nothing; same convention as write-guard.test.ts. */
const READ_PREFIX = /^(get|list|search|fetch|count|find|load|preview|check|verifyDocumentHash)/;
const NON_MUTATING = new Set(['reconcileBankStatement']);

const MATRIX_ENTRY = /\bauthorizeRole\(|\bassertCan\(|\bcan\(|\bcouldAct\(|\bensureCanWriteUsers\(|\bauthorizeCodeWrite\(/;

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
    expect(NOT_YET_MIGRATED.length).toBe(18);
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

const actor = (role: ActorRole, assignmentStatus: Actor['assignmentStatus'] = 'active'): Actor => ({
  id: `00000000-0000-0000-0000-${role.padEnd(12, '0').slice(0, 12)}`,
  role,
  assignmentStatus,
});

const ROLES: ActorRole[] = ['intake_agent', 'advisor', 'subcity_admin', 'city_admin', 'super_admin', 'city_finance', 'local_broker', 'tenant'];

/** action → the roles that may do it (every other role is denied). */
const ALLOWED: Partial<Record<Action, ActorRole[]>> = {
  'finance.verify': ['city_finance'],
  'finance.reject': ['city_finance'],
  'finance.settle': ['city_finance'],
  'finance.adjust': ['city_finance'],
  'payout.approve': ['city_finance', 'super_admin'],
  'payout.settle': ['city_finance'],
  'payout.reject': ['city_finance'],
  'variance.approve': ['city_admin', 'super_admin'],
  'deal.manual_override': ['super_admin'],
  'adjustment.decide': ['super_admin'],
  'user.manage': ['subcity_admin', 'city_admin', 'super_admin'],
};

describe('P2.3 step 2 rows: allow and deny', () => {
  for (const [action, allowed] of Object.entries(ALLOWED) as [Action, ActorRole[]][]) {
    describe(action, () => {
      for (const role of ROLES) {
        const should = allowed.includes(role);
        it(`${role}: ${should ? 'allowed' : 'denied'}`, () => {
          expect(can(actor(role), action)).toBe(should);
        });
      }
      it('a blocked actor is denied even in an allowed role (blocked = read-only)', () => {
        for (const role of allowed) {
          expect(can(actor(role, 'blocked'), action), role).toBe(false);
          expect(can(actor(role, 'revoked'), action), role).toBe(false);
        }
      });
    });
  }
});
