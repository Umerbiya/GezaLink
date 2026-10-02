import 'server-only';
import { prisma } from '@Gezalink/database';
import { reportAlert } from '../observability';
import { sendSms } from '../sms';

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
// In production swap console.log calls with real SDK calls. Kept as stubs
// here for the same reason ../notifications.ts had them as stubs.

export async function sendTelegram(
  chatId: string,
  text: string,
): Promise<{ messageId: string }> {
  console.log(`[TelegramBot] → ${chatId}: ${text.slice(0, 80)}...`);
  return { messageId: `TG-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
}

export async function sendWhatsApp(
  phone: string,
  text: string,
): Promise<{ messageId: string }> {
  console.log(`[WhatsAppBiz] → ${phone}: ${text.slice(0, 80)}...`);
  return { messageId: `WA-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
}

// ── Retry worker ─────────────────────────────────────────────────────────
// Finds failed NotificationLog rows with retry_count < 3 and re-fires them.
// After 3 consecutive failures → sets alert_sent=true and dispatches a
// Telegram alert to every Super Admin.

export async function processNotificationRetries(): Promise<{
  retried: number;
  alerted: number;
}> {
  const MAX_RETRIES = 3;

  const failedLogs = await prisma.notificationLog.findMany({
    where: {
      status: 'failed',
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
      let msgId: string;

      if (log.channel === 'sms') {
        const r = await sendSms(log.recipient, body);
        msgId = r.messageId;
      } else if (log.channel === 'telegram') {
        const r = await sendTelegram(log.recipient, body);
        msgId = r.messageId;
      } else if (log.channel === 'whatsapp') {
        const r = await sendWhatsApp(log.recipient, body);
        msgId = r.messageId;
      } else {
        msgId = `IN-APP-RETRY-${log.id.slice(0, 8)}`;
      }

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
    } catch (err: any) {
      const newCount = (log as any).retry_count + 1;
      const exhausted = newCount >= MAX_RETRIES;

      await prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          failure_reason: err?.message ?? 'Retry failed',
          failed_at: new Date(),
          retry_count: newCount,
          alert_sent: exhausted,
        } as any,
      });

      if (exhausted) {
        const superAdmins = await prisma.profile.findMany({
          where: { role: 'super_admin', deleted_at: null },
          select: { phone_number: true },
        });

        const alertText =
          `⚠️ Gezalink Notification Failure Alert\n` +
          `Template: ${log.template}\n` +
          `Channel: ${log.channel}\n` +
          `Recipient: ${log.recipient}\n` +
          `Attempts: ${newCount}/${MAX_RETRIES}\n` +
          `Reason: ${err?.message ?? 'Unknown'}\n` +
          `Log ID: ${log.id}\n` +
          `Please investigate immediately.`;

        await Promise.allSettled(
          superAdmins
            .filter((sa): sa is typeof sa & { phone_number: string } => Boolean(sa.phone_number))
            .map((sa) => sendTelegram(sa.phone_number, alertText)),
        );

        // §6.3 — surface retry-exhaustion to Sentry too (the Telegram fan-out can
        // itself fail, and dashboards/alert rules shouldn't depend on it).
        reportAlert('Notification delivery failed after max retries', {
          area: 'notifications',
          action: 'processNotificationRetries',
          log_id: log.id,
          template: log.template,
          channel: log.channel,
          recipient: log.recipient, // scrubbed by reportAlert
          attempts: newCount,
          reason: err?.message ?? 'Unknown',
        });

        alerted++;
      }
    }
  }

  return { retried, alerted };
}
