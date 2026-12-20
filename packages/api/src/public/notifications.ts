'use server';

import { prisma, type InAppNotification } from '@Gezalink/database';
import { assertCan } from '../core/permissions';
import { requireActiveUser } from '../core/require-active-user';
import { getErrorMessage } from '../errors';

export type PaginatedResult<T = InAppNotification> = {
  items: T[];
  nextCursor?: string | null;
  error?: string;
};

/** `{ error }` on failure; `UNAUTHENTICATED` specifically means "no session". */
export type MutationResult = { error?: string };

/**
 * Mutations return the failure instead of throwing: a thrown Server Action error
 * is redacted to a generic message in production, so the client could never tell
 * session drift from a real failure. `UNAUTHENTICATED` (no session) is what the
 * client recovers from by re-opening the auth modal; `UNAUTHORIZED` (someone
 * else's rows) is a plain error.
 *
 * R2.4 (AUD-011): the person's account status gates every call. A deleted account gets nothing; a suspended one keeps all of it, because
 * reading the bell, marking a notice read and deleting one are the person's own UI state, not a write (permission-matrix.md note 20).
 * The `recipientId` argument, where there is one, must be the session user.
 */
async function assertUser(recipientId?: string) {
  const gate = await requireActiveUser({ write: false });
  if (!gate.ok) return { actor: null, error: gate.error };
  if (recipientId !== undefined && recipientId !== gate.actor.id) return { actor: null, error: 'UNAUTHORIZED' as const };
  return { actor: gate.actor, error: undefined };
}

export async function markNotificationRead(id: string): Promise<MutationResult> {
  const auth = await assertUser();
  if (auth.error) return { error: auth.error };
  assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });

  await prisma.inAppNotification.updateMany({
    where: { id, recipient_id: auth.actor.id },
    data: { is_read: true, read_at: new Date() }
  });
  return {};
}

export async function markAllNotificationsRead(recipientId: string): Promise<MutationResult> {
  const auth = await assertUser(recipientId);
  if (auth.error) return { error: auth.error };
  assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });

  await prisma.inAppNotification.updateMany({
    where: { recipient_id: recipientId, is_read: false },
    data: { is_read: true, read_at: new Date() }
  });
  return {};
}

export async function deleteNotification(id: string): Promise<MutationResult> {
  const auth = await assertUser();
  if (auth.error) return { error: auth.error };
  assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });

  // Scope the delete to the caller's own rows — a hard delete mirrors mobile's
  // `delete_notification` RPC (marketplace-app notifications-repo.ts).
  await prisma.inAppNotification.deleteMany({
    where: { id, recipient_id: auth.actor.id }
  });
  return {};
}

export async function getNotifications(recipientId: string, cursor?: string): Promise<PaginatedResult> {
  try {
    const auth = await assertUser(recipientId);
    if (auth.error) return { items: [], error: auth.error };
    assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });

    const PAGE_SIZE = 20;

    const items = await prisma.inAppNotification.findMany({
      where: { recipient_id: recipientId },
      take: PAGE_SIZE + 1,
      cursor: cursor ? { id: cursor } : undefined,
      skip: cursor ? 1 : 0,
      orderBy: { created_at: 'desc' }
    });

    const hasMore = items.length > PAGE_SIZE;
    const pageItems = hasMore ? items.slice(0, PAGE_SIZE) : items;

    return {
      items: pageItems,
      nextCursor: hasMore ? pageItems[pageItems.length - 1].id : null
    };
  } catch (err: unknown) {
    return { items: [], error: getErrorMessage(err) };
  }
}

export async function getUnreadCount(recipientId: string): Promise<number> {
  try {
    const auth = await assertUser(recipientId);
    if (auth.error) return 0;
    assertCan(auth.actor, 'account.own_data', { ownerId: auth.actor.id });
    return await prisma.inAppNotification.count({
      where: { recipient_id: recipientId, is_read: false }
    });
  } catch {
    return 0;
  }
}
