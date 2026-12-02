/**
 * "Blocked = read-only" for the pre-matrix admin modules
 * (`docs/oct_19/audit.md` H1/F5, `docs/oct_19/implementation_plan.md` P2.3 step 1).
 *
 * Three layers:
 *   1. `blockedWriteError()` itself.
 *   2. Behaviour: a suspended moderator cannot approve or remove a listing, and the
 *      refusal happens before any database access.
 *   3. A source scan, in the style of `actions-permissions.test.ts`: every
 *      exported function in the guarded modules either starts with the guard or
 *      is on the explicit read-only / self-service list below. A new mutating
 *      export that forgets the guard fails this test.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Status = 'active' | 'suspended' | 'deleted';
const profileState: { actor: null | { id: string; role: string; full_name: string; status: Status } } = {
  actor: null,
};

vi.mock('../profile', () => ({
  getMyProfile: vi.fn(async () => ({ data: profileState.actor, error: null })),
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
  return { prisma: explode, default: explode, Prisma: {}, ProfileStatus: { active: 'active' } };
});
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const staffActor = (status: Status) => ({
  id: '00000000-0000-0000-0000-0000000000f1',
  role: 'moderator',
  full_name: 'Moderator Person',
  status,
});

describe('blockedWriteError', () => {
  beforeEach(() => {
    profileState.actor = null;
  });

  it('passes an active actor', async () => {
    profileState.actor = staffActor('active');
    const { blockedWriteError } = await import('../write-guard');
    expect(await blockedWriteError()).toBeNull();
  });

  it.each(['suspended', 'deleted'] as const)('refuses a %s actor with ASSIGNMENT_BLOCKED (403)', async (status) => {
    profileState.actor = staffActor(status);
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

describe('a suspended staff member cannot triage reports', () => {
  // Importing the module pulls in most of the package; under a parallel turbo run
  // that can exceed the default 10s hook budget.
  beforeAll(async () => {
    await import('../listing-reports');
  }, 30_000);
  beforeEach(() => {
    profileState.actor = staffActor('suspended');
    dbTrap.armed = true;
    return () => {
      dbTrap.armed = false;
    };
  });

  const ID = '00000000-0000-0000-0000-0000000000b1';

  it('updateListingReportStatus is refused before any database access', async () => {
    const { updateListingReportStatus } = await import('../listing-reports');
    const res = await updateListingReportStatus(ID, 'dismissed');
    expect(res.error?.code).toBe('ASSIGNMENT_BLOCKED');
  });

  // S3.3: the listing decisions (approve, reject, remove) moved to `modules/listings`, whose suspended-staff refusal is the matrix's
  // `account_suspended` on a write key: `moderation.db.test.ts` ("a suspended moderator").
});

// ── Source scan ──────────────────────────────────────────────────────────────

const GUARDED_MODULES = [
  'geography.ts', 'listing-reports.ts', 'listings.ts', 'media.ts', 'notifications.ts',
  'system-config.ts', 'users.ts', 'verifications.ts',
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

const READ_PREFIX = /^(get|list|search|fetch|count|find|load|preview|check)/;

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
        if (!/const blocked = await blockedWriteError\(\);\s*\n\s*if \(blocked\) return blocked;|const auth = await authorize\w*\(/.test(body)) {
          missing.push(name);
        }
      }
      expect(missing, `mutating exports without blockedWriteError() in ${file}`).toEqual([]);
    });
  }
});
