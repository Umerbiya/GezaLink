/**
 * The one Better Auth instance, constructed.
 *
 * `packages/auth` deliberately exports a *factory* rather than an instance
 * (see its `index.ts` header): it must not depend on `@Gezalink/api`, because
 * `@Gezalink/api` depends on it. The instance is therefore assembled here, where
 * the SMS and email transports already live, and where both consumers can reach
 * it — the portal today, and the Fastify service from Phase 3, which mounts
 * `auth.handler` instead of importing a second copy.
 *
 * This is a deviation from the plan's §2.2, which puts the instance in
 * `apps/api/src/auth/index.ts`. That location cannot work for Phase 2: `apps/api`
 * is Phase 3's deliverable, and §2 requires the portal to reach identity
 * in-process rather than over HTTP, so the instance has to sit in a package both
 * surfaces already import. `@Gezalink/api` is that package.
 *
 * No `'use server'` here — this module exports an object, not Server Actions, and
 * marking it would make every property access an async RPC.
 */

import { AUTH_WINDOWS } from './auth-limits';
import { consumePasswordProof } from './login-lockout';
import { slidingWindowAllow } from './redis';
import { createGezalinkAuth, type GezalinkAuth } from '@Gezalink/auth';

import {
  sendAuthOtpEmail, sendEmailChangeConfirmation, sendEmailChangedNotice, sendPasswordChangedEmail, sendPasswordResetEmail, sendVerifyEmailLink, sendWelcomeEmail,
} from './email';
import { sendAuthOtpSms } from './sms';

declare const globalThis: {
  gezalinkAuth?: GezalinkAuth;
} & typeof global;

/**
 * Cached on `globalThis` for the same reason the Prisma client is: Next's dev
 * server re-evaluates modules on every edit, and a fresh Better Auth instance
 * per reload would re-read the JWKS table and lose its in-memory rate-limit
 * counters on every keystroke.
 */
export const auth: GezalinkAuth =
  globalThis.gezalinkAuth ??
  (globalThis.gezalinkAuth = createGezalinkAuth({
    // Phase 6: `sendAuthOtpSms`, not the bare `sendSms` transport — it restores
    // the `notification_logs` audit write `send-sms-hook` made for every phone
    // OTP (cost tracking / delivery debugging), which calling the transport
    // directly here had dropped since Phase 2.
    sendSms: sendAuthOtpSms,
    sendOtpEmail: sendAuthOtpEmail,
    sendPasswordResetEmail,
    sendVerifyEmailLink,
    sendWelcomeEmail,
    sendPasswordChangedEmail,
    sendEmailChangeConfirmation,
    sendEmailChangedNotice,
    // P4.1: second-factor roles only get a session from the code step, after the
    // login route proved the password.
    consumePasswordProof,
    allowPasswordGuess: (userId) => {
      const { key, limit, windowMs } = AUTH_WINDOWS.passwordSignIn;
      return slidingWindowAllow(`ratelimit:${key}:change:${userId}`, limit, windowMs);
    },
    allowProofSend: (userId) => {
      const { key, limit, windowMs } = AUTH_WINDOWS.otpRequest;
      return slidingWindowAllow(`ratelimit:${key}:proof:${userId}`, limit, windowMs, { failClosed: true });
    },
  }));
