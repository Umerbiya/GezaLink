/**
 * Proof that the person holding a session owns the account, asked before its phone number or sign-in email changes: both are
 * ways to reset the password, so a session alone would be enough to take the account over (pre-staging review, finding 5).
 *
 * An account with a password gives `currentPassword`. One without (Google, or a one-time-code sign-up) gives `identityCode`,
 * sent by `POST /identity-proof/send-code` to the email or phone it ALREADY has, never to the new one.
 */
import { createHash, randomInt } from 'node:crypto';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, sensitiveSessionMiddleware } from 'better-auth/api';

import { hasCredential, verifyCredential } from './admin';
import { isSyntheticPhoneEmail } from './identity';

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_ATTEMPTS = 3;

type ProofUser = {
  id: string;
  email: string;
  emailVerified: boolean;
  phoneNumber?: string | null;
  phoneNumberVerified?: boolean | null;
};

type VerificationStore = {
  createVerificationValue: (v: { identifier: string; value: string; expiresAt: Date }) => Promise<unknown>;
  consumeVerificationValue: (identifier: string) => Promise<{ value: string; expiresAt: Date } | null>;
  deleteVerificationByIdentifier: (identifier: string) => Promise<unknown>;
};

type ProofTransports = {
  sendSms: (phone: string, text: string) => Promise<unknown>;
  sendOtpEmail: (email: string, otp: string, kind: 'verify') => Promise<unknown>;
  allowPasswordGuess?: (userId: string) => Promise<boolean>;
  allowProofSend?: (userId: string) => Promise<boolean>;
};

const identifierFor = (userId: string) => `identity-proof-${userId}`;
const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');

/** `code` is what clients act on; `message` is what an app too old to know the code shows the person. */
const refuse = (status: 'FORBIDDEN' | 'BAD_REQUEST' | 'TOO_MANY_REQUESTS', code: string, message: string) =>
  new APIError(status, { code, message });

/** Throws unless the request carries the proof this account can give. */
export async function requireIdentityProof(
  store: VerificationStore,
  userId: string,
  body: unknown,
  transports: Pick<ProofTransports, 'allowPasswordGuess'>,
): Promise<void> {
  const { currentPassword, identityCode } = (body ?? {}) as { currentPassword?: unknown; identityCode?: unknown };

  if (await hasCredential(userId)) {
    if (typeof currentPassword !== 'string' || !currentPassword) {
      throw refuse('FORBIDDEN', 'password_required', 'Your current password is needed for this change. If there is no field for it, update the app.');
    }
    if (transports.allowPasswordGuess && !(await transports.allowPasswordGuess(userId))) {
      throw refuse('TOO_MANY_REQUESTS', 'rate_limited', 'Too many attempts. Please try again later.');
    }
    if (!(await verifyCredential(userId, currentPassword))) throw refuse('FORBIDDEN', 'invalid_password', 'That password is not correct.');
    return;
  }

  if (typeof identityCode !== 'string' || !identityCode) {
    throw refuse('FORBIDDEN', 'code_required', 'A confirmation code is needed for this change. If there is no field for it, update the app.');
  }
  // Consumed and written back, so of two guesses made at once only one is compared. A right code stays until the change succeeds:
  // a mistyped SMS code for the new number must not cost the person this one too.
  const identifier = identifierFor(userId);
  const row = await store.consumeVerificationValue(identifier);
  if (row) {
    const [hash, used] = row.value.split(':');
    const right = hashOf(identityCode.trim()) === hash;
    const attempts = Number(used) + (right ? 0 : 1);
    if (attempts < CODE_ATTEMPTS) await store.createVerificationValue({ identifier, value: `${hash}:${attempts}`, expiresAt: row.expiresAt });
    if (right) return;
  }
  throw refuse('FORBIDDEN', 'invalid_code', 'That confirmation code is wrong or has expired.');
}

export function identityProof(transports: ProofTransports) {
  return {
    id: 'gezalink-identity-proof',
    endpoints: {
      sendIdentityProofCode: createAuthEndpoint(
        '/identity-proof/send-code',
        { method: 'POST', use: [sensitiveSessionMiddleware] },
        async (ctx) => {
          const user = ctx.context.session.user as ProofUser;
          if (await hasCredential(user.id)) throw refuse('BAD_REQUEST', 'password_required', 'Use your current password.');
          const email = user.emailVerified && !isSyntheticPhoneEmail(user.email) ? user.email : null;
          const phone = !email && user.phoneNumberVerified ? user.phoneNumber : null;
          if (!email && !phone) throw refuse('BAD_REQUEST', 'no_proof_channel', 'Please contact support to make this change.');
          if (transports.allowProofSend && !(await transports.allowProofSend(user.id))) {
            throw refuse('TOO_MANY_REQUESTS', 'rate_limited', 'Too many codes requested. Please try again later.');
          }

          const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
          const store = ctx.context.internalAdapter as unknown as VerificationStore;
          await store.deleteVerificationByIdentifier(identifierFor(user.id));
          await store.createVerificationValue({ identifier: identifierFor(user.id), value: `${hashOf(code)}:0`, expiresAt: new Date(Date.now() + CODE_TTL_MS) });
          if (email) await transports.sendOtpEmail(email, code, 'verify');
          else await transports.sendSms(phone!, `Your Gezalink code to change your account is ${code}. Do not share it.`);
          return ctx.json({ channel: email ? ('email' as const) : ('phone' as const) });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}

/** Spends the code once the change it was asked for has gone through. */
export async function spendIdentityCode(store: unknown, userId: string): Promise<void> {
  await (store as VerificationStore).deleteVerificationByIdentifier(identifierFor(userId));
}
