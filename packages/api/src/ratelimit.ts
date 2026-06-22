import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

let _ratelimit: Ratelimit | null = null;

function getRatelimit() {
  if (!_ratelimit) {
    _ratelimit = new Ratelimit({
      redis: Redis.fromEnv(),
      limiter: Ratelimit.slidingWindow(10, '10 s'),
      analytics: true,
      prefix: '@upstash/ratelimit',
    });
  }
  return _ratelimit;
}

/**
 * Validates a request against the ratelimiter.
 * @param identifier The unique identifier for the user (e.g., user ID or IP address)
 * @throws Error if the ratelimit is exceeded
 */
export async function enforceRatelimit(identifier: string) {
  // If Upstash isn't configured, bypass the ratelimit (useful for local dev)
  if (!process.env.UPSTASH_REDIS_REST_URL) {
    return;
  }

  const { success } = await getRatelimit().limit(identifier);

  if (!success) {
    throw new Error('Rate limit exceeded. Please try again later.');
  }
}
