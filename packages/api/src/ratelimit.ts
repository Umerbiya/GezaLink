import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// Create a new ratelimiter that allows 10 requests per 10 seconds
export const ratelimit = new Ratelimit({
  redis: Redis.fromEnv(),
  limiter: Ratelimit.slidingWindow(10, '10 s'),
  analytics: true,
  // Optional prefix for the keys
  prefix: '@upstash/ratelimit',
});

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

  const { success } = await ratelimit.limit(identifier);

  if (!success) {
    throw new Error('Rate limit exceeded. Please try again later.');
  }
}
