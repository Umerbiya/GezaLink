/**
 * R3.1: the service half of account deletion that needs no database: the matrix key (an allow and a deny per role), the recent-sign-in rule,
 * the guard that keeps the image deletion to the person's own keys, and the steps after the commit (the deny-list, the login, the images), which
 * must run in that order and must never fail the request: a failure leaves the queued `account.purge_auth` job to finish (the door queues it, see
 * `account-deletion.db.test.ts`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const propagateAccess = vi.fn();
const purgeAuthIdentity = vi.fn();
const deleteStorageObjects = vi.fn();
vi.mock('../access', () => ({ propagateAccess: (...a: unknown[]) => propagateAccess(...a) }));
vi.mock('@Gezalink/auth/admin', () => ({ purgeAuthIdentity: (...a: unknown[]) => purgeAuthIdentity(...a) }));
vi.mock('../../../storage', () => ({ deleteStorageObjects: (...a: unknown[]) => deleteStorageObjects(...a) }));
vi.mock('../../../logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { actorFromProfile, can, type ActorRole } from '../../../core/permissions';
import { codeOf } from '../../../__tests__/module-harness';
import type { Tx } from '../../../core/tx';
import { completeAccountDeletion, deleteMyAccount, isRecentSignIn, ownedKeys, purgeAccount, RECENT_SIGN_IN_MS } from '../account-deletion';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const as = (role: ActorRole, status = 'active') => actorFromProfile({ id: ID, role, status });

beforeEach(() => {
  vi.clearAllMocks();
  propagateAccess.mockResolvedValue({ propagated: true });
  purgeAuthIdentity.mockResolvedValue({ sessions: 1, accounts: 1, user: true });
  deleteStorageObjects.mockResolvedValue(undefined);
});

describe('account.delete in the matrix', () => {
  it('allows a user, active or suspended (a suspended member may leave)', () => {
    expect(can(as('user'), 'account.delete', { ownerId: ID })).toBe(true);
    expect(can(as('user', 'suspended'), 'account.delete', { ownerId: ID })).toBe(true);
  });

  it('is own: refused on another person\'s account', () => {
    expect(can(as('user'), 'account.delete', { ownerId: OTHER })).toBe(false);
  });

  it.each(['admin', 'moderator', 'finance'] as const)('refuses %s (an Admin removes a staff account, nobody deletes it themselves)', (role) => {
    expect(can(as(role), 'account.delete', { ownerId: ID })).toBe(false);
  });

  it('refuses a deleted account', () => {
    expect(can(as('user', 'deleted'), 'account.delete', { ownerId: ID })).toBe(false);
  });
});

describe('deleteMyAccount (before the database)', () => {
  const tx = (rows: unknown[] = []) => ({ $queryRaw: vi.fn().mockResolvedValue(rows) }) as unknown as Tx & { $queryRaw: ReturnType<typeof vi.fn> };
  const door = {
    id: ID, listings_archived: 2, orders_cancelled: 1, orders_left_for_finance: ['ABC234'], subscriptions_ended: 1, offers_closed: 0,
    viewings_cancelled: 0, avatar_key: `avatars/${ID}/a.webp`, agency_logo_key: null, agency_cover_key: `agencies/${OTHER}/c.webp`, notified: true,
  };

  it('asks the matrix first: staff never reach the re-authentication or the door', async () => {
    const t = tx();
    const reauth = vi.fn().mockResolvedValue(true);
    await expect(deleteMyAccount(t, as('admin'), {}, { hasRecentReauth: reauth })).rejects.toMatchObject({ name: 'PermissionDeniedError' });
    expect(reauth).not.toHaveBeenCalled();
    expect(t.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses without a recent sign-in and never calls the door', async () => {
    const t = tx();
    const result = await deleteMyAccount(t, as('user'), {}, { hasRecentReauth: async () => false }).catch((e) => e);
    expect(codeOf(result)).toBe('reauth_required');
    expect(t.$queryRaw).not.toHaveBeenCalled();
  });

  it('runs the door once and keeps only the person\'s own keys for the images', async () => {
    const t = tx([{ r: door }]);
    const out = await deleteMyAccount(t, as('user'), { reason: '  Moving  ' }, { hasRecentReauth: async () => true });
    expect(t.$queryRaw).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ id: ID, listings_archived: 2, orders_left_for_finance: ['ABC234'], notified: true });
    expect(out.keys).toEqual([`avatars/${ID}/a.webp`]); // the cover key is under another profile: dropped
  });
});

describe('isRecentSignIn', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  it('is true within five minutes and false after, or with no time', () => {
    expect(isRecentSignIn(new Date(now.getTime() - 60_000), now)).toBe(true);
    expect(isRecentSignIn(new Date(now.getTime() - RECENT_SIGN_IN_MS), now)).toBe(true);
    expect(isRecentSignIn(new Date(now.getTime() - RECENT_SIGN_IN_MS - 1), now)).toBe(false);
    expect(isRecentSignIn(null, now)).toBe(false);
    expect(isRecentSignIn(undefined, now)).toBe(false);
  });
  it('does not trust a time in the future', () => {
    expect(isRecentSignIn(new Date(now.getTime() + 60_000), now)).toBe(false);
  });
});

describe('ownedKeys', () => {
  it('keeps the profile\'s own avatar and agency keys and nothing else', () => {
    expect(
      ownedKeys(ID, [`avatars/${ID}/a.webp`, `agencies/${ID}/logo.webp`, `avatars/${OTHER}/a.webp`, `listings/${ID}/p.webp`, 'https://lh3.googleusercontent.com/x', null, undefined, '']),
    ).toEqual([`avatars/${ID}/a.webp`, `agencies/${ID}/logo.webp`]);
  });
  it('refuses a path that climbs out', () => {
    expect(ownedKeys(ID, [`avatars/${ID}/../${OTHER}/a.webp`])).toEqual([]);
  });
});

describe('completeAccountDeletion', () => {
  it('closes the account in order: the deny-list, then the login, then the images', async () => {
    const order: string[] = [];
    propagateAccess.mockImplementation(async () => (order.push('deny'), { propagated: true }));
    purgeAuthIdentity.mockImplementation(async () => (order.push('login'), { sessions: 0, accounts: 0, user: true }));
    deleteStorageObjects.mockImplementation(async () => void order.push('images'));
    const done = await completeAccountDeletion({ id: ID, keys: [`avatars/${ID}/a.webp`] });
    expect(order).toEqual(['deny', 'login', 'images']);
    expect(propagateAccess).toHaveBeenCalledWith(ID, { kind: 'status', status: 'deleted' });
    expect(deleteStorageObjects).toHaveBeenCalledWith([`avatars/${ID}/a.webp`]);
    expect(done).toEqual({ propagated: true, auth_purged: true });
  });

  it('does not fail when the login cannot be removed now: it says so, and leaves the images (the queued job retries all of it)', async () => {
    purgeAuthIdentity.mockRejectedValue(new Error('connection refused'));
    const done = await completeAccountDeletion({ id: ID, keys: [`avatars/${ID}/a.webp`] });
    expect(done).toEqual({ propagated: true, auth_purged: false });
    expect(deleteStorageObjects).not.toHaveBeenCalled();
  });

  it('reports a deny-list that could not be written, and still removes the login', async () => {
    propagateAccess.mockResolvedValue({ propagated: false });
    const done = await completeAccountDeletion({ id: ID, keys: [] });
    expect(done).toEqual({ propagated: false, auth_purged: true });
    expect(deleteStorageObjects).not.toHaveBeenCalled(); // nothing to delete
  });
});

describe('purgeAccount (also the outbox job)', () => {
  it('is safe to run twice and never deletes a key that is not the profile\'s own', async () => {
    await purgeAccount(ID, [`avatars/${OTHER}/x.webp`, `agencies/${ID}/logo.webp`]);
    await purgeAccount(ID, [`avatars/${OTHER}/x.webp`, `agencies/${ID}/logo.webp`]);
    expect(purgeAuthIdentity).toHaveBeenCalledTimes(2);
    expect(deleteStorageObjects).toHaveBeenCalledTimes(2);
    for (const [keys] of deleteStorageObjects.mock.calls) expect(keys).toEqual([`agencies/${ID}/logo.webp`]);
  });

  it('throws when the login cannot be removed, so the drain retries the job', async () => {
    purgeAuthIdentity.mockRejectedValue(new Error('db down'));
    await expect(purgeAccount(ID, [])).rejects.toThrow('db down');
  });
});
