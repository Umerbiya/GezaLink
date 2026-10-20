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

import { can, couldAct, type Action, type Actor, type ActorRole } from '../domain/permissions';

const SRC = join(__dirname, '..');

/** Modules whose mutating exports are fully on the matrix. */
const MIGRATED = [
  'finance.ts', 'payouts.ts', 'agreement-codes.ts', 'users.ts',
  'boost.ts', 'broker-applications.ts', 'brokers.ts', 'commission-rules.ts',
  'company-payment-accounts.ts', 'disputes.ts', 'listing-reports.ts', 'system-config.ts',
  'geography.ts', 'subcity-profile.ts', 'reservations.ts', 'listings.ts',
  'media.ts', 'verifications.ts', 'agreements.ts', 'ledger.ts',
  'documents.ts', 'leases.ts',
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
  // Batch 2 (role-only rows).
  'boost.configure': ['super_admin'],
  'boost.review': ['subcity_admin', 'city_admin', 'super_admin'],
  'broker_application.review': ['subcity_admin', 'city_admin', 'super_admin'],
  'broker.manage': ['subcity_admin', 'city_admin', 'super_admin'],
  'broker.set_tier': ['city_admin', 'super_admin'],
  'commission_rule.manage': ['super_admin'],
  'commission_rule.propose': ['city_admin'],
  'payment_account.manage': ['super_admin'],
  'geography.manage_city': ['super_admin'],
  'dispute.resolve': ['subcity_admin', 'city_admin', 'super_admin'],
  'listing_report.review': ['subcity_admin', 'city_admin', 'super_admin'],
  'system_config.edit': ['city_admin', 'super_admin'],
  'system_config.edit_financial': ['super_admin'],
  'listing.review': ['subcity_admin', 'city_admin', 'super_admin'],
  'listing.configure': ['city_admin', 'super_admin'],
  'listing.reclassify': ['super_admin'],
  'verification.review': ['subcity_admin', 'city_admin', 'super_admin'],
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

describe('P2.3 batch 2: relational rows', () => {
  const OWN = '00000000-0000-0000-0000-00000000own1';
  const asActor = (role: ActorRole, id = OWN): Actor => ({ id, role, assignmentStatus: 'active' });
  const mine = { listingResponderId: OWN };
  const theirs = { listingResponderId: 'someone-else' };

  describe.each(['listing.create', 'listing.close', 'listing.media'] as Action[])('%s', (action) => {
    it.each(['subcity_admin', 'city_admin', 'super_admin'] as ActorRole[])('%s: allowed on any listing', (role) => {
      expect(can(asActor(role), action, theirs)).toBe(true);
    });
    it('a broker is allowed on their own listing and denied on another\'s', () => {
      expect(can(asActor('local_broker'), action, mine)).toBe(true);
      expect(can(asActor('local_broker'), action, theirs)).toBe(false);
    });
    it.each(['tenant', 'advisor', 'intake_agent', 'city_finance'] as ActorRole[])(
      '%s: denied even on a listing they are the responder of (the portal never admitted them)',
      (role) => {
        expect(can(asActor(role), action, mine)).toBe(false);
      },
    );
  });

  describe('listing.edit', () => {
    it.each(['city_admin', 'super_admin'] as ActorRole[])('%s: allowed on any listing', (role) => {
      expect(can(asActor(role), 'listing.edit', theirs)).toBe(true);
    });
    it('a SubCity Admin only on their own listing', () => {
      expect(can(asActor('subcity_admin'), 'listing.edit', theirs)).toBe(false);
      expect(can(asActor('subcity_admin'), 'listing.edit', mine)).toBe(true);
    });
    it('a broker only on their own listing; a tenant owner never', () => {
      expect(can(asActor('local_broker'), 'listing.edit', mine)).toBe(true);
      expect(can(asActor('local_broker'), 'listing.edit', theirs)).toBe(false);
      expect(can(asActor('tenant'), 'listing.edit', mine)).toBe(false);
    });
  });

  describe('"own profile" rows', () => {
    it.each(['verification.upload_identity', 'subcity_profile.manage', 'commission.escalate'] as Action[])('%s: self yes, a stranger no', (action) => {
      expect(can(asActor('tenant'), action, { customerProfileId: OWN })).toBe(true);
      expect(can(asActor('tenant'), action, { customerProfileId: 'someone-else' })).toBe(false);
    });
    it('verification.upload_identity: staff may upload for anyone; subcity_profile.manage: City and Super Admin only', () => {
      for (const r of ['subcity_admin', 'city_admin', 'super_admin'] as ActorRole[]) {
        expect(can(asActor(r), 'verification.upload_identity', { customerProfileId: 'x' })).toBe(true);
      }
      expect(can(asActor('subcity_admin'), 'subcity_profile.manage', { customerProfileId: 'x' })).toBe(false);
      expect(can(asActor('city_admin'), 'subcity_profile.manage', { customerProfileId: 'x' })).toBe(true);
    });
  });

  describe('geography.manage_subcity', () => {
    const cityAdmin: Actor = { ...asActor('city_admin'), cityIds: ['city-1'] };
    it('a City Admin only inside their own city', () => {
      expect(can(cityAdmin, 'geography.manage_subcity', { cityId: 'city-1' })).toBe(true);
      expect(can(cityAdmin, 'geography.manage_subcity', { cityId: 'city-2' })).toBe(false);
      expect(can(cityAdmin, 'geography.manage_subcity', {})).toBe(false);
    });
    it('Super Admin anywhere; nobody else', () => {
      expect(can(asActor('super_admin'), 'geography.manage_subcity', { cityId: 'city-2' })).toBe(true);
      for (const r of ['subcity_admin', 'city_finance', 'advisor', 'tenant', 'local_broker'] as ActorRole[]) {
        expect(can(asActor(r), 'geography.manage_subcity', { cityId: 'city-1' })).toBe(false);
      }
    });
  });
});

describe('P2.3 final four decisions', () => {
  const OWN = '00000000-0000-0000-0000-00000000own1';
  const asActor = (role: ActorRole, extra: Partial<Actor> = {}): Actor => ({ id: OWN, role, assignmentStatus: 'active', ...extra });
  const STRANGER = 'someone-else';

  describe('lease.renew: the listing\'s closer, its owner or broker, City Admin, Super Admin', () => {
    it.each(['city_admin', 'super_admin'] as ActorRole[])('%s: allowed on any lease', (role) => {
      expect(can(asActor(role), 'lease.renew', { listingResponderId: STRANGER, designatedCloserId: STRANGER })).toBe(true);
    });
    it('a SubCity Admin only when they are the designated closer', () => {
      expect(can(asActor('subcity_admin'), 'lease.renew', { designatedCloserId: OWN })).toBe(true);
      expect(can(asActor('subcity_admin'), 'lease.renew', { designatedCloserId: STRANGER })).toBe(false);
      expect(can(asActor('subcity_admin'), 'lease.renew', {})).toBe(false);
    });
    it('the listing\'s owner or broker (the responder) is allowed; another broker is not', () => {
      expect(can(asActor('local_broker'), 'lease.renew', { listingResponderId: OWN })).toBe(true);
      expect(can(asActor('tenant'), 'lease.renew', { listingResponderId: OWN })).toBe(true);
      expect(can(asActor('local_broker'), 'lease.renew', { listingResponderId: STRANGER })).toBe(false);
    });
    it.each(['advisor', 'intake_agent', 'city_finance', 'tenant', 'local_broker'] as ActorRole[])(
      '%s with no relationship to the listing: denied',
      (role) => {
        expect(can(asActor(role), 'lease.renew', { listingResponderId: STRANGER, designatedCloserId: STRANGER })).toBe(false);
        expect(can(asActor(role), 'lease.renew', {})).toBe(false);
      },
    );
    it('an advisor is denied even as the designated closer (the advisor never closes)', () => {
      expect(can(asActor('advisor'), 'lease.renew', { designatedCloserId: OWN })).toBe(false);
    });
    it('a blocked actor is denied in an allowed role', () => {
      expect(can({ ...asActor('city_admin'), assignmentStatus: 'blocked' }, 'lease.renew', {})).toBe(false);
    });
  });

  describe('document.upload: own listings, or a SubCity / City / Super Admin', () => {
    it.each(['subcity_admin', 'city_admin', 'super_admin'] as ActorRole[])('%s: allowed on any listing', (role) => {
      expect(can(asActor(role), 'document.upload', { listingResponderId: STRANGER })).toBe(true);
    });
    it.each(['local_broker', 'tenant'] as ActorRole[])('%s: allowed on their own listing only', (role) => {
      expect(can(asActor(role), 'document.upload', { listingResponderId: OWN })).toBe(true);
      expect(can(asActor(role), 'document.upload', { listingResponderId: STRANGER })).toBe(false);
      expect(can(asActor(role), 'document.upload', {})).toBe(false);
    });
    it.each(['advisor', 'intake_agent', 'city_finance'] as ActorRole[])('%s: denied on another\'s listing', (role) => {
      expect(can(asActor(role), 'document.upload', { listingResponderId: STRANGER })).toBe(false);
    });
  });

  describe('uploadDealDocument follows deal.close: closers, Premium Brokers and admins; never a standard broker', () => {
    it.each(['subcity_admin', 'city_admin', 'super_admin'] as ActorRole[])('%s: could close', (role) => {
      expect(couldAct(asActor(role), 'deal.close')).toBe(true);
    });
    it('a Premium Broker could close; a standard-tier broker could not', () => {
      expect(couldAct(asActor('local_broker', { isPremiumBroker: true }), 'deal.close')).toBe(true);
      expect(couldAct(asActor('local_broker', { isPremiumBroker: false }), 'deal.close')).toBe(false);
      expect(couldAct(asActor('local_broker'), 'deal.close')).toBe(false);
    });
    it.each(['advisor', 'intake_agent', 'city_finance', 'tenant'] as ActorRole[])('%s: denied', (role) => {
      expect(couldAct(asActor(role), 'deal.close')).toBe(false);
    });
  });

  describe('reservation.extend: City Admin is authorized (workflow.md updated)', () => {
    it('intake agent, SubCity Admin, City Admin and Super Admin could extend', () => {
      for (const r of ['intake_agent', 'subcity_admin', 'city_admin', 'super_admin'] as ActorRole[]) {
        expect(couldAct(asActor(r), 'reservation.extend'), r).toBe(true);
      }
    });
    it('a City Admin is scoped to their own city', () => {
      const ca = asActor('city_admin', { cityIds: ['city-1'] });
      expect(can(ca, 'reservation.extend', { cityId: 'city-1' })).toBe(true);
      expect(can(ca, 'reservation.extend', { cityId: 'city-2' })).toBe(false);
    });
    it.each(['advisor', 'city_finance', 'local_broker', 'tenant'] as ActorRole[])('%s: denied', (role) => {
      expect(couldAct(asActor(role), 'reservation.extend')).toBe(false);
    });
  });

  describe('dispute.raise (P4.7): who could ever raise a deal / payout dispute', () => {
    it('super admin anywhere; City Admin and City Finance in their own city only', () => {
      expect(can(asActor('super_admin'), 'dispute.raise')).toBe(true);
      for (const r of ['city_admin', 'city_finance'] as ActorRole[]) {
        const a = asActor(r, { cityIds: ['city-1'] });
        expect(can(a, 'dispute.raise', { cityId: 'city-1' }), r).toBe(true);
        expect(can(a, 'dispute.raise', { cityId: 'city-2' }), r).toBe(false);
        expect(couldAct(asActor(r), 'dispute.raise'), r).toBe(true);
      }
    });
    it.each(['intake_agent', 'advisor', 'subcity_admin', 'tenant'] as ActorRole[])('%s: denied', (role) => {
      expect(couldAct(asActor(role), 'dispute.raise')).toBe(false);
    });
    it('a blocked staff member cannot raise', () => {
      expect(can(asActor('super_admin', { assignmentStatus: 'blocked' }), 'dispute.raise')).toBe(false);
    });
  });
});
