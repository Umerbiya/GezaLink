/**
 * Shared-store rate limits in front of Better Auth's own endpoints (S7.1, dec-8 M1).
 *
 * Better Auth is mounted twice: `apps/api` at `/v1/auth/*` (the app) and the portal at `/api/auth/*` (the browser). Both call
 * `authRequestAllowed` before they hand a POST to `auth.handler`, so there is one table and one set of numbers. Better Auth's own
 * limiter is in memory, per process and per IP only, so without this one IP could have Gezalink text thousands of codes a day to any
 * numbers it liked (SMS pumping: the sender pays per text), and a number could be texted without bound from many IPs. Windows are
 * keyed by the phone number or email the request names and, more loosely, by IP (many Ethiopian mobile users share one carrier IP,
 * so the IP window is wide and the per-identifier one is the real bound).
 *
 * Every key below is a real Better Auth 1.7.30 path (`auth-limits-coverage.test.ts` lists the live endpoints and fails on a path that
 * sends or checks a code and has no rule). A POST with no rule still meets `GENERIC_POST_LIMIT` per IP: deny by default.
 *
 * A rule with `failClosed` guards a request that sends an SMS or an email, which costs money. When Redis cannot be asked it answers
 * "no" (`slidingWindowAllow`'s `failClosed` option); every other rule fails open, like the rest of the limiters (`redis.ts`).
 */

import { slidingWindowAllow } from './redis';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface AuthWindow {
  key: string;
  limit: number;
  windowMs: number;
}

/**
 * The named windows. `public/rate-limit.ts` reads the same objects for the Server Actions, so a key has one definition (COMP-002).
 * `account-create` was 2 an hour there and 3 here on the same Redis key; the wider of the two is kept so a mistyped sign-up retry
 * from the app is not refused.
 */
export const AUTH_WINDOWS = {
  otpRequest: { key: 'otp-request', limit: 3, windowMs: 10 * MINUTE },
  otpRequestDay: { key: 'otp-request-day', limit: 10, windowMs: DAY },
  otpRequestIp: { key: 'otp-request-ip', limit: 30, windowMs: HOUR },
  otpVerify: { key: 'otp-verify', limit: 5, windowMs: 10 * MINUTE },
  otpVerifyIp: { key: 'otp-verify-ip', limit: 60, windowMs: HOUR },
  emailOtpRequest: { key: 'email-otp-request', limit: 3, windowMs: 10 * MINUTE },
  emailOtpRequestDay: { key: 'email-otp-request-day', limit: 10, windowMs: DAY },
  emailOtpRequestIp: { key: 'email-otp-request-ip', limit: 30, windowMs: HOUR },
  emailOtpVerify: { key: 'email-otp-verify', limit: 5, windowMs: 10 * MINUTE },
  emailOtpVerifyIp: { key: 'email-otp-verify-ip', limit: 60, windowMs: HOUR },
  accountCreate: { key: 'account-create', limit: 3, windowMs: HOUR },
  accountCreateIp: { key: 'account-create-ip', limit: 20, windowMs: HOUR },
  passwordSignIn: { key: 'password-signin', limit: 10, windowMs: 10 * MINUTE },
  passwordSignInIp: { key: 'password-signin-ip', limit: 100, windowMs: HOUR },
  passwordReset: { key: 'password-reset', limit: 3, windowMs: 15 * MINUTE },
  passwordResetDay: { key: 'password-reset-day', limit: 10, windowMs: DAY },
  passwordResetIp: { key: 'password-reset-ip', limit: 30, windowMs: HOUR },
  passwordResetSms: { key: 'password-reset-sms', limit: 3, windowMs: 15 * MINUTE },
  passwordResetSmsDay: { key: 'password-reset-sms-day', limit: 10, windowMs: DAY },
  passwordResetSmsIp: { key: 'password-reset-sms-ip', limit: 30, windowMs: HOUR },
  passwordResetVerify: { key: 'password-reset-verify', limit: 5, windowMs: 10 * MINUTE },
  passwordResetVerifyIp: { key: 'password-reset-verify-ip', limit: 60, windowMs: HOUR },
  passwordChangeIp: { key: 'password-change-ip', limit: 30, windowMs: HOUR },
  verifyEmailRequest: { key: 'verify-email-request', limit: 3, windowMs: 10 * MINUTE },
  verifyEmailRequestDay: { key: 'verify-email-request-day', limit: 10, windowMs: DAY },
  verifyEmailRequestIp: { key: 'verify-email-request-ip', limit: 30, windowMs: HOUR },
  emailChangeRequest: { key: 'email-change-request', limit: 3, windowMs: 10 * MINUTE },
  emailChangeRequestDay: { key: 'email-change-request-day', limit: 10, windowMs: DAY },
  emailChangeRequestIp: { key: 'email-change-request-ip', limit: 30, windowMs: HOUR },
} as const satisfies Record<string, AuthWindow>;

