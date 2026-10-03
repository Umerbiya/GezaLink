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

import { createGezalinkAuth, type GezalinkAuth } from '@Gezalink/auth';

import { linkCustomerToProfile } from './domain/customers';
import { sendAuthOtpEmail, sendPasswordResetEmail, sendVerifyEmailLink } from './email';
import { logger } from './logger';
import { sendAuthOtpSms } from './sms';

/**
 * Adopt a signing-in person's guest history (workflow rewrite, Phase 2.2).
 *
 * `_link_customer_profile` matches on a **verified** phone or email and nothing
 * else, which is the whole point of replacing `adopt_guest_activity` — that
 * function linked any `leads` row whose contact shared the last nine digits of
 * an *unverified* phone (`workflow_diagnosis.md` §6.6). It also replaces the
 * portal's `runHistoricalAdoptionSync`, which ran from the browser after sign-in
 * and wrote `Lead.authenticated_prospect_id` / `ShowingRequest.client_id`
 * directly; the hook runs server-side on every path that mints a session, so
 * there is nothing for a client to forget to call.
 *
 * Best effort by design, and logged rather than thrown: Better Auth aborts the
 * sign-in if a `databaseHooks` callback raises, and failing to adopt history is
 * not a reason to lock someone out. The RPCs that create work call
 * `_find_or_create_customer`/`_actor_customer` themselves, both of which link
 * again, so a missed hook self-heals on the customer's next action.
 */
async function adoptCustomerHistory(profileId: string): Promise<void> {
  try {
    const customerId = await linkCustomerToProfile(profileId);
    if (customerId) {
      logger.info({ action: 'linkCustomerToProfile', profile_id: profileId, customer_id: customerId });
    }
  } catch (error) {
    logger.error({
      action: 'linkCustomerToProfile',
      profile_id: profileId,
      error_type: error instanceof Error ? error.name : 'unknown',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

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
    // Phase 2.2: fires on sign-in, sign-up and phone verification.
    linkCustomerToProfile: adoptCustomerHistory,
  }));
