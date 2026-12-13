/**
 * Outbound SMS — the Ethiopian gateways, extracted from `notifications.ts`.
 *
 * Migration plan §6.1, pulled forward: this module is a **prerequisite for
 * Phase 2**, not Phase 6 work that happens later. Better Auth's `phoneNumber`
 * plugin needs to send an OTP, and it runs outside Next.js (today inside the
 * portal's Node runtime, from Phase 3 inside the Fastify service). The provider
 * adapters used to live in `notifications.ts`, which carries `'use server'` and
 * imports `next/cache` — importing it from a non-Next context is a build error,
 * and `dispatchNotification()` was the only way to reach them anyway.
 *
 * So the rule for this file: **no `'use server'`, no `next/*` import, ever.**
 * It must stay importable from the portal, the Fastify API and the scheduler
 * alike. `notifications.ts` re-uses it rather than duplicating it, so there is
 * exactly one place that knows how to talk to Africa's Talking / SMS Ethiopia.
 *
 * Same env contract as the Supabase `send-sms-hook` it replaces:
 *   SMS_PROVIDER = africastalking (default) | smsethiopia | http
 *
 * Phase 6 folded in the rest of `send-sms-hook`: `normalizeMsisdn` and
 * `isSmsEthiopiaDelivered` now live in `@Gezalink/core-sdk` (ported with their
 * tests, per the plan's §6 disposition table), and `sendAuthOtpSms` below
 * restores the `notification_logs` audit write the Edge Function did for every
 * OTP send — `auth-server.ts` had been calling the bare `sendSms` transport
 * directly, which sends the code but leaves no cost-tracking/debugging trail.
 */
import { prisma } from '@Gezalink/database';
import { normalizeMsisdn, isSmsEthiopiaDelivered } from '@Gezalink/core-sdk';

/** Bare international MSISDN, e.g. "2519XXXXXXXX" (SMS Ethiopia). */
export const toMsisdn = normalizeMsisdn;

/** E.164, e.g. "+2519XXXXXXXX" (Africa's Talking / generic gateway). */
export const toE164 = (phone: string): string => `+${toMsisdn(phone)}`;

/**
 * When a provider's credentials are absent: fail-closed in production (so the retry/alert
 * machinery engages), but no-op in dev — mirroring `enforceRatelimit`'s dev behavior so local
 * work isn't buried in failed-notification noise.
 */
function smsUnconfigured(provider: string, phone: string, text: string): { messageId: string } {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`SMS provider '${provider}' is not configured (missing credentials)`);
  }
  console.warn(`[sms:dev-noop] provider=${provider} → ${phone}: ${text.slice(0, 80)}`);
  return { messageId: `SMS-DEV-${Date.now()}` };
}

async function smsViaAfricasTalking(phone: string, text: string): Promise<{ messageId: string }> {
  const apiKey = process.env.AT_API_KEY;
  const username = process.env.AT_USERNAME;
  const sender = process.env.AT_SENDER;
  if (!apiKey || !username) return smsUnconfigured('africastalking', phone, text);

  const params = new URLSearchParams({ username, to: toE164(phone), message: text });
  if (sender) params.set('from', sender);

  const res = await fetch('https://api.africastalking.com/version1/messaging', {
    method: 'POST',
    headers: { apiKey, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: params.toString(),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Africa's Talking ${res.status}: ${body}`);
  if (/"status"\s*:\s*"Failed"/i.test(body)) throw new Error(`Africa's Talking delivery failed: ${body}`);
  let messageId = `AT-${Date.now()}`;
  try {
    messageId = JSON.parse(body)?.SMSMessageData?.Recipients?.[0]?.messageId ?? messageId;
  } catch { /* keep fallback id */ }
  return { messageId };
}

async function smsViaSmsEthiopia(phone: string, text: string): Promise<{ messageId: string }> {
  const endpoint = process.env.SMS_ETHIOPIA_API_URL ?? 'https://smsethiopia.et/api/sms/send';
  const apiKey = process.env.SMS_ETHIOPIA_API_KEY;
  if (!apiKey) return smsUnconfigured('smsethiopia', phone, text);

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', KEY: apiKey },
    body: JSON.stringify({ msisdn: toMsisdn(phone), text }),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`SMS Ethiopia ${res.status}: ${raw}`);
  let parsed: { status?: string; message?: string; message_id?: string };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`SMS Ethiopia returned a non-JSON response: ${raw}`);
  }
  // `isSmsEthiopiaDelivered` also accepts {sent:true} and an "accepted"/"success"
  // description — a plain `status !== 'success'` check missed the gateway's real
  // acceptance shape (`{sent:true, id:0, description:"Accepted for delivery"}`)
  // and would have reported a delivered message as failed.
  if (!isSmsEthiopiaDelivered(parsed)) {
    throw new Error(`SMS Ethiopia delivery failed: ${parsed.message ?? raw}`);
  }
  return { messageId: parsed.message_id ?? `SE-${Date.now()}` };
}

