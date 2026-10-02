/**
 * The global rate limiter — migration plan §3.6.
 *
 * > `enforceRatelimit()` uses Upstash REST and no-ops without env vars. Swap to
 * > the **self-hosted Redis** in Compose via `ioredis` + `@fastify/rate-limit`,
 * > keeping the same exported signature and the same silent-no-op-in-dev
 * > behaviour. Drop `@upstash/*` from `packages/api`.
 *
 * Done. The store, the algorithm and the failure policy are in `./redis.ts`; all
 * that is left here is the window this limiter was configured with and the error
 * it throws.
 *
 * Three properties kept deliberately:
 *
 * - **Same signature, same throw.** `enforceRatelimit(identifier)` returns void
 *   and throws `Error('Rate limit exceeded. Please try again later.')`. Callers
 *   catch by behaviour, not by type, so this is a drop-in.
 * - **Same window.** 10 requests per 10 seconds, which is what
 *   `Ratelimit.slidingWindow(10, '10 s')` meant. The algorithm in `./redis.ts` is
 *   a real sliding window for exactly this reason — a fixed window would have
 *   silently doubled it.
 * - **Silent no-op when unconfigured.** No `REDIS_URL`, no limiting, no log spam.
 *   `apps/api/src/env.ts` does the shouting, once, at boot, in production only.
 */

import { slidingWindowAllow } from './redis';

const LIMIT = 10;
const WINDOW_MS = 10_000;

/**
 * Validates a request against the ratelimiter.
 *
 * @param identifier The unique identifier for the user (e.g. user ID or IP address)
 * @throws Error if the ratelimit is exceeded
 */
export async function enforceRatelimit(identifier: string): Promise<void> {
  const allowed = await slidingWindowAllow(`ratelimit:${identifier}`, LIMIT, WINDOW_MS);
  if (!allowed) {
    throw new Error('Rate limit exceeded. Please try again later.');
  }
}
