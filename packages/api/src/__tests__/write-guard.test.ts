/**
 * "Blocked = read-only" for the pre-matrix admin modules
 * (`docs/oct_19/audit.md` H1/F5, `docs/oct_19/implementation_plan.md` P2.3 step 1).
 *
 * Three layers:
 *   1. `blockedWriteError()` itself.
 *   2. Behaviour: a blocked City Finance cannot verify a deal or settle a payout,
 *      and the refusal happens before any database access.
 *   3. A source scan, in the style of `actions-permissions.test.ts`: every
 *      exported function in the guarded modules either starts with the guard or
 *      is on the explicit read-only / self-service list below. A new mutating
 *      export that forgets the guard fails this test.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Status = 'active' | 'blocked' | 'revoked';
const profileState: { actor: null | { id: string; role: string; full_name: string; assignment_status: Status } } = {
  actor: null,
};

vi.mock('../profile', () => ({
  getMyProfile: vi.fn(async () => ({ data: profileState.actor, error: null })),
  getMySubCityName: vi.fn(async () => null),
}));

// Any database access in the behavioural tests is a failure: the guard must
// refuse before the action reads or writes anything. The trap is armed only
// after the modules are loaded, because importing them builds the Better Auth
// instance, which reads Prisma's data model at module init.
const dbTrap = vi.hoisted(() => ({ armed: false }));
vi.mock('@Gezalink/database', () => {
  const explode = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then' || !dbTrap.armed) return undefined;
        throw new Error(`database touched: prisma.${String(prop)}`);
      },
    },
  );
  return { prisma: explode, default: explode, Prisma: {}, AssignmentStatus: { active: 'active' } };
});
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const financeActor = (assignment_status: Status) => ({
  id: '00000000-0000-0000-0000-0000000000f1',
  role: 'city_finance',
  full_name: 'Finance Person',
  assignment_status,
});

describe('blockedWriteError', () => {
  beforeEach(() => {
    profileState.actor = null;
  });

  it('passes an active actor', async () => {
    profileState.actor = financeActor('active');
    const { blockedWriteError } = await import('../write-guard');
    expect(await blockedWriteError()).toBeNull();
  });

  it.each(['blocked', 'revoked'] as const)('refuses a %s actor with ASSIGNMENT_BLOCKED (403)', async (status) => {
    profileState.actor = financeActor(status);
    const { blockedWriteError } = await import('../write-guard');
    const res = await blockedWriteError();
    expect(res?.data).toBeNull();
    expect(res?.error?.code).toBe('ASSIGNMENT_BLOCKED');
    expect(res?.error?.status).toBe(403);
  });

  it('leaves a signed-out caller to the action’s own UNAUTHORIZED handling', async () => {
    const { blockedWriteError } = await import('../write-guard');
    expect(await blockedWriteError()).toBeNull();
  });
});

describe('blocked City Finance cannot move money', () => {
  // Importing these pulls in most of the package (and builds the auth instance);
  // under a parallel turbo run that can exceed the default 10s hook budget.
  beforeAll(async () => {
    await import('../finance');
    await import('../payouts');
  }, 30_000);
  beforeEach(() => {
    profileState.actor = financeActor('blocked');
    dbTrap.armed = true;
    return () => {
      dbTrap.armed = false;
    };
  });

  it('verifyDeal is refused before any database access', async () => {
    const { verifyDeal } = await import('../finance');
    const res = await verifyDeal('00000000-0000-0000-0000-0000000000d1');
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });

  it('confirmCommissionPaid is refused before any database access', async () => {
    const { confirmCommissionPaid } = await import('../finance');
    const res = await confirmCommissionPaid('00000000-0000-0000-0000-0000000000p1');
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });

  it('settlePayout is refused before any database access', async () => {
    const { settlePayout } = await import('../payouts');
    const res = await settlePayout('00000000-0000-0000-0000-0000000000p2', 'BANK-REF-1');
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });
});

// ── Source scan ──────────────────────────────────────────────────────────────

const GUARDED_MODULES = [
  'agreement-codes.ts', 'agreements.ts', 'boost.ts', 'broker-applications.ts', 'brokers.ts',
  'commission-rules.ts', 'company-payment-accounts.ts', 'disputes.ts', 'documents.ts', 'finance.ts',
  'geography.ts', 'leases.ts', 'ledger.ts', 'listing-reports.ts', 'listings.ts', 'media.ts',
  'notifications.ts', 'payouts.ts', 'reservations.ts', 'subcity-profile.ts', 'system-config.ts',
  'users.ts', 'verifications.ts',
];

/**
 * Exports in the guarded modules that are allowed to run for a blocked actor:
 * reads, and internal helpers with no session (crons call the notification
 * dispatchers). Adding a name here is a decision. A write belongs in the
 * guarded set instead.
 */
const UNGUARDED_ALLOWED = new Set([
  // notifications.ts: internal dispatch used by crons and other actions, plus
  // a user's own read-state on their own notifications.
  'dispatchNotification', 'dispatchMultiChannel', 'notifyInApp',
  'markInAppNotificationsRead', 'markSingleRead',
  // listings.ts: the shared actor resolver, not an action.
  'ensureListingActor',
]);

const READ_PREFIX = /^(get|list|search|fetch|count|find|load|preview|check|verifyDocumentHash)/;

describe('every mutating export in the guarded modules starts with blockedWriteError() or authorizeRole()', () => {
  const srcDir = join(__dirname, '..');
  for (const file of GUARDED_MODULES) {
    it(file, () => {
      const src = readFileSync(join(srcDir, file), 'utf8');
      const missing: string[] = [];
      for (const m of src.matchAll(/export async function (\w+)/g)) {
        const name = m[1]!;
        if (READ_PREFIX.test(name) || UNGUARDED_ALLOWED.has(name)) continue;
        // The guard must appear before the next top-level declaration.
        const rest = src.slice(m.index! + m[0].length);
        const nextDecl = rest.search(/\nexport |\nasync function |\nfunction /);
        const body = nextDecl === -1 ? rest : rest.slice(0, nextDecl);
        // P2.3 step 2: a module moved onto the matrix starts with authorizeRole(), which enforces the same rule.
        if (!/const blocked = await blockedWriteError\(\);\s*\n\s*if \(blocked\) return blocked;|const auth = await authorizeRole\(/.test(body)) {
          missing.push(name);
        }
      }
      expect(missing, `mutating exports without blockedWriteError() in ${file}`).toEqual([]);
    });
  }
});
