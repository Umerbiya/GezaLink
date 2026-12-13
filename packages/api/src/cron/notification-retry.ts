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
// Purpose today: SMS delivery monitoring. Telegram and WhatsApp have no producer (nothing writes
// their rows), so in practice this re-sends only failed SMS notices that carry a body, and reports
// OTP delivery health. Lock id 1001 is unchanged.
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

export const MAX_RETRIES = 3;

/** Templates that are never re-sent: a sign-in code is time-limited, and its row holds no body. */
export const NEVER_RETRY = new Set(['auth_otp']);
export const NEVER_RETRY_PREFIX = 'auth_';

export function isNeverRetry(template: string): boolean {
  return NEVER_RETRY.has(template) || template.startsWith(NEVER_RETRY_PREFIX);
}

/** One exhausted-retries summary per this many ms (same cadence as apps/scheduler/src/alerts.ts). */
export const SUMMARY_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

// Rate-limit state for the summary. In memory per process, like the scheduler's alert state: a restart may
// repeat one summary, which is acceptable; `cron_runs` has no result column and this phase adds no schema.
let lastSummaryAt = 0;
/** Test hook. */
export function resetRetrySummaryState(): void {
  lastSummaryAt = 0;
}

export type ExhaustedRow = { channel: string; template: string; at: Date };

/** Counts only: by channel and template, and the oldest failure. Never a recipient, a phone or an email. */
export function buildFailureSummary(rows: ExhaustedRow[]): { subject: string; text: string; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  let oldest = rows[0]!.at;
  for (const r of rows) {
    const k = `${r.channel}/${r.template}`;
    counts[k] = (counts[k] ?? 0) + 1;
    if (r.at < oldest) oldest = r.at;
  }
  const lines = Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, n]) => `- ${k}: ${n}`);
  const text =
    `Gezalink: ${rows.length} notification(s) failed after ${MAX_RETRIES} retries in the last run.\n` +
    `${lines.join('\n')}\n` +
    `Oldest failure: ${oldest.toISOString()}\n` +
    `Check the SMS provider and notification_logs.`;
  return { subject: 'Gezalink: notification delivery failed', text, counts };
}

async function sendFailureSummary(rows: ExhaustedRow[], now: number): Promise<boolean> {
  if (now - lastSummaryAt < SUMMARY_MIN_INTERVAL_MS) return false;
  lastSummaryAt = now;
  const { subject, text, counts } = buildFailureSummary(rows);
  // Sentry carries counts only (no recipient), so dashboards do not depend on the email going out.
  reportAlert('Notification delivery failed after max retries', {
    area: 'notifications',
    action: 'processNotificationRetries',
    exhausted: rows.length,
    counts: JSON.stringify(counts),
  });
  try {
    const admins = await prisma.profile.findMany({
      where: { role: 'admin', status: 'active', deleted_at: null },
      select: { email: true },
    });
    await Promise.allSettled(admins.filter((a) => a.email).map((a) => sendEmail({ to: a.email!, subject, text })));
  } catch {
    /* Sentry already has it */
  }
  return true;
}

// ── Retry worker ─────────────────────────────────────────────────────────
// Re-sends failed SMS rows that carry a body (never an auth_* template). After MAX_RETRIES failures a row
// is marked alert_sent; the run then raises ONE aggregated summary (email + Sentry, counts only).

export async function processNotificationRetries(): Promise<{
  retried: number;
  alerted: number;
  summary_sent: boolean;
  otp_failed_last_hour: number;
}> {
  const failedLogs = await prisma.notificationLog.findMany({
    where: {
      status: 'failed',
      // The channels this cron can re-send from a log row. A failed in-app, push or email delivery is retried by its job.
      channel: { in: ['sms', 'telegram', 'whatsapp'] },
      retry_count: { lt: MAX_RETRIES },
      alert_sent: false,
      NOT: { template: { startsWith: NEVER_RETRY_PREFIX } },
    },
    take: 50,
  });

  let retried = 0;
  const exhaustedRows: ExhaustedRow[] = [];

  for (const log of failedLogs) {
    const payload = log.payload as { body?: unknown; retryable?: boolean } | null;
    const body: unknown = payload?.body;
    // Never an auth code (even if a body were present), never a row with nothing to re-send.
    if (isNeverRetry(log.template) || payload?.retryable === false) continue;
    if (typeof body !== 'string' || body.length === 0) {
      // Take it out of the queue so it cannot fill the 50-row window, without alerting.
      await prisma.notificationLog
        .update({ where: { id: log.id }, data: { retry_count: MAX_RETRIES, alert_sent: true } })
        .catch(() => {});
      continue;
    }

    try {
      const { messageId: msgId } = await sendViaChannel(log.channel, log.recipient, body);

      await prisma.notificationLog.update({
        where: { id: log.id },
        data: { status: 'sent', sent_at: new Date(), provider_message_id: msgId, failure_reason: null },
      });
      retried++;
    } catch (err: unknown) {
      const newCount = (log).retry_count + 1;
      const exhausted = newCount >= MAX_RETRIES;

      await prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          failure_reason: maybeErrorMessage(err) ?? 'Retry failed',
          failed_at: new Date(),
          retry_count: newCount,
          alert_sent: exhausted,
        },
      });

      if (exhausted) exhaustedRows.push({ channel: log.channel, template: log.template, at: (log).failed_at ?? new Date() });
    }
  }

  let summary_sent = false;
  if (exhaustedRows.length > 0) summary_sent = await sendFailureSummary(exhaustedRows, Date.now());

  // OTP delivery health: the health route can alert on a threshold, so a provider outage shows without per-user messages.
  const otp_failed_last_hour = await prisma.notificationLog
    .count({ where: { template: 'auth_otp', status: 'failed', failed_at: { gte: new Date(Date.now() - 60 * 60 * 1000) } } })
    .catch(() => 0);

  return { retried, alerted: exhaustedRows.length, summary_sent, otp_failed_last_hour };
}
