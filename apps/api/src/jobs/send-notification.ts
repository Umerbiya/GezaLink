/**
 * Job `notification.send` (S3.3): render a notification template for its recipient and deliver it.
 *
 * Enqueued by `_enqueue_listing_notification` in the transaction of a moderator's decision, so the lister is told if and only if
 * the decision committed. The payload carries the template `key`, the `recipient_id`, the `listing_id` and the variables; the
 * words are rendered here, in the recipient's language (`profiles.notification_prefs.locale`, `en` or `am`, `en` when unset),
 * from `modules/notifications/templates.ts`.
 *
 * Delivery today is the in-app row (what the mobile Notifications screen lists), an audit row in `notification_logs`, and the
 * Expo push mirror. Email and SMS arrive with S5.5's preference center, which also stores the recipient's language.
 *
 * A bad payload or a missing recipient throws, so the drain retries it and parks it after `MAX_ATTEMPTS` with the error. The two
 * database rows are written in one transaction, so a retry after a failure never leaves a duplicate; a lister whose account is
 * gone is a finished job (nobody to tell). Push is best-effort and never throws, as everywhere else.
 */

import { prisma } from '@Gezalink/database';
import { isNotificationLocale, renderNotification, type NotificationLocale } from '@Gezalink/api/modules/notifications';
import { sendExpoPush } from '@Gezalink/api/push';

function str(payload: Record<string, unknown>, field: string): string {
  const v = payload[field];
  if (typeof v !== 'string' || !v) throw new Error(`notification.send: payload has no ${field}`);
  return v;
}

export async function sendNotificationJob(payload: Record<string, unknown>): Promise<void> {
  const key = str(payload, 'key');
  const recipientId = str(payload, 'recipient_id');
  const listingId = str(payload, 'listing_id');

  const recipient = await prisma.profile.findUnique({
    where: { id: recipientId },
    select: { id: true, deleted_at: true, notification_prefs: true },
  });
  if (!recipient || recipient.deleted_at) return;

  const prefs = (recipient.notification_prefs ?? {}) as { locale?: unknown };
  const locale: NotificationLocale = isNotificationLocale(prefs.locale) ? prefs.locale : 'en';
  const note = renderNotification(key, locale, payload.vars ?? {}, listingId);

  await prisma.$transaction([
    prisma.inAppNotification.create({
      data: {
        recipient_id: recipientId,
        template_id: key,
        title: note.title,
        body: note.body,
        deep_link: note.deep_link,
        payload: { key, locale, listing_id: listingId, vars: payload.vars ?? {} } as object,
      },
    }),
    prisma.notificationLog.create({
      data: {
        channel: 'in_app',
        status: 'sent',
        recipient: recipientId,
        template: key,
        payload: { title: note.title, body: note.body, locale } as object,
        entity_type: 'listing',
        entity_id: listingId,
        sent_at: new Date(),
      },
    }),
  ]);

  await sendExpoPush(
    [recipientId],
    { title: note.title, body: note.body, data: { deepLink: note.deep_link, template: key, entityId: listingId } },
    { category: 'listings' },
  );
}
