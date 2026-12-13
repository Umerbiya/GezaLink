/**
 * dec-13 R2.4 (AUD-011): the session-only member actions honour `profiles.status` and `deleted_at`.
 * suspended → every write refused (`account_suspended`), every read allowed; deleted → everything refused (`account_deleted`);
 * active → unchanged. Notifications: reading, marking read and deleting stay open to a suspended account (own UI state).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  session: { user: { id: 'me' } } as { user?: { id: string } },
  profile: null as null | { id: string; role: string; status: string; deleted_at: Date | null },
}));

const db = vi.hoisted(() => {
  const m = () => vi.fn().mockResolvedValue(null);
  return {
    profile: { findUnique: vi.fn(), update: m() },
    userFavorite: { findUnique: m(), findMany: vi.fn().mockResolvedValue([]), create: m(), delete: m(), upsert: m() },
    listing: { findMany: vi.fn().mockResolvedValue([{ id: 'l1' }]) },
    savedSearch: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue({ filters: {} }), create: m(), deleteMany: m(), updateMany: m() },
    recentlyViewed: { findMany: vi.fn().mockResolvedValue([]), upsert: m() },
    inAppNotification: { updateMany: m(), deleteMany: m(), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(3) },
    $queryRaw: vi.fn().mockResolvedValue([{ b: [] }]),
  };
});

vi.mock('@Gezalink/database', () => ({ prisma: db, Prisma: {} }));
vi.mock('../auth', () => ({ getServerSession: async () => ({ data: h.session, error: null }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { toggleFavorite, syncGuestFavorites, getUserFavorites } = await import('../public/favorites');
const ss = await import('../public/saved-searches');
const rv = await import('../public/recently-viewed');
const nt = await import('../public/notifications');
const ma = await import('../public/member-account');

const set = (status: string, deleted_at: Date | null = null, role = 'user') => {
  h.profile = { id: 'me', role, status, deleted_at };
};

beforeEach(() => {
  for (const t of [db.profile, db.userFavorite, db.savedSearch, db.recentlyViewed, db.inAppNotification]) for (const f of Object.values(t)) (f as ReturnType<typeof vi.fn>).mockClear();
  h.session = { user: { id: 'me' } };
  set('active');
  db.profile.findUnique.mockImplementation(async () => (h.profile ? { ...h.profile } : null));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

type Call = [string, () => Promise<unknown>];
const writes: Call[] = [
  ['toggleFavorite', () => toggleFavorite('l1')],
  ['syncGuestFavorites', () => syncGuestFavorites(['l1'])],
  ['syncGuestSavedSearches', () => ss.syncGuestSavedSearches([{ name: 'a', filters: {} }])],
  ['createSavedSearch', () => ss.createSavedSearch({ name: 'a', filters: {} })],
  ['deleteSavedSearch', () => ss.deleteSavedSearch('s1')],
  ['setSavedSearchAlert', () => ss.setSavedSearchAlert('s1', 'daily')],
  ['syncGuestRecentlyViewed', () => rv.syncGuestRecentlyViewed(['l1'])],
  ['recordView', () => rv.recordView('l1')],
  ['updateMemberProfile', () => ma.updateMemberProfile('me', 'Abebe')],
  ['requestAccountDeletion', () => ma.requestAccountDeletion('me')],
];
const reads: Call[] = [
  ['getUserFavorites', () => getUserFavorites()],
  ['listSavedSearches', () => ss.listSavedSearches()],
  ['listRecentlyViewed', () => rv.listRecentlyViewed()],
  ['getMemberProfile', () => ma.getMemberProfile()],
  ['getNotifications', () => nt.getNotifications('me')],
  ['getUnreadCount', () => nt.getUnreadCount('me')],
  ['markNotificationRead', () => nt.markNotificationRead('n1')],
  ['markAllNotificationsRead', () => nt.markAllNotificationsRead('me')],
  ['deleteNotification', () => nt.deleteNotification('n1')],
];
const errorOf = (r: unknown) => (r && typeof r === 'object' ? (r as { error?: unknown }).error : undefined);
const refused = (r: unknown) => (typeof r === 'number' ? r === 0 : !!errorOf(r));

describe('suspended: reads only', () => {
  beforeEach(() => set('suspended'));
  for (const [name, call] of writes) {
    it(`${name} is refused with account_suspended`, async () => {
      expect(errorOf(await call())).toBe('account_suspended');
    });
  }
  for (const [name, call] of reads) {
    it(`${name} still works`, async () => {
      expect(refused(await call())).toBe(false);
    });
  }
  it('writes nothing', async () => {
    for (const [, call] of writes) await call();
    expect(db.userFavorite.create).not.toHaveBeenCalled();
    expect(db.userFavorite.upsert).not.toHaveBeenCalled();
    expect(db.savedSearch.create).not.toHaveBeenCalled();
    expect(db.savedSearch.deleteMany).not.toHaveBeenCalled();
    expect(db.recentlyViewed.upsert).not.toHaveBeenCalled();
    expect(db.profile.update).not.toHaveBeenCalled();
  });
});

describe.each([
  ['status deleted', () => set('deleted')],
  ['deleted_at set', () => set('active', new Date())],
])('%s: nothing', (_n, arrange) => {
  beforeEach(arrange);
  for (const [name, call] of [...writes, ...reads]) {
    it(`${name} is refused with account_deleted (or 0)`, async () => {
      const r = await call();
      if (typeof r === 'number') expect(r).toBe(0);
      else expect(errorOf(r)).toBe('account_deleted');
    });
  }
  it('getPublicAuthState closes the member area', async () => {
    expect(await ma.getPublicAuthState()).toEqual({ userId: 'me', hasProfile: false });
  });
});

describe('active: unchanged', () => {
  for (const [name, call] of [...writes, ...reads]) {
    it(`${name} is not refused`, async () => {
      expect(refused(await call())).toBe(false);
    });
  }
  it('getPublicAuthState reports the profile', async () => {
    expect(await ma.getPublicAuthState()).toEqual({ userId: 'me', hasProfile: true });
  });
  it('a suspended account still has its member area (reads)', async () => {
    set('suspended');
    expect(await ma.getPublicAuthState()).toEqual({ userId: 'me', hasProfile: true });
  });
  it('a guest gets UNAUTHENTICATED', async () => {
    h.session = {};
    expect(errorOf(await toggleFavorite('l1'))).toBe('UNAUTHENTICATED');
    expect(await ma.getPublicAuthState()).toEqual({ userId: null, hasProfile: false });
  });
  it('another person’s recipient id is UNAUTHORIZED, not a thrown error', async () => {
    expect(errorOf(await nt.markAllNotificationsRead('someone-else'))).toBe('UNAUTHORIZED');
    expect(db.inAppNotification.updateMany).not.toHaveBeenCalled();
  });
  it('a staff profile has no member profile (the member area is for users)', async () => {
    set('active', null, 'moderator');
    expect(errorOf(await ma.getMemberProfile())).toBe('UNAUTHORIZED');
    expect((await ma.getPublicAuthState()).hasProfile).toBe(false);
  });
});

describe('R2.5 (AUD-006): the member profile update writes the name and never the email', () => {
  it('sends exactly { full_name } to the database, whatever a caller tries to pass', async () => {
    // a stale client (or a hand-made call) still passing a third argument: the function has no email parameter to carry it
    await (ma.updateMemberProfile as (...a: unknown[]) => Promise<unknown>)('me', '  Abebe  ', 'someone-else@example.com');
    expect(db.profile.update).toHaveBeenCalledTimes(1);
    expect(db.profile.update).toHaveBeenCalledWith({ where: { id: 'me' }, data: { full_name: 'Abebe' } });
  });
});
