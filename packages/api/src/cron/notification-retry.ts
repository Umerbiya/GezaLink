import 'server-only';
import { prisma } from '@Gezalink/database';
import { reportAlert } from '../observability';
import { sendEmail } from '../email';
import { sendSms } from '../sms';
import { maybeErrorMessage } from '../errors';

// ============================================================================
// NOTIFICATION RETRY CRON  (migration plan Phase 9, §3.5)
// ============================================================================
//
// Extracted out of `../notifications.ts` (portal lock id 1001) because that
// file carries `'use server'` and imports `next/cache`'s `revalidatePath` —
// unimportable from `apps/scheduler`'s plain Node process, the same
// constraint `../sms.ts`'s header documents for Better Auth's phone-OTP
// plugin. `../notifications.ts` imports `sendTelegram`/`sendWhatsApp` and
// `processNotificationRetries` back from here so there is one copy of each,
// not two drifting ones — keep the dependency one-way, this file must never
// import `../notifications.ts`.
//
// Schedule: every 15 minutes, alongside showing-reminder/sla-breach.
// ============================================================================

// ── Provider adapters ───────────────────────────────────────────────────────
// P4.2: Telegram and WhatsApp have no provider behind them (no bot token, no
// stored chat ids, no WhatsApp BSP contract). They used to log and report
// success, which wrote `sent` rows for messages nobody received. They now throw
// `channel_not_configured`, so the log row records `failed` with that reason.
// Implement one by replacing its body and adding it to CONFIGURED_CHANNELS.

export const CHANNEL_NOT_CONFIGURED = 'channel_not_configured';

export async function sendTelegram(
  _chatId: string,
  _text: string,
): Promise<{ messageId: string }> {
  throw new Error(CHANNEL_NOT_CONFIGURED);
}

export async function sendWhatsApp(
  _phone: string,
  _text: string,
): Promise<{ messageId: string }> {
  throw new Error(CHANNEL_NOT_CONFIGURED);
}

/**
 * The one place that turns an external channel into a provider call, shared by
 * the dispatcher, the manual retry button and the retry cron so they cannot drift.
 * `in_app` is not here: it needs a recipient profile and is delivered by
 * `dispatchNotification` itself, so it cannot be re-sent from a log row alone.
 */
export async function sendViaChannel(
  channel: string,
  recipient: string,
  body: string,
): Promise<{ messageId: string }> {
  switch (channel) {
    case 'sms':
      return sendSms(recipient, body);
    case 'telegram':
      return sendTelegram(recipient, body);
    case 'whatsapp':
      return sendWhatsApp(recipient, body);
    default:
      throw new Error('in_app_not_retryable');
  }
}

/**
 * Tell every admin a notification has exhausted its retries, by SMS and
 * email (both real channels). Returns how many sends succeeded; when none did,
 * the caller still has Sentry.
 */
export async function alertSuperAdmins(subject: string, text: string): Promise<number> {
  const superAdmins = await prisma.profile.findMany({
    where: { role: 'admin', status: 'active', deleted_at: null },
    select: { phone_number: true, email: true },
  });

  const sends: Array<Promise<unknown>> = [];
  for (const sa of superAdmins) {
    if (sa.phone_number) sends.push(sendSms(sa.phone_number, text));
    if (sa.email) sends.push(sendEmail({ to: sa.email, subject, text }));
  }
  const results = await Promise.allSettled(sends);
  return results.filter((r) => r.status === 'fulfilled').length;
}

// ── Retry worker ─────────────────────────────────────────────────────────
// Finds failed NotificationLog rows with retry_count < 3 and re-fires them.
// After 3 consecutive failures → sets alert_sent=true and alerts every Super
// Admin by SMS and email.

export async function processNotificationRetries(): Promise<{
  retried: number;
  alerted: number;
}> {
  const MAX_RETRIES = 3;

  const failedLogs = await prisma.notificationLog.findMany({
    where: {
      status: 'failed',
      // The channels this cron can re-send from a log row. A failed in-app, push or email delivery is retried by its job (`notifications.send`
      // reuses the same log row), so it is not this cron's to retry or to alert on.
      channel: { in: ['sms', 'telegram', 'whatsapp'] },
      retry_count: { lt: MAX_RETRIES },
      alert_sent: false,
    } as any,
    take: 50,
  });

  let retried = 0;
  let alerted = 0;

  for (const log of failedLogs) {
    const payload = log.payload as any;
    const body: string = payload?.body ?? `Retry: template ${log.template}`;

    try {
      const { messageId: msgId } = await sendViaChannel(log.channel, log.recipient, body);

      await prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          status: 'sent',
          sent_at: new Date(),
          provider_message_id: msgId,
          failure_reason: null,
        },
      });

      retried++;
    } catch (err: unknown) {
      const newCount = (log as any).retry_count + 1;
      const exhausted = newCount >= MAX_RETRIES;

      await prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          failure_reason: maybeErrorMessage(err) ?? 'Retry failed',
          failed_at: new Date(),
          retry_count: newCount,
          alert_sent: exhausted,
        } as any,
      });

      if (exhausted) {
        const alertText =
          `⚠️ Gezalink Notification Failure Alert\n` +
          `Template: ${log.template}\n` +
          `Channel: ${log.channel}\n` +
          `Recipient: ${log.recipient}\n` +
          `Attempts: ${newCount}/${MAX_RETRIES}\n` +
          `Reason: ${maybeErrorMessage(err) ?? 'Unknown'}\n` +
          `Log ID: ${log.id}\n` +
          `Please investigate immediately.`;

        const delivered = await alertSuperAdmins('Gezalink: notification delivery failed', alertText).catch(
          () => 0,
        );

        // §6.3 — surface retry-exhaustion to Sentry too (the SMS/email fan-out can
        // itself fail, and dashboards/alert rules shouldn't depend on it).
        reportAlert('Notification delivery failed after max retries', {
          area: 'notifications',
          action: 'processNotificationRetries',
          log_id: log.id,
          template: log.template,
          channel: log.channel,
          recipient: log.recipient, // scrubbed by reportAlert
          attempts: newCount,
          reason: maybeErrorMessage(err) ?? 'Unknown',
          admins_alerted: delivered,
        });

        alerted++;
      }
    }
  }

  return { retried, alerted };
}
