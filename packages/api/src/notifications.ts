'use server';
import { err, appError, getErrorMessage } from './errors';

import { prisma, type Prisma, type NotificationChannel, type NotificationStatus } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { sendViaChannel } from './cron/notification-retry';
import { blockedWriteError } from './write-guard';
import { logger } from './logger';

// The senders (dispatchNotification, dispatchMultiChannel, notifyInApp) live in ./notify-core, a
// plain module: they take a recipient and a body with no caller check, so they are not Server Actions.

// ============================================================================
// NOTIFICATION LOG VIEWER (Portal — Super Admin + City Admin)
// ============================================================================

export async function getNotificationLogs(filters?: {
  status?: string;
  channel?: string;
  template?: string;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const where: Prisma.NotificationLogWhereInput = {};
    if (filters?.status && filters.status !== '__all__') where.status = filters.status as NotificationStatus;
    if (filters?.channel && filters.channel !== '__all__') where.channel = filters.channel as NotificationChannel;
    if (filters?.template && filters.template !== '__all__') where.template = filters.template;

    const logs = await prisma.notificationLog.findMany({
      where,
      orderBy: { created_at: 'desc' },
      take: 200,
    });

    return { data: logs, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// RETRY BUTTON — idempotent manual re-queue from the portal UI
// No-op if provider_message_id already exists (already sent successfully).
// ============================================================================

export async function retryNotification(logId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const log = await prisma.notificationLog.findUnique({ where: { id: logId } });
    if (!log) return { data: null, error: appError('NOT_FOUND', 'Log not found') };

    // Idempotent guard: already sent successfully
    if (log.provider_message_id && log.status === 'sent') {
      return { data: { success: true, idempotent: true }, error: null };
    }

    const payload = log.payload as { body?: string } | null;
    const body: string = payload?.body ?? `Retry: template ${log.template}`;
    let redeliveryFailed: string | null = null;

    try {
      const { messageId: msgId } = await sendViaChannel(log.channel, log.recipient, body);

      await prisma.notificationLog.update({
        where: { id: logId },
        data: {
          status: 'sent',
          sent_at: new Date(),
          provider_message_id: msgId,
          failure_reason: null,
        },
      });
    } catch (e: unknown) {
      const reason = getErrorMessage(e);
      await prisma.notificationLog.update({
        where: { id: logId },
        data: {
          status: 'failed',
          failed_at: new Date(),
          failure_reason: reason,
          retry_count: { increment: 1 },
        },
      });
      redeliveryFailed = reason;
    }

    revalidatePath('/admin/notifications');
    return redeliveryFailed
      ? { data: { success: false, reason: redeliveryFailed }, error: null }
      : { data: { success: true }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ============================================================================
// IN-APP NOTIFICATION BELL HELPERS
// ============================================================================

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function getInAppNotifications() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const notifications = await prisma.inAppNotification.findMany({
      where: { recipient_id: actor.id, is_read: false },
      orderBy: { created_at: 'desc' },
      take: 30,
    });

    return { data: notifications, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function getUnreadCount() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: 0, error: null };

    const count = await prisma.inAppNotification.count({
      where: { recipient_id: actor.id, is_read: false },
    });

    return { data: count, error: null };
  } catch (e: unknown) {
    logger.error({ err: e }, '[notifications.getUnreadCount] failed');
    return { data: 0, error: appError('INTERNAL', 'An unexpected error occurred') };
  }
}

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function markInAppNotificationsRead(ids?: string[]) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const where: Prisma.InAppNotificationWhereInput = { recipient_id: actor.id, is_read: false };
    if (ids && ids.length > 0) where.id = { in: ids };

    await prisma.inAppNotification.updateMany({
      where,
      data: { is_read: true, read_at: new Date() },
    });

    return { data: { success: true }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function markSingleRead(notificationId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    await prisma.inAppNotification.updateMany({
      where: { id: notificationId, recipient_id: actor.id },
      data: { is_read: true, read_at: new Date() },
    });

    return { data: { success: true }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