const W = AUTH_WINDOWS;

/**
 * A POST under the auth base path that has no rule below. Wide, because it also counts sign-out and profile updates from users
 * behind one carrier IP; the paths that cost money all have their own rule.
 */
export const GENERIC_POST_LIMIT: AuthWindow = { key: 'auth-generic-ip', limit: 300, windowMs: HOUR };

/** Where the identifier sits in the request body; `null` means the request names no one (a reset token), so only the IP window applies. */
export type AuthLimitField = 'phoneNumber' | 'email' | 'newEmail' | null;

export interface AuthLimitRule {
  field: AuthLimitField;
  perId: AuthWindow[];
  perIp: AuthWindow;
  /** The request sends an SMS or an email: refuse when the shared store cannot be asked. */
  failClosed?: boolean;
}

/** Path (after the auth base path: `/v1/auth` on the API, `/api/auth` on the portal) -> its windows. */
export const AUTH_LIMITS: Record<string, AuthLimitRule> = {
  // phone: sends an SMS
  '/phone-number/send-otp': { field: 'phoneNumber', perId: [W.otpRequest, W.otpRequestDay], perIp: W.otpRequestIp, failClosed: true },
  '/phone-number/request-password-reset': {
    field: 'phoneNumber',
    perId: [W.passwordResetSms, W.passwordResetSmsDay],
    perIp: W.passwordResetSmsIp,
    failClosed: true,
  },
  // phone: checks a code or a password
  '/phone-number/verify': { field: 'phoneNumber', perId: [W.otpVerify], perIp: W.otpVerifyIp },
  '/phone-number/reset-password': { field: 'phoneNumber', perId: [W.passwordResetVerify], perIp: W.passwordResetVerifyIp },
  '/sign-in/phone-number': { field: 'phoneNumber', perId: [W.passwordSignIn], perIp: W.passwordSignInIp },

  // a code to the account's own email or phone (identity-proof.ts); the account is the session's, limited there
  '/identity-proof/send-code': { field: null, perId: [], perIp: W.otpRequestIp, failClosed: true },

  // email OTP: sends an email
  '/email-otp/send-verification-otp': {
    field: 'email',
    perId: [W.emailOtpRequest, W.emailOtpRequestDay],
    perIp: W.emailOtpRequestIp,
    failClosed: true,
  },
  '/email-otp/request-password-reset': {
    field: 'email',
    perId: [W.passwordReset, W.passwordResetDay],
    perIp: W.passwordResetIp,
    failClosed: true,
  },
  '/forget-password/email-otp': { field: 'email', perId: [W.passwordReset, W.passwordResetDay], perIp: W.passwordResetIp, failClosed: true },
  '/email-otp/request-email-change': {
    field: 'newEmail',
    perId: [W.emailChangeRequest, W.emailChangeRequestDay],
    perIp: W.emailChangeRequestIp,
    failClosed: true,
  },
  // email OTP: checks a code
  '/email-otp/check-verification-otp': { field: 'email', perId: [W.emailOtpVerify], perIp: W.emailOtpVerifyIp },
  '/email-otp/verify-email': { field: 'email', perId: [W.emailOtpVerify], perIp: W.emailOtpVerifyIp },
  '/sign-in/email-otp': { field: 'email', perId: [W.emailOtpVerify], perIp: W.emailOtpVerifyIp },
  '/email-otp/change-email': { field: 'newEmail', perId: [W.emailOtpVerify], perIp: W.emailOtpVerifyIp },
  '/email-otp/reset-password': { field: 'email', perId: [W.passwordResetVerify], perIp: W.passwordResetVerifyIp },

  // email and password
  '/sign-up/email': { field: 'email', perId: [W.accountCreate], perIp: W.accountCreateIp },
  '/sign-in/email': { field: 'email', perId: [W.passwordSignIn], perIp: W.passwordSignInIp },
  // checks the current password; the request names no one (the session does)
  '/change-password': { field: null, perId: [], perIp: W.passwordChangeIp },
  '/request-password-reset': { field: 'email', perId: [W.passwordReset, W.passwordResetDay], perIp: W.passwordResetIp, failClosed: true },
  // the token is the secret, so there is no one to key on
  '/reset-password': { field: null, perId: [], perIp: W.passwordResetVerifyIp },
  '/send-verification-email': {
    field: 'email',
    perId: [W.verifyEmailRequest, W.verifyEmailRequestDay],
    perIp: W.verifyEmailRequestIp,
    failClosed: true,
  },
};

