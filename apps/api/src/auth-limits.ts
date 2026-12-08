/**
 * Shared-store rate limits in front of Better Auth's own endpoints (S7.1).
 *
 * The app signs up and signs in through `/v1/auth/*`, which `server.ts` hands straight to Better Auth. Better Auth's limiter is in
 * memory, per process and per IP only (3 OTP texts a minute), so before S7.1 one IP could have Gezalink text ~4,000 codes a day to
 * any numbers it liked (SMS pumping: the sender pays per text), and a number could be texted without bound from many IPs. The portal's
 * Server Actions already go through `public/rate-limit.ts`; these are the same sliding windows on the same Redis, keyed by the
 * phone number or email the request names and, more loosely, by IP (many Ethiopian mobile users share one carrier IP, so the IP
 * window is wide and the per-identifier one is the real bound).
 *
 * Fail open when Redis is absent, like every limiter here (`redis.ts`); the in-memory Better Auth limiter stays as the backstop.
 */

import { slidingWindowAllow } from '@Gezalink/api/redis';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

interface Window {
  key: string;
  limit: number;
  windowMs: number;
}

/** Path (after `/v1/auth`) -> the body field that names the person, and the windows on it and on the IP. */
export const AUTH_LIMITS: Record<string, { field: 'phoneNumber' | 'email'; perId: Window[]; perIp: Window }> = {
  '/phone-number/send-otp': {
    field: 'phoneNumber',
    perId: [
      { key: 'otp-request', limit: 3, windowMs: 10 * MINUTE },
      { key: 'otp-request-day', limit: 10, windowMs: DAY },
    ],
    perIp: { key: 'otp-request-ip', limit: 30, windowMs: HOUR },
  },
  '/phone-number/verify': {
    field: 'phoneNumber',
    perId: [{ key: 'otp-verify', limit: 5, windowMs: 10 * MINUTE }],
    perIp: { key: 'otp-verify-ip', limit: 60, windowMs: HOUR },
  },
  '/email-otp/send-verification-otp': {
    field: 'email',
    perId: [
      { key: 'email-otp-request', limit: 3, windowMs: 10 * MINUTE },
      { key: 'email-otp-request-day', limit: 10, windowMs: DAY },
    ],
    perIp: { key: 'email-otp-request-ip', limit: 30, windowMs: HOUR },
  },
  '/sign-up/email': {
    field: 'email',
    perId: [{ key: 'account-create', limit: 3, windowMs: HOUR }],
    perIp: { key: 'account-create-ip', limit: 20, windowMs: HOUR },
  },
  '/sign-in/email': {
    field: 'email',
    perId: [{ key: 'password-signin', limit: 10, windowMs: 10 * MINUTE }],
    perIp: { key: 'password-signin-ip', limit: 100, windowMs: HOUR },
  },
  '/forget-password': {
    field: 'email',
    perId: [{ key: 'password-reset', limit: 3, windowMs: 15 * MINUTE }],
    perIp: { key: 'password-reset-ip', limit: 30, windowMs: HOUR },
  },
};

type Allow = (key: string, limit: number, windowMs: number) => Promise<boolean>;

/**
 * `true` when the request may go on to Better Auth. `path` is the part after `/v1/auth` (no query); `body` the parsed JSON body.
 * An identifier is normalised (trimmed, lower-cased; a phone keeps only its digits) so `+251 911…` and `0911…`-style spacing variants
 * share one window. A request without the field is left to Better Auth, which refuses it.
 */
export async function authRequestAllowed(path: string, body: unknown, ip: string, allow: Allow = slidingWindowAllow): Promise<boolean> {
  const rule = AUTH_LIMITS[path];
  if (!rule) return true;
  if (!(await allow(`ratelimit:${rule.perIp.key}:${ip}`, rule.perIp.limit, rule.perIp.windowMs))) return false;
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>)[rule.field] : undefined;
  if (typeof raw !== 'string' || raw.trim() === '') return true;
  const id = rule.field === 'phoneNumber' ? raw.replace(/\D/g, '').slice(-9) : raw.trim().toLowerCase();
  for (const w of rule.perId) {
    if (!(await allow(`ratelimit:${w.key}:${id}`, w.limit, w.windowMs))) return false;
  }
  return true;
}
