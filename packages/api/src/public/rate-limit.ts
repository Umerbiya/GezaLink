import { Redis } from '@upstash/redis';
import { Ratelimit } from '@upstash/ratelimit';
import { headers } from 'next/headers';

let _redis: Redis | null = null;
let _redisInitialized = false;

function getRedis() {
  if (!_redisInitialized) {
    _redisInitialized = true;
    try {
      _redis = Redis.fromEnv();
    } catch (e) {
      console.warn('Upstash Redis not configured, rate limiting will be bypassed locally.');
    }
  }
  return _redis;
}

const getIp = async () => {
  const h = await headers();
  return h.get('x-forwarded-for') ?? '127.0.0.1';
};

let _otpRequestLimit: Ratelimit | null = null;
export function getOtpRequestLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_otpRequestLimit) {
    _otpRequestLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(3, '10 m'), analytics: true });
  }
  return _otpRequestLimit;
}

let _otpVerifyLimit: Ratelimit | null = null;
export function getOtpVerifyLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_otpVerifyLimit) {
    _otpVerifyLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(5, '10 m'), analytics: true });
  }
  return _otpVerifyLimit;
}

let _fileUploadLimit: Ratelimit | null = null;
export function getFileUploadLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_fileUploadLimit) {
    _fileUploadLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(10, '1 h'), analytics: true });
  }
  return _fileUploadLimit;
}

let _searchApiLimit: Ratelimit | null = null;
export function getSearchApiLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_searchApiLimit) {
    _searchApiLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(60, '1 m'), analytics: true });
  }
  return _searchApiLimit;
}

let _accountCreateLimit: Ratelimit | null = null;
export function getAccountCreateLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_accountCreateLimit) {
    _accountCreateLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(2, '1 h'), analytics: true });
  }
  return _accountCreateLimit;
}

// Password sign-in: 10 attempts per identifier/IP per 10 minutes.
let _passwordSignInLimit: Ratelimit | null = null;
export function getPasswordSignInLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_passwordSignInLimit) {
    _passwordSignInLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(10, '10 m'), analytics: true });
  }
  return _passwordSignInLimit;
}

// Password-reset requests: 3 per identifier/IP per 15 minutes.
let _passwordResetLimit: Ratelimit | null = null;
export function getPasswordResetLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_passwordResetLimit) {
    _passwordResetLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(3, '15 m'), analytics: true });
  }
  return _passwordResetLimit;
}

// Max 5 lead submissions per IP per hour.
// Independent of the per-phone velocity check in createContactAttempt (which is DB-level).
// Together they enforce both IP-level and phone-level abuse prevention (§6.2).
let _leadSubmitLimit: Ratelimit | null = null;
export function getLeadSubmitLimit() {
  const r = getRedis();
  if (!r) return null;
  if (!_leadSubmitLimit) {
    _leadSubmitLimit = new Ratelimit({ redis: r, limiter: Ratelimit.slidingWindow(5, '1 h'), analytics: true });
  }
  return _leadSubmitLimit;
}

export async function checkRateLimit(limit: Ratelimit | null, identifier: string | undefined = undefined) {
  if (!limit) return; // bypass if not configured
  
  const id = identifier ?? await getIp();
  let success = true;
  try {
    const result = await limit.limit(id);
    success = result.success;
  } catch (error) {
    console.warn('Rate limit check failed (infrastructure error), bypassing rate limiting:', error);
    return; // fail open
  }

  if (!success) {
    const error = new Error('Too many requests. Please try again later.');
    error.name = 'RateLimitError';
    throw error;
  }
}
