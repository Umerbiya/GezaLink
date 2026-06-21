import { Redis } from '@upstash/redis';
import { Ratelimit } from '@upstash/ratelimit';
import { headers } from 'next/headers';

// Make sure UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set in .env
let redis: Redis | null = null;
try {
  redis = Redis.fromEnv();
} catch (e) {
  console.warn('Upstash Redis not configured, rate limiting will be bypassed locally.');
}

const getIp = async () => {
  const h = await headers();
  return h.get('x-forwarded-for') ?? '127.0.0.1';
};

// 3 requests per 10 minutes per IP
export const otpRequestLimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(3, '10 m'),
      analytics: true,
    })
  : null;

// 5 attempts per 10 minutes per phone
export const otpVerifyLimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(5, '10 m'),
      analytics: true,
    })
  : null;

// 10 requests per 1 hour per session (for file upload URLs)
export const fileUploadLimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(10, '1 h'),
      analytics: true,
    })
  : null;

// 60 requests per 1 minute per IP (Search API)
export const searchApiLimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(60, '1 m'),
      analytics: true,
    })
  : null;

// 2 accounts per 1 hour per IP
export const accountCreateLimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(2, '1 h'),
      analytics: true,
    })
  : null;

export async function checkRateLimit(limit: Ratelimit | null, identifier: string | undefined = undefined) {
  if (!limit) return; // bypass if not configured
  
  const id = identifier ?? await getIp();
  const { success } = await limit.limit(id);
  if (!success) {
    throw new Error('Too many requests. Please try again later.');
  }
}
