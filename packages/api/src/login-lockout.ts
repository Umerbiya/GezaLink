/**
 * Per-account failed-login lockout (P4.1, audit H2).
 *
 * The per-IP limiter in `ratelimit.ts` stops one address hammering the login form;
 * it does nothing against credential stuffing from rotating addresses. This counts
 * failures against the *account*: 5 wrong passwords inside 15 minutes lock that
 * email for 15 minutes, whichever IPs they came from.
 *
 * Keyed on the normalised email and counted for unknown emails too, so the
 * response never reveals whether an account exists.
 *
 * Fail open, like the rest of Redis use here (see `redis.ts`): an unreachable
 * Redis must not lock every staff member out. The portal refuses to boot in
 * production without `REDIS_URL`, so "no Redis" is a dev-only state.
 *
 * Trade-off accepted by the plan: someone who knows a super admin's email can
 * lock that account for 15 minutes. That is cheaper than the alternative.
 */

import { redisEval } from './redis';

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

const failKey = (email: string) => `loginfail:${email}`;
const lockKey = (email: string) => `loginlock:${email}`;

// INCR with a TTL set on the first failure; at the limit, set the lock and reset
// the counter. Returns 1 when this failure triggered the lock, else 0.
const RECORD_FAILURE = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
if n >= tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[1])
  redis.call('DEL', KEYS[1])
  return 1
end
return 0
`;

const normalise = (email: string) => email.trim().toLowerCase();

/** Milliseconds left on the lock, or 0 when the account is not locked. */
export async function loginLockRemainingMs(email: string): Promise<number> {
  const ttl = await redisEval(`return redis.call('PTTL', KEYS[1])`, [lockKey(normalise(email))]);
  return typeof ttl === 'number' && ttl > 0 ? ttl : 0;
}

/** Count one failed password. Returns `true` when this failure locked the account. */
export async function recordFailedLogin(email: string): Promise<boolean> {
  const e = normalise(email);
  const locked = await redisEval(
    RECORD_FAILURE,
    [failKey(e), lockKey(e)],
    [LOGIN_LOCK_MS, LOGIN_MAX_FAILURES],
  );
  return locked === 1;
}

/** A correct password resets the streak. */
export async function clearFailedLogins(email: string): Promise<void> {
  await redisEval(`return redis.call('DEL', KEYS[1])`, [failKey(normalise(email))]);
}

// ---------------------------------------------------------------------------
// Password proof for second-factor roles
// ---------------------------------------------------------------------------
//
// `/api/auth/login` verifies the password and sends the code; the code step
// (`/api/auth/verify-2fa`) mints the session. Better Auth's `/sign-in/email-otp`
// is also callable directly with nothing but a mailbox code, so the session hook
// asks for this one-shot proof that the password was checked for the same email
// in the last 10 minutes (the OTP lifetime). Unlike the lockout this fails
// CLOSED when Redis is configured but erroring: it guards money-handling roles.
// With no `REDIS_URL` at all (dev) nothing is demanded.

const PROOF_TTL_MS = 10 * 60 * 1000;
const proofKey = (email: string) => `pwproof:${normalise(email)}`;

export async function markPasswordVerified(email: string): Promise<void> {
  await redisEval(`return redis.call('SET', KEYS[1], '1', 'PX', ARGV[1])`, [proofKey(email)], [
    PROOF_TTL_MS,
  ]);
}

export async function consumePasswordProof(email: string): Promise<boolean> {
  if (!process.env.REDIS_URL) return true;
  const deleted = await redisEval(`return redis.call('DEL', KEYS[1])`, [proofKey(email)]);
  return deleted === 1;
}
