'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { UNAUTHENTICATED } from './session-errors';
import { getErrorMessage } from '../errors';

export type PaginatedResult<T = any> = {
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
 */
async function assertUser(recipientId: string) {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { user: null, error: UNAUTHENTICATED };
  if (user.id !== recipientId) return { user: null, error: 'UNAUTHORIZED' };
  return { user, error: undefined };
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses (recipient_id = session user, or the id argument is checked against the session)
export async function markNotificationRead(id: string): Promise<MutationResult> {
  const { data: { user } } = await getServerSession();
  if (!user) return { error: UNAUTHENTICATED };

  await prisma.inAppNotification.updateMany({
    where: { id, recipient_id: user.id },
    data: { is_read: true, read_at: new Date() }
  });
  return {};
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses (recipient_id = session user, or the id argument is checked against the session)
export async function markAllNotificationsRead(recipientId: string): Promise<MutationResult> {
  const { error } = await assertUser(recipientId);
  if (error) return { error };

  await prisma.inAppNotification.updateMany({
    where: { recipient_id: recipientId, is_read: false },
    data: { is_read: true, read_at: new Date() }
  });
  return {};
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses (recipient_id = session user, or the id argument is checked against the session)
export async function deleteNotification(id: string): Promise<MutationResult> {
  const { data: { user } } = await getServerSession();
  if (!user) return { error: UNAUTHENTICATED };

  // Scope the delete to the caller's own rows — a hard delete mirrors mobile's
  // `delete_notification` RPC (marketplace-app notifications-repo.ts).
  await prisma.inAppNotification.deleteMany({
    where: { id, recipient_id: user.id }
  });
  return {};
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses (recipient_id = session user, or the id argument is checked against the session)
export async function getNotifications(recipientId: string, cursor?: string): Promise<PaginatedResult> {
  try {
    const auth = await assertUser(recipientId);
    if (auth.error) return { items: [], error: auth.error };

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
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses (recipient_id = session user, or the id argument is checked against the session)
export async function getUnreadCount(recipientId: string): Promise<number> {
  try {
    const { error } = await assertUser(recipientId);
    if (error) return 0;
    return await prisma.inAppNotification.count({
      where: { recipient_id: recipientId, is_read: false }
    });
  } catch {
    return 0;
  }
}