async function smsViaHttpGateway(phone: string, text: string): Promise<{ messageId: string }> {
  const url = process.env.SMS_GATEWAY_URL;
  const token = process.env.SMS_GATEWAY_TOKEN;
  if (!url) return smsUnconfigured('http', phone, text);

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ to: toE164(phone), message: text }),
  });
  if (!res.ok) throw new Error(`SMS gateway ${res.status}: ${await res.text()}`);
  return { messageId: `HTTP-${Date.now()}` };
}

/**
 * Real SMS dispatch via a local Ethiopian gateway. Throws on a hard failure so
 * `dispatchNotification()` marks the NotificationLog failed and the retry cron
 * re-fires — and so Better Auth surfaces "couldn't send your code" rather than
 * pretending an OTP is in flight.
 */
export async function sendSms(phone: string, text: string): Promise<{ messageId: string }> {
  const provider = process.env.SMS_PROVIDER ?? 'africastalking';
  if (provider === 'smsethiopia') return smsViaSmsEthiopia(phone, text);
  if (provider === 'http') return smsViaHttpGateway(phone, text);
  return smsViaAfricasTalking(phone, text);
}

/**
 * Best-effort delivery audit for one SMS send — same shape `send-sms-hook`'s
 * `logSmsDelivery` wrote (template `auth_otp`, provider + segment count in
 * `payload`, **never the message body**, since it carries the OTP). Never
 * throws: a logging failure must not affect OTP delivery.
 */
async function logAuthOtpDelivery(opts: {
  recipient: string;
  provider: string;
  segments: number;
  status: 'sent' | 'failed';
  failureReason?: string;
}): Promise<void> {
  try {
    const now = new Date();
    await prisma.notificationLog.create({
      data: {
        channel: 'sms',
        status: opts.status,
        recipient: opts.recipient,
        template: 'auth_otp',
        // A sign-in code is time-limited and the row holds no body: it is never re-sent. `retry_count` at the cap and
        // `alert_sent` keep the retry cron (and its alert) away from it; `retryable: false` says so for readers.
        payload: { provider: opts.provider, segments: opts.segments, retryable: false },
        ...(opts.status === 'failed' ? { retry_count: 3, alert_sent: true } : {}),
        sent_at: opts.status === 'sent' ? now : null,
        failed_at: opts.status === 'failed' ? now : null,
        failure_reason: opts.failureReason ?? null,
      },
    });
  } catch (err) {
    console.error('[sms:auth-otp-log] failed to write notification_logs row', err);
  }
}

/**
 * `sendSms`, wrapped with the `notification_logs` audit write `send-sms-hook`
 * did for every phone-auth OTP (cost tracking / delivery debugging, plan §4.6).
 * Better Auth's `phoneNumber` plugin should use this, not the bare `sendSms`,
 * for exactly the sends that used to go through the Edge Function: the signup/
 * sign-in OTP and the phone password-reset OTP.
 */
export async function sendAuthOtpSms(phone: string, text: string): Promise<{ messageId: string }> {
  const provider = process.env.SMS_PROVIDER ?? 'africastalking';
  const segments = Math.ceil(text.length / 160);
  const recipient = toE164(phone);
  try {
    const result = await sendSms(phone, text);
    await logAuthOtpDelivery({ recipient, provider, segments, status: 'sent' });
    return result;
  } catch (err) {
    await logAuthOtpDelivery({ recipient, provider, segments, status: 'failed', failureReason: String(err) });
    throw err;
  }
}