/** Paths no limit touches: OAuth round trips, key material and the session read the whole product leans on. */
const UNLIMITED_EXACT = new Set(['/jwks', '/token', '/get-session']);
const UNLIMITED_PREFIX = '/callback/';

/**
 * The form a path is matched in: percent-decoded, lower-cased, one leading slash, no repeated or trailing slash. Better Auth's
 * router would not serve `/PHONE-NUMBER/send-otp/` or `//phone-number/send-otp`, but a limiter that matches exactly leaves the
 * door open the day it does, so every variant lands on the same rule.
 */
export function normalizeAuthPath(path: string): string {
  let p = path.split('?')[0] ?? '';
  try {
    p = decodeURIComponent(p);
  } catch {
    // keep the raw text: a malformed escape is no better than the path it was in
  }
  p = `/${p.toLowerCase()}`.replace(/\/{2,}/g, '/');
  return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
}

/**
 * A POST the limiter can read. Better Auth also takes form bodies on some endpoints (`/sign-in/email`), and the limiter reads
 * JSON only, so a form post skipped the per-account window. Every client here sends JSON; anything else with a body is refused.
 * The OAuth callback is the provider's request, not ours.
 */
export function authContentTypeAllowed(path: string, contentType: string | null, hasBody: boolean): boolean {
  if (!hasBody || normalizeAuthPath(path).startsWith(UNLIMITED_PREFIX)) return true;
  return (contentType ?? '').split(';')[0]!.trim().toLowerCase() === 'application/json';
}

export type Allow = (key: string, limit: number, windowMs: number, opts?: { failClosed?: boolean }) => Promise<boolean>;

const identifierOf = (field: Exclude<AuthLimitField, null>, raw: string): string =>
  field === 'phoneNumber' ? raw.replace(/\D/g, '').slice(-9) : raw.trim().toLowerCase();

/**
 * `true` when the request may go on to Better Auth. Callers ask for POSTs only (a GET is never limited). `path` is the part after
 * the auth base path (no query); `body` the parsed JSON body. An identifier is normalised (trimmed, lower-cased; a phone keeps only
 * its last nine digits) so `+251 911…` and `0911…` spellings share one window. A request without the field is left to Better Auth,
 * which refuses it; only the IP window applies to it.
 */
export async function authRequestAllowed(path: string, body: unknown, ip: string, allow: Allow = slidingWindowAllow): Promise<boolean> {
  const p = normalizeAuthPath(path);
  if (UNLIMITED_EXACT.has(p) || p.startsWith(UNLIMITED_PREFIX)) return true;

  const rule = AUTH_LIMITS[p];
  if (!rule) {
    return allow(`ratelimit:${GENERIC_POST_LIMIT.key}:${ip}`, GENERIC_POST_LIMIT.limit, GENERIC_POST_LIMIT.windowMs);
  }

  const opts = rule.failClosed ? { failClosed: true } : undefined;
  if (!(await allow(`ratelimit:${rule.perIp.key}:${ip}`, rule.perIp.limit, rule.perIp.windowMs, opts))) return false;
  if (rule.field === null) return true;
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>)[rule.field] : undefined;
  if (typeof raw !== 'string' || raw.trim() === '') return true;
  const id = identifierOf(rule.field, raw);
  for (const w of rule.perId) {
    if (!(await allow(`ratelimit:${w.key}:${id}`, w.limit, w.windowMs, opts))) return false;
  }
  return true;
}
