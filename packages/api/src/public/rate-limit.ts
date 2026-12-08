/**
 * The eight named rate limits on the marketplace's sensitive paths — migration
 * plan §3.6's second half.
 *
 * Was `@upstash/redis` + `@upstash/ratelimit`; now the self-hosted Redis in
 * `../redis.ts`. **The exported surface is unchanged** — eight `getXLimit()`
 * factories and `checkRateLimit(limit, identifier?)` — because five call sites
 * (`public/auth.ts`, `owner-media.ts`, `search.ts`, `find-me.ts`,
 * `contact-attempt.ts`) destructure exactly that, and a limiter swap should not be
 * visible to any of them.
 *
 * Every window is transcribed from the Upstash call it replaces, so no limit
 * changes value:
 *
 *     getOtpRequestLimit       slidingWindow(3,  '10 m')
 *     getOtpVerifyLimit        slidingWindow(5,  '10 m')
 *     getFileUploadLimit       slidingWindow(10, '1 h')
 *     getSearchApiLimit        slidingWindow(60, '1 m')
 *     getAccountCreateLimit    slidingWindow(2,  '1 h')
 *     getPasswordSignInLimit   slidingWindow(10, '10 m')
 *     getPasswordResetLimit    slidingWindow(3,  '15 m')
 *     getInquirySubmitLimit       slidingWindow(5,  '1 h')
 *
 * Two things changed shape rather than behaviour:
 *
 * - **A `Limit` is now a plain descriptor**, not a live Upstash client. There is
 *   nothing to construct and nothing to memoise, so the eight `let _x: Ratelimit |
 *   null` singletons are gone. `getXLimit()` still returns `null` when Redis is
 *   unconfigured, because `checkRateLimit(null)` returning early is how every call
 *   site already expresses "bypass in dev".
 *
 * - **`next/headers` is imported lazily.** It was a top-level import, which made
 *   this module unloadable outside a Next request scope — and therefore
 *   unloadable from the Fastify service (Phase 3) and the scheduler (Phase 9),
 *   both of which import modules that import this one. The IP fallback is only
 *   reached when a caller passes no identifier, so the import can happen there.
 *   Same reasoning as `sms.ts` in phase-2-findings §3.1.
 *
 * Failure policy is `../redis.ts`'s: fail **open**. Unchanged from the Upstash
 * implementation, which caught and returned.
 */

import { slidingWindowAllow } from '../redis';
import { clientIpFrom } from '../ratelimit';
import { AUTH_WINDOWS } from '../auth-limits';

/**
 * A window, not a client. `null` means "Redis is not configured, bypass" — the
 * same signal the Upstash version used.
 */
export type Limit = { key: string; limit: number; windowMs: number };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * `REDIS_URL` absent → every factory returns `null` → `checkRateLimit` bypasses.
 * Checked per call rather than memoised so a test (or a container that gets its
 * env late) is not stuck with the answer from the first call.
 */
const configured = (): boolean => Boolean(process.env.REDIS_URL);

const limit = (key: string, count: number, windowMs: number): Limit | null =>
  configured() ? { key, limit: count, windowMs } : null;

// The auth windows are defined once, in `auth-limits.ts`, which the REST and portal auth handlers also read (dec-8 M1, COMP-002).
const shared = ({ key, limit: count, windowMs }: { key: string; limit: number; windowMs: number }): Limit | null => limit(key, count, windowMs);

export const getOtpRequestLimit = (): Limit | null => shared(AUTH_WINDOWS.otpRequest);
export const getOtpVerifyLimit = (): Limit | null => shared(AUTH_WINDOWS.otpVerify);
export const getFileUploadLimit = (): Limit | null => limit('file-upload', 10, HOUR);
export const getSearchApiLimit = (): Limit | null => limit('search-api', 60, MINUTE);
export const getAccountCreateLimit = (): Limit | null => shared(AUTH_WINDOWS.accountCreate);
export const getPasswordSignInLimit = (): Limit | null => shared(AUTH_WINDOWS.passwordSignIn);
export const getPasswordResetLimit = (): Limit | null => shared(AUTH_WINDOWS.passwordReset);

/**
 * Max 5 inquiry submissions per IP per hour.
 *
 */
export const getInquirySubmitLimit = (): Limit | null => limit('inquiry-submit', 5, HOUR);

/** Max 5 listing reports per user (or per IP, for a guest) per hour (P3.7). */
export const getListingReportLimit = (): Limit | null => limit('listing-report', 5, HOUR);
/** S5.4: a browser's or a device's impression and detail-view batches (`recordListingEvents`), each up to 50 events. */
export const getListingEventsLimit = (): Limit | null => limit('listing-events', 120, MINUTE);

/**
 * The caller's IP, for limits that are not keyed by user.
 *
 * `next/headers` is imported here rather than at module scope so this module can
 * be loaded outside a Next request (see the header). Outside one, there is no
 * request to attribute, so the limit degrades to a shared bucket — which is why
 * every non-Next caller should pass an explicit identifier.
 */
async function getIp(): Promise<string> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    return clientIpFrom(h.get('x-forwarded-for')); // S7.1: the hop the edge proxy appended, not the client-supplied first one
  } catch {
    return 'unknown';
  }
}

/**
 * Enforce one named limit.
 *
 * @throws Error with `name === 'RateLimitError'` when exceeded — the five call
 * sites match on that name, so it is part of the contract.
 */
export async function checkRateLimit(
  limitSpec: Limit | null,
  identifier: string | undefined = undefined,
): Promise<void> {
  if (!limitSpec) return; // bypass if not configured

  const id = identifier ?? (await getIp());
  const allowed = await slidingWindowAllow(
    `ratelimit:${limitSpec.key}:${id}`,
    limitSpec.limit,
    limitSpec.windowMs,
  );

  if (!allowed) {
    const error = new Error('Too many requests. Please try again later.');
    error.name = 'RateLimitError';
    throw error;
  }
}
