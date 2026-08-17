'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';

export type PaginatedResult<T = any> = {
  items: T[];
  nextCursor?: string | null;
  error?: string;
};

async function assertUser(recipientId: string) {
  const { data: { user }, error } = await getServerSession();
  if (error || !user || user.id !== recipientId) {
    throw new Error('UNAUTHORIZED');
  }
  return user;
}

export async function markNotificationRead(id: string): Promise<void> {
  const { data: { user } } = await getServerSession();
  if (!user) throw new Error('UNAUTHORIZED');

  await prisma.inAppNotification.updateMany({
    where: { id, recipient_id: user.id },
    data: { is_read: true, read_at: new Date() }
  });
}

export async function markAllNotificationsRead(recipientId: string): Promise<void> {
  await assertUser(recipientId);

  await prisma.inAppNotification.updateMany({
    where: { recipient_id: recipientId, is_read: false },
    data: { is_read: true, read_at: new Date() }
  });
}

export async function deleteNotification(id: string): Promise<void> {
  const { data: { user } } = await getServerSession();
  if (!user) throw new Error('UNAUTHORIZED');

  // Scope the delete to the caller's own rows — a hard delete mirrors mobile's
  // `delete_notification` RPC (marketplace-app notifications-repo.ts).
  await prisma.inAppNotification.deleteMany({
    where: { id, recipient_id: user.id }
  });
}

export async function getNotifications(recipientId: string, cursor?: string): Promise<PaginatedResult> {
  try {
    await assertUser(recipientId);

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
  } catch (err: any) {
    return { items: [], error: err.message };
  }
}

export async function getUnreadCount(recipientId: string): Promise<number> {
  try {
    await assertUser(recipientId);
    return await prisma.inAppNotification.count({
      where: { recipient_id: recipientId, is_read: false }
    });
  } catch {
    return 0;
  }
}

interface PushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export async function registerPushSubscription(recipientId: string, subscription: PushSubscriptionPayload): Promise<void> {
  await assertUser(recipientId);
  // PushSubscription model does not exist in the database yet.
  // This is a placeholder for future implementation.
  console.log('registerPushSubscription called for', recipientId, subscription);
}
