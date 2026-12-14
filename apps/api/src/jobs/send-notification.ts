/**
 * Job `notification.send` (S3.3, S3.4, S4.x, S5.3, S5.5): hand a queued notice to `notifications.send`.
 *
 * Enqueued in the transaction of the change it tells someone about (a moderator's decision, a payment, a boost starting, a viewing
 * reminder, ...), so the person is told if and only if the change committed. The payload carries the template `key`, the `recipient_id`,
 * the `entity_id` (the listing for a `listing.*` or `boost.*` key, the verification, order, subscription or viewing for the others;
 * `listing_id` is the S3.3 spelling and is still read) and the variables.
 *
 * Everything else is `notifications.send`'s (`modules/notifications/send.ts`): the variables are validated against the key's schema, the
 * person's preferences are asked per channel (billing and security are always on), the words come from `notification_templates` in
 * the person's language (`profiles.notification_prefs ->> 'locale'`, `en` when unset), and the bell row, the push and the email each have a
 * log row.
 *
 * A bad payload, an unknown key or a failed channel throws, so the drain retries the job and parks it after `MAX_ATTEMPTS` with the error.
 * The job's id is the idempotency key: a retry skips the channels that already went out and tries the failed one again on the same log
 * row, so a half-delivered job never doubles a bell row or an email. A recipient whose account is gone is a finished job (nobody to tell).
 */

import { isNotificationKey, isNotificationLocale } from '@Gezalink/api/modules/notifications';
import { sendNotification } from '@Gezalink/api/notify-core';

function str(payload: Record<string, unknown>, field: string): string {
  const v = payload[field];
  if (typeof v !== 'string' || !v) throw new Error(`notification.send: payload has no ${field}`);
  return v;
}

export async function sendNotificationJob(payload: Record<string, unknown>, ctx?: { jobId: string }): Promise<void> {
  const key = str(payload, 'key');
  const recipientId = str(payload, 'recipient_id');
  // A key this build does not know is a job written by a newer build: throw so it waits rather than being dropped.
  if (!isNotificationKey(key)) throw new Error(`notification.send: no template for ${key}`);
  // `entity_id` since S3.4; the S3.3 jobs already in the queue carry `listing_id`. A digest of several threads has none.
  const entityId = typeof payload.entity_id === 'string' && payload.entity_id ? payload.entity_id : typeof payload.listing_id === 'string' ? payload.listing_id : '';

  // R3.1: `account.deleted` carries the address the account had before the scrub (the row has none any more); `send` refuses it for any other key.
  const emailTo = typeof payload.email_to === 'string' && payload.email_to ? payload.email_to : null;
  const farewell = emailTo ? { email: emailTo, locale: isNotificationLocale(payload.locale) ? payload.locale : ('en' as const) } : undefined;

  await sendNotification(key, recipientId, (payload.vars ?? {}) as never, {
    entityId,
    dedupeKey: ctx?.jobId ? `job:${ctx.jobId}` : undefined,
    ...(farewell ? { farewell, channels: ['email'] as const } : {}),
  });
}
