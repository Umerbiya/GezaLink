/**
 * Better Auth — the identity layer that replaces Supabase Auth (GoTrue).
 *
 * Migration plan §2.2. Three deviations from the plan's snippet, each for a
 * reason worth stating:
 *
 * 1. **This is a factory, not the instance.** The plan puts the instance in
 *    `apps/api/src/auth/index.ts`, which is Phase 3's deliverable and does not
 *    exist yet — and even once it does, §2 requires the *portal* to reach
 *    identity in-process rather than over HTTP. One instance therefore has to be
 *    importable from both surfaces. It is constructed in
 *    `packages/api/src/auth-server.ts`, which both the portal and (from Phase 3)
 *    Fastify already import, and this package stays free of any dependency on
 *    `@Gezalink/api` — the transports are injected instead, which is what keeps
 *    the two packages acyclic.
 *
 * 2. **`phoneNumber` is not an `additionalFields` entry.** The plan declares
 *    `user.additionalFields.phoneNumber`; the `phoneNumber` plugin already owns
 *    `phoneNumber` *and* `phoneNumberVerified` on the user model, so declaring
 *    it again collides.
 *
 * 3. **`generateId: 'uuid'`** rather than a custom `crypto.randomUUID` function.
 *    Same effect, but it is the adapter's own documented uuid mode, so the
 *    Prisma column type and the generator cannot drift apart. This is the single
 *    most load-bearing line in the file: `Profile.id` *is* the old
 *    `auth.users.id`, 59 models hang off it, `auth.uid()` casts to `uuid`, and
 *    `auth.users` is a view whose `u.id::uuid` cast throws inside a
 *    SECURITY DEFINER function the moment an id is a cuid
 *    (`infra/postgres/selfhost/90-phase2-auth-users-view.sql`).
 *
 * Read `session.additionalFields` + `databaseHooks.session.create.before`
 * together with `./session-cookie.ts`: they are the two halves of what lets the
 * portal middleware authorize `/admin/*` without a network round trip.
 */

import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { expo } from '@better-auth/expo';
import { bearer, emailOTP, jwt, phoneNumber } from 'better-auth/plugins';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { prisma } from '@Gezalink/database';

import { COOKIE_PREFIX, SESSION_CACHE_MAX_AGE_SECONDS } from './constants';
import { recordSignIn } from './admin';
import { hashCurrent, verifyLegacyOrCurrent } from './legacy-password';
import {
  consumeWelcomeSuppression, isPlaceholderName, isSyntheticPhoneEmail, NEUTRAL_DISPLAY_NAME, phoneTempEmail, profileDefaultsFor,
  usableDisplayName,
} from './identity';
import { identityProof, requireIdentityProof, spendIdentityCode } from './identity-proof';
import { ensurePhoneVerificationFor, recordPhoneVerified } from './phone-verification';
import { requiresSecondFactor, SECOND_FACTOR_SESSION_PATH } from './two-factor-policy';

/**
 * The outbound channels Better Auth needs. Injected rather than imported so
 * this package never depends on `@Gezalink/api` (which depends on it).
 */
export type AuthTransports = {
  /** `@Gezalink/api/sms` → `sendAuthOtpSms` (audited). Throws on provider failure. */
  sendSms: (phone: string, text: string) => Promise<unknown>;
  /** `@Gezalink/api/email` → `sendAuthOtpEmail`. */
  sendOtpEmail: (email: string, code: string, purpose: 'sign-in' | 'verify' | 'reset') => Promise<void>;
  /** `@Gezalink/api/email` → `sendPasswordResetEmail`. */
  sendPasswordResetEmail: (email: string, url: string) => Promise<void>;
  /** `@Gezalink/api/email` → `sendVerifyEmailLink`. */
  sendVerifyEmailLink: (email: string, url: string) => Promise<void>;
  /**
   * P4.1. For a role that requires a second factor, the code step may only mint a
   * session if `/api/auth/login` verified the password for this email moments
   * earlier. Returns `true` and consumes the proof when it exists. Unwired (dev,
   * tests) means no proof is demanded.
   */
  consumePasswordProof?: (email: string) => Promise<boolean>;
  /** Side-effect mails. Optional, and must never throw (they use `sendEmailSafe`). */
  sendWelcomeEmail?: (email: string, name?: string | null) => Promise<unknown>;
  sendPasswordChangedEmail?: (email: string) => Promise<unknown>;
  /** Goes to the CURRENT address: approve moving the account to `newEmail`. */
  sendEmailChangeConfirmation?: (currentEmail: string, newEmail: string, url: string) => Promise<void>;
  /** R2.5: told to the address(es) the account used to have, AFTER the new one was verified and became the account's email. Must never throw. */
  sendEmailChangedNotice?: (oldEmail: string, newEmail: string) => Promise<unknown>;
  /** Counts a current-password attempt made with a session; `false` refuses it. Keyed by account, so it holds across IP addresses. */
  allowPasswordGuess?: (userId: string) => Promise<boolean>;
  /** Counts the confirmation codes sent to one account (`identity-proof.ts`); `false` refuses another. */
  allowProofSend?: (userId: string) => Promise<boolean>;
};

/** A unique violation (P2002) on `profiles.email`, as opposed to the phone number or the id. */
export function isProfileEmailTaken(error: unknown): boolean {
  const e = error as { code?: string; message?: string; meta?: unknown } | null;
  if (e?.code !== 'P2002') return false;
  return /\bemail\b/.test(`${e.message ?? ''} ${JSON.stringify(e.meta ?? {})}`);
}

/**
 * R2.5: what a `/verify-email` request just changed, read from the link's own signed token. The endpoint has verified the token before
 * it writes the user, so by the time a user-update hook runs the claims can be believed; this only decodes them, and it still requires
 * the path, the user id and the new address to agree with the row that was written. Null for any other update (a name, a sign-in
 * stamp, an admin edit), which is why those never touch `profiles.email`.
 */
export function verifiedEmailChange(
  ctx: unknown,
  user: { id: string; email?: string | null },
): { from: string; to: string } | null {
  const c = ctx as { path?: string; query?: { token?: unknown } } | null;
  if (c?.path !== '/verify-email' || typeof c.query?.token !== 'string') return null;
  try {
    const part = c.query.token.split('.')[1];
    if (!part) return null;
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { email?: unknown; updateTo?: unknown; userId?: unknown };
    if (typeof claims.updateTo !== 'string' || typeof claims.email !== 'string') return null;
    const to = claims.updateTo.toLowerCase();
    if (claims.userId !== user.id || to !== user.email?.toLowerCase()) return null;
    return { from: claims.email.toLowerCase(), to };
  } catch {
    return null;
  }
}

/** "Just signed in", for changes that hand out a new way into the account. */
export const RECENT_SIGN_IN_MS = 15 * 60 * 1000;
export function isRecentSignIn(createdAt: Date | string | null | undefined): boolean {
  const age = createdAt ? Date.now() - new Date(createdAt).getTime() : Number.NaN;
  return age >= -60_000 && age <= RECENT_SIGN_IN_MS;
}

/** The app signs requests with `Authorization: Bearer`; this turns that into the session cookie every endpoint reads. */
const bearerPlugin = bearer();

/**
 * The session this request will act as, read from the database, for use inside `hooks.before`.
 *
 * Every before-hook is handed the request as it ARRIVED, and this app's hooks run before the bearer plugin's, so
 * `getSessionFromCtx(ctx)` alone sees no session on an app request. A gate that let such a request through was open to every
 * bearer caller. So the bearer conversion is run here first, and a gate that gets `null` back must refuse.
 */
async function sessionBeforePlugins(ctx: Parameters<typeof getSessionFromCtx>[0]) {
  let headers = ctx.headers;
  for (const hook of bearerPlugin.hooks.before) {
    const input = { ...ctx, returnHeaders: false } as never;
    if (!hook.matcher(input)) continue;
    const converted = (await hook.handler(input)) as { context?: { headers?: Headers } } | undefined;
    headers = converted?.context?.headers ?? headers;
  }
  const lookup = { ...ctx, headers, context: { ...ctx.context, session: null } };
  return getSessionFromCtx(lookup, { disableCookieCache: true }).catch(() => null);
}

/**
 * Every session Better Auth resolves is read from the database. The 5-minute cookie cache let a revoked session go on reading,
 * editing the profile and minting tokens until it lapsed. The portal's proxy still reads the signed cache for `/admin` routing.
 */
const liveSessions = {
  id: 'gezalink-live-sessions',
  hooks: {
    before: [{ matcher: () => true, handler: createAuthMiddleware(async () => ({ context: { query: { disableCookieCache: true } } })) }],
  },
};

function requireSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[auth] BETTER_AUTH_SECRET must be set to at least 32 random characters. It signs ' +
        'session cookies and the cookie cache the portal middleware authorizes /admin/* from; ' +
        'a guessable value is a full authentication bypass.',
    );
  }
  // Dev only, and deliberately stable across restarts so a local session survives
  // `pnpm dev` reloads. Never reachable in production — the throw above owns that.
  console.warn('[auth] BETTER_AUTH_SECRET is unset or too short; using the development fallback.');
  return 'gezalink-development-secret-do-not-use-in-production';
}

function trustedOrigins(): string[] {
  const origins = [
    process.env.PORTAL_ORIGIN,
    process.env.NEXT_PUBLIC_PORTAL_ORIGIN,
    process.env.API_ORIGIN,
    // The Expo apps' deep-link schemes — Google OAuth (marketplace-app) and
    // @better-auth/expo's session handoff both return to one of these
    // (plan §2.2, Phase 8). Each app's own `app.json` "scheme" field is the
    // source of truth — they are not the same string.
    'gezalink://',
    'gezalinkpartner://',
  ].filter((o): o is string => Boolean(o));
  if (process.env.NODE_ENV !== 'production') {
    origins.push('http://localhost:3000', 'http://localhost:4000');
    // Expo Go sends its dev-server URL (exp://<lan-ip>:8081/--/) as the origin;
    // the Expo plugin only trusts `exp://` when NODE_ENV === 'development'.
    origins.push('exp://', 'exp://**');
  }
  return [...new Set(origins)];
}

export function createGezalinkAuth(transports: AuthTransports) {
  return betterAuth({
    appName: 'Gezalink',
    secret: requireSecret(),
    baseURL: process.env.BETTER_AUTH_URL ?? process.env.PORTAL_ORIGIN ?? 'http://localhost:3000',
    // Matches the portal's existing `/api/auth/*` tree, so the Better Auth
    // handler mounts where the Supabase routes already lived.
    basePath: '/api/auth',
    trustedOrigins: trustedOrigins(),

    database: prismaAdapter(prisma, { provider: 'postgresql' }),

    advanced: {
      // See the header note — this is the line that keeps `auth.uid()` working.
      database: { generateId: 'uuid' },
      cookiePrefix: COOKIE_PREFIX,
      useSecureCookies: process.env.NODE_ENV === 'production',
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      },
      /**
       * Phase 5 (`docs/api/migration-to-rest-api.md` §8): `apps/api`'s
       * `GET /v1/events` is read directly from the portal's browser JS, on a
       * different origin (`api.gezalink.com` vs. `gezalink.com` in production —
       * see the target architecture diagram in §2). A cookie with no `Domain`
       * attribute is host-only, so without this the session cookie the portal
       * issues is simply never sent to the API origin, and every authenticated
       * request the browser makes there — not just SSE — 401s despite a valid
       * session. `AUTH_COOKIE_DOMAIN` is deliberately opt-in rather than derived
       * from `PORTAL_ORIGIN`: on localhost, `portal:3000` and `api:4000` are
       * already same-site (both bare "localhost"), and setting a `Domain`
       * attribute on a `localhost` cookie is rejected outright by some browsers.
       */
      crossSubDomainCookies: process.env.AUTH_COOKIE_DOMAIN
        ? { enabled: true, domain: process.env.AUTH_COOKIE_DOMAIN }
        : { enabled: false },
    },

    // Model names are prefixed so Better Auth's five tables can never collide
    // with the 59 domain models in `schema.prisma`. Mirrored there exactly.
    user: {
      changeEmail: {
        enabled: true,
        // Sent to the current address; following the link approves the move to `newEmail`.
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          if (user.email && !isSyntheticPhoneEmail(user.email)) {
            await transports.sendEmailChangeConfirmation?.(user.email, newEmail, url);
          }
        },
      },
      modelName: 'ba_user',
      additionalFields: {
        /**
         * Supabase's `last_sign_in_at`, which Better Auth does not track. Three
         * call sites need it: the orphan-reuse checks in `users.ts` (×2) and
         * `brokers.ts` distinguish "an auth row nobody has ever signed into"
         * — unambiguously a leftover from a failed admin-creation attempt, safe
         * to reuse — from a live account that merely shares an email address,
         * which must never be reused because doing so hijacks it.
         *
         * `input: false`: maintained only by `recordSignIn()` from the
         * session-create hook, never by a client.
         */
        lastSignInAt: { type: 'date', required: false, input: false },
      },
    },
    account: { modelName: 'ba_account' },
    verification: { modelName: 'ba_verification' },
    session: {
      modelName: 'ba_session',
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      /**
       * The portal middleware's zero-network path. With the cache enabled,
       * Better Auth writes a signed copy of `{ session, user }` into a second
       * cookie; `./session-cookie.ts` verifies that signature with the shared
       * secret and reads `portalRole` / `portalStatus` straight out of it.
       * `maxAge` is therefore exactly the plan's "5-minute token TTL bounds
       * staleness" — a demotion takes at most this long to be seen, and
       * revocation does not wait for it at all (see `./revocation.ts`).
       *
       * `strategy: 'compact'` is base64url + HMAC-SHA256: verifiable from the
       * secret alone, so middleware needs no JWKS fetch.
       */
      cookieCache: { enabled: true, maxAge: SESSION_CACHE_MAX_AGE_SECONDS, strategy: 'compact' },
      /**
       * Replaces the middleware's per-request service-role REST lookup of
       * `profiles.role` / `status`. Populated once per session by the
       * `session.create.before` hook below, then carried in the cookie cache.
       *
       * `input: false` is not cosmetic: without it these are client-writable on
       * session creation, which would let a caller name their own role.
       */
      additionalFields: {
        portalRole: { type: 'string', required: false, input: false },
        portalStatus: { type: 'string', required: false, input: false },
      },
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      /**
       * Supabase stored bcrypt ($2a, cost 10) for 22 of 23 users. `verify`
       * accepts either format and upgrades bcrypt→scrypt on first success, so
       * **no existing user is forced to reset their password**. See
       * `./legacy-password.ts`.
       */
      password: { hash: hashCurrent, verify: verifyLegacyOrCurrent },
      /**
       * A brand-new signup gets a session immediately (that is the marketplace
       * flow). The *portal* never reaches this path: its factor 1 verifies the
       * credential without minting a session at all — see
       * `verifyCredential()` in `./admin.ts`.
       */
      autoSignIn: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      /**
       * A completed reset signs every other session out. Supabase did this, and
       * it is the property that makes "reset the password" an actual recovery
       * action for a compromised account rather than a cosmetic one.
       */
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        if (user.email && !isSyntheticPhoneEmail(user.email)) await transports.sendPasswordChangedEmail?.(user.email);
      },
      sendResetPassword: async ({ user, url }) => {
        if (!user.email) return;
        await transports.sendPasswordResetEmail(user.email, url);
      },
    },

    emailVerification: {
      sendOnSignUp: false,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        if (!user.email) return;
        await transports.sendVerifyEmailLink(user.email, url);
      },
    },

    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID ?? '',
        clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
        /**
         * The whole point of the Google leg at cutover: one of the 23 users has
         * a `google` identity in `auth.identities`, and the import writes it as
         * a `ba_account { providerId: 'google', accountId: <provider uid> }`
         * row. Linking by verified email as well means a Google sign-in resolves
         * to the *existing* profile rather than minting a duplicate — which
         * would orphan everything hanging off their uuid.
         */
        disableSignUp: false,
      },
    },

    plugins: [
      // Maps the Expo apps' `expo-origin` header onto `Origin` — native fetch sends
      // none, so without this every request carrying a cookie fails the CSRF
      // origin check ("Missing or null Origin").
      expo(),
      /**
       * Phone OTP through the Ethiopian gateways. This is the replacement for
       * `supabase/functions/send-sms-hook` in its entirety.
       *
       * `signUpOnVerification` needs a synthetic email because `ba_user.email`
       * is NOT NULL + UNIQUE while Supabase allowed phone-only users (2 of the
       * 23 have no email at all). `phoneTempEmail()` is shared with the import
       * script precisely so the address it synthesises for an existing phone-only
       * user is byte-identical to the one a new signup would get.
       */
      phoneNumber({
        otpLength: 6,
        expiresIn: 5 * 60,
        allowedAttempts: 3,
        sendOTP: async ({ phoneNumber: phone, code }) => {
          await transports.sendSms(phone, `Your Gezalink code is ${code}`);
        },
        sendPasswordResetOTP: async ({ phoneNumber: phone, code }) => {
          await transports.sendSms(phone, `Your Gezalink password reset code is ${code}`);
        },
        /**
         * S3.4: a successful OTP is what makes a phone number verified for posting (spec §2, §3). Recorded as an approved `phone`
         * row (`_record_phone_verification`), which is also what a new number replacing an old one goes through. Never throws.
         */
        callbackOnVerification: async ({ phoneNumber: phone, user }) => {
          await recordPhoneVerified(user.id, phone);
        },
        signUpOnVerification: {
          getTempEmail: phoneTempEmail,
          // Must be non-empty, and must never be the phone number: the profile hook copies it, and profile names are public.
          getTempName: () => NEUTRAL_DISPLAY_NAME,
        },
      }),

      /**
       * Two jobs, one plugin: the staff portal's second factor
       * (`/api/auth/verify-2fa`) and the marketplace's email-OTP sign-in and
       * registration.
       *
       * `disableSignUp` stays **false** because registration legitimately needs
       * to create an account here. The paths that must NOT create one — the
       * portal's 2FA step, and password reset, which Supabase expressed as
       * `shouldCreateUser: false` — are gated *at the call site* by
       * `findAuthUserByEmail()`/`findAuthUserByPhone()` before any OTP is sent.
       * That guard is the thing preserving the plan's warning in §2.7: a login
       * form that silently signs people up is the failure mode.
       */
      emailOTP({
        otpLength: 6,
        expiresIn: 10 * 60,
        allowedAttempts: 3,
        disableSignUp: false,
        // Codes are stored hashed, so a database read cannot replay a live OTP.
        storeOTP: 'hashed',
        sendVerificationOTP: async ({ email, otp, type }) => {
          await transports.sendOtpEmail(
            email,
            otp,
            type === 'forget-password' ? 'reset' : type === 'email-verification' ? 'verify' : 'sign-in',
          );
        },
      }),

      /** Mobile: `Authorization: Bearer <token>` instead of a cookie jar. */
      bearerPlugin,

      liveSessions,

      identityProof(transports),

      /**
       * The signed JWT whose claims become `request.jwt.claims` in Postgres,
       * which is what `auth.uid()` reads and therefore what keeps all 107
       * SECURITY DEFINER functions, 6 RLS policies and 49 mobile RPCs working
       * unchanged (plan §0, "the auth compatibility shim").
       *
       * `role: 'authenticated'` is not decoration. `auth.role()` reads exactly
       * this claim, and Phase 3's request context pairs it with
       * `SET LOCAL ROLE authenticated` — claims without the matching database
       * role give you a correct `auth.uid()` and a `current_user` that cannot
       * read the table (phase-1-findings §1).
       */
      jwt({
        // Prefixed like the other four, so all of Better Auth's tables are
        // recognisable as its own and none can collide with the 59 domain models.
        schema: { jwks: { modelName: 'ba_jwks' } },
        jwt: {
          issuer: process.env.BETTER_AUTH_URL ?? 'https://gezalink.com',
          audience: 'gezalink',
          expirationTime: '15m',
          definePayload: ({ user }) => ({
            sub: user.id,
            role: 'authenticated',
            email: user.email,
            phone: (user as { phoneNumber?: string | null }).phoneNumber ?? null,
          }),
        },
      }),
    ],

    hooks: {
      /**
       * R2.5: say `email_in_use` BEFORE any mail goes out. Better Auth answers a taken address with a silent `{ status: true }` (it does not
       * leak which addresses exist); this app has always told a signed-in member that an address is taken (the profile form did), and it
       * must also look at `profiles.email`, which Better Auth cannot see: a pre-claimed address would otherwise get a verification mail,
       * and the mirror would then fail on the unique index after the login identity had already moved. The call needs a session and falls
       * under the generic per-IP window (`auth-limits.ts`).
       */
      before: createAuthMiddleware(async (ctx) => {
        /**
         * Open email-and-password sign-up: no client uses it (both register by one-time code), and it created accounts for any
         * address, unproven, including another person's synthetic phone address. Closed to HTTP callers; `ctx.request` is unset
         * for server-side `auth.api` calls.
         */
        if (ctx.path === '/sign-up/email' && ctx.request) throw new APIError('BAD_REQUEST', { message: 'sign_up_disabled' });

        /**
         * Returns every session's bearer token, so an old stolen session could borrow a newer one and pass the "signed in
         * moments ago" checks below. No client calls it.
         */
        if (ctx.path === '/list-sessions' && ctx.request) throw new APIError('BAD_REQUEST', { message: 'not_available' });

        /** Answers "is this the password?" for anyone holding a session. No client calls it. */
        if (ctx.path === '/verify-password' && ctx.request) throw new APIError('BAD_REQUEST', { message: 'not_available' });

        /**
         * Removing a sign-in method needed only a recent session: with the password gone, the app's first-password route took a
         * new one without the old. No client calls it. `ctx.path` is the endpoint's own path, however the URL was written.
         */
        if (ctx.path === '/unlink-account' && ctx.request) throw new APIError('BAD_REQUEST', { message: 'not_available' });

        /** The current password is the only thing between a stolen session and the account, so guesses are counted per account. */
        if (ctx.path === '/change-password' && ctx.request) {
          const session = await sessionBeforePlugins(ctx);
          if (!session) throw new APIError('UNAUTHORIZED', { message: 'unauthorized' });
          if (transports.allowPasswordGuess && !(await transports.allowPasswordGuess(session.user.id))) {
            throw new APIError('TOO_MANY_REQUESTS', { message: 'rate_limited' });
          }
          return;
        }

        /**
         * A new phone number is a new way to reset the password, so a session alone may not attach one: the person must have
         * signed in moments ago AND prove the account is theirs. Confirming the number already on the account is not a change.
         */
        if (ctx.path === '/phone-number/verify') {
          const body = ctx.body as { updatePhoneNumber?: unknown; phoneNumber?: unknown } | undefined;
          if (!body?.updatePhoneNumber) return;
          const session = await sessionBeforePlugins(ctx);
          if (!session) throw new APIError('UNAUTHORIZED', { message: 'unauthorized' });
          if ((session.user as { phoneNumber?: string | null }).phoneNumber === body.phoneNumber) return;
          if (!isRecentSignIn(session.session.createdAt)) {
            throw new APIError('FORBIDDEN', { message: 'For your security, sign in again before changing your phone number.' });
          }
          await requireIdentityProof(ctx.context.internalAdapter as never, session.user.id, body, transports);
          return;
        }

        /** `{ phoneNumber: null }` here removes the number, which for a phone account is its sign-in. No client sends it. */
        if (ctx.path === '/update-user' && ctx.request && ctx.body && typeof ctx.body === 'object' && 'phoneNumber' in ctx.body) {
          throw new APIError('BAD_REQUEST', { message: 'not_available' });
        }

        if (ctx.path !== '/change-email') return;
        const newEmail = String((ctx.body as { newEmail?: unknown } | undefined)?.newEmail ?? '').trim().toLowerCase();
        if (!newEmail) return; // Better Auth's own validation answers
        const session = await sessionBeforePlugins(ctx);
        if (!session) throw new APIError('UNAUTHORIZED', { message: 'unauthorized' });
        // With a verified address the approval link goes to the CURRENT inbox, which proves the owner. Without one, the only mail
        // goes to the new address, so a session alone would be enough to take the account over.
        const provenInbox = session.user.emailVerified && !isSyntheticPhoneEmail(session.user.email);
        if (!provenInbox && !isRecentSignIn(session.session.createdAt)) {
          throw new APIError('FORBIDDEN', { message: 'reauth_required' });
        }
        if (isSyntheticPhoneEmail(newEmail)) throw new APIError('BAD_REQUEST', { message: 'invalid_email' });
        const [onProfile, onLogin] = await Promise.all([
          prisma.profile.findFirst({ where: { email: { equals: newEmail, mode: 'insensitive' } }, select: { id: true } }),
          prisma.ba_user.findFirst({ where: { email: { equals: newEmail, mode: 'insensitive' } }, select: { id: true } }),
        ]);
        const holder = onProfile?.id ?? onLogin?.id;
        if (holder && holder !== session.user.id) throw new APIError('BAD_REQUEST', { message: 'email_in_use' });
        if (!provenInbox) await requireIdentityProof(ctx.context.internalAdapter as never, session.user.id, ctx.body, transports);
      }),
      /** A changed password signs every other device out, whether or not the client asked for it. */
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.context.returned instanceof APIError) return;
        if ((ctx.path === '/phone-number/verify' || ctx.path === '/change-email') && (ctx.body as { identityCode?: unknown } | undefined)?.identityCode) {
          const session = ctx.context.session ?? (await getSessionFromCtx(ctx));
          if (session) await spendIdentityCode(ctx.context.internalAdapter, session.user.id);
          return;
        }
        if (ctx.path !== '/change-password') return;
        // With `revokeOtherSessions` Better Auth has already done it and issued a new session.
        if ((ctx.body as { revokeOtherSessions?: boolean } | undefined)?.revokeOtherSessions) return;
        const session = ctx.context.session ?? (await getSessionFromCtx(ctx));
        if (session) await prisma.ba_session.deleteMany({ where: { userId: session.user.id, id: { not: session.session.id } } });
      }),
    },

    databaseHooks: {
      user: {
        update: {
          /**
           * R2.5 (AUD-006): the mirror. `profiles.email` (where every notice goes) follows `ba_user.email` (the login identity) only when
           * the identity itself moved, and that happens only after the person opened the link sent to the NEW address (see
           * `verifiedEmailChange`). A request for a change writes neither. Never throws: the login identity has already moved, and a
           * failure here is left for the mismatch report rather than turned into a failed verification.
           */
          after: async (user, ctx) => {
            // A name set after sign-up (the app's `updateUser`) replaces a made-up profile name, never one the person already has.
            try {
              const named = user as { id?: string; name?: string | null } | null;
              const name = usableDisplayName(named?.name)?.slice(0, 100);
              if (named?.id && name) {
                const row = await prisma.profile.findUnique({ where: { id: named.id }, select: { full_name: true, email: true } });
                if (row && row.full_name !== name && isPlaceholderName(row.full_name, row.email)) {
                  await prisma.profile.update({ where: { id: named.id }, data: { full_name: name } });
                }
              }
            } catch (error) {
              console.error(`[auth] mirroring a name failed for ${(user as { id?: string } | null)?.id}`, error);
            }
            try {
              const u = user as { id: string; email?: string | null } | null;
              if (!u?.email) return;
              const change = verifiedEmailChange(ctx, u);
              if (!change) return;
              const profile = await prisma.profile.findUnique({ where: { id: u.id }, select: { email: true } });
              if (!profile) return; // no profile row yet: the self-healing paths create it from `ba_user.email`
              const previous = profile.email?.toLowerCase() ?? null;
              if (previous !== change.to) {
                try {
                  await prisma.profile.update({ where: { id: u.id }, data: { email: change.to } });
                } catch (error) {
                  if (!isProfileEmailTaken(error)) throw error;
                  // Claimed by another profile between the request and the click: keep what is there. The report lists the drift.
                  console.warn(`[auth] profiles.email of ${u.id} was not moved: the new address is held by another profile`);
                  return;
                }
              }
              // The old login address and the address notices went to, when they were different, each learn that it has been replaced.
              const told = new Set([change.from, previous].filter((a): a is string => Boolean(a) && !isSyntheticPhoneEmail(a) && a !== change.to));
              for (const address of told) void transports.sendEmailChangedNotice?.(address, change.to);
            } catch (error) {
              console.error(`[auth] mirroring a verified email change failed for ${(user as { id?: string } | null)?.id}`, error);
            }
          },
        },
        create: {
          /**
           * Replaces the `on_auth_user_created` trigger, which Phase 1 dropped
           * because it cannot exist on a view (plan §1.2, §2.4).
           *
           * `handle_new_user()` is kept in the database, orphaned, for function
           * parity — so this hook must reproduce its defaults rather than invent
           * its own. `profileDefaultsFor()` is that reproduction, held in one
           * place so the two cannot drift.
           *
           * Failure policy matches the trigger's exactly: `handle_new_user()`
           * ended in `exception when others then raise warning ... return new`,
           * i.e. it never aborted a signup over profile creation. A throw here
           * *would* abort the signup, so it is caught. The self-healing paths in
           * `become_owner()` are still the backstop the plan describes.
           */
          after: async (user) => {
            try {
              const u = user as {
                id: string;
                email?: string | null;
                name?: string | null;
                phoneNumber?: string | null;
              };
              const defaults = profileDefaultsFor(u);
              try {
                await prisma.profile.upsert({ where: { id: u.id }, update: {}, create: defaults });
              } catch (error) {
                // R2.5 (AUD-006 c): `profiles.email` is unique and another member may already hold this address (the member form used
                // to accept any string). The owner of the address must not lose their profile over it: create it without an email
                // (notices then stay in-app until they verify one) and leave the other row alone.
                if (!defaults.email || !isProfileEmailTaken(error)) throw error;
                console.warn(`[auth] profiles.email is held by another profile; creating the profile of ${u.id} with email NULL`);
                await prisma.profile.upsert({ where: { id: u.id }, update: {}, create: { ...defaults, email: null } });
              }
              if (u.email && !isSyntheticPhoneEmail(u.email) && !consumeWelcomeSuppression(u.email)) {
                void transports.sendWelcomeEmail?.(u.email, u.name);
              }
            } catch (error) {
              console.error(`[auth] profile creation failed for ${(user as { id: string }).id}`, error);
            }
          },
        },
      },
      session: {
        create: {
          /**
           * Stamp the portal role and assignment status onto the session row so
           * the cookie cache carries them and the middleware needs no lookup.
           *
           * A user with no profile row yet (the instant between user creation
           * and the hook above, or a marketplace user who never completed
           * registration) gets nulls, and the middleware treats a missing role
           * as "not staff" — fail-closed, same as the current code's
           * `!access.role → redirect to login`.
           */
          before: async (session, context) => {
            const profile = await prisma.profile
              .findUnique({
                where: { id: session.userId },
                select: { role: true, status: true },
              })
              .catch(() => null);
            // R3.1: a deleted account never gets a session. The login is removed after the deletion commits (and by a queued job if that
            // step fails), so until then this is what keeps a still-valid password or Google link from opening one.
            if (profile?.status === 'deleted') {
              throw new APIError('FORBIDDEN', { message: 'account_deleted' });
            }
            /**
             * P4.1 (audit H2): the one door for roles that need a second factor.
             * Better Auth's own `/sign-in/email`, `/sign-in/phone-number` and
             * Google callback are mounted on the portal and would otherwise mint
             * a session from a password alone, skipping `/api/auth/login`. For
             * these roles a session may only come from the emailed-code step, and
             * only after the login route proved the password for this email.
             * `context` is null for internal callers; those fail closed.
             */
            if (profile && requiresSecondFactor(profile.role)) {
              if (context?.path !== SECOND_FACTOR_SESSION_PATH) {
                throw new APIError('FORBIDDEN', { message: 'two_factor_required' });
              }
              if (transports.consumePasswordProof) {
                const user = await prisma.ba_user
                  .findUnique({ where: { id: session.userId }, select: { email: true } })
                  .catch(() => null);
                if (!user?.email || !(await transports.consumePasswordProof(user.email))) {
                  throw new APIError('FORBIDDEN', { message: 'two_factor_required' });
                }
              }
            }
            return {
              data: {
                ...session,
                portalRole: profile?.role ?? null,
                portalStatus: profile?.status ?? null,
              },
            };
          },
          /**
           * Maintains `ba_user.lastSignInAt`, which is what replaces Supabase's
           * `last_sign_in_at`. Three call sites depend on it: the orphan-reuse
           * checks in `users.ts` and `brokers.ts` treat "an auth row that has
           * never been signed into" as unambiguously a leftover from a failed
           * admin-creation attempt, and reuse it. Without this field that check
           * would have to reuse *any* matching row, which could hijack a live
           * account that happens to share the email address.
           */
          after: async (session) => {
            await recordSignIn(session.userId);
            // S3.4 backstop: a verified number with no phone row (the callback failed, an older account) gets one now.
            await ensurePhoneVerificationFor(session.userId);
          },
        },
      },
    },

    rateLimit: {
      // `enforceRatelimit` (packages/api/src/ratelimit.ts, self-hosted Redis since
      // plan §3.6) owns application rate limiting; this is the in-memory backstop
      // on the auth endpoints themselves.
      enabled: true,
      window: 60,
      max: 30,
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
        '/phone-number/send-otp': { window: 60, max: 3 },
        '/email-otp/send-verification-otp': { window: 60, max: 3 },
        // Better Auth 1.7.30 paths (dec-8 M1): there is no `/forget-password`; the real reset-request routes follow.
        '/request-password-reset': { window: 60, max: 3 },
        '/phone-number/request-password-reset': { window: 60, max: 3 },
        '/email-otp/request-password-reset': { window: 60, max: 3 },
        '/email-otp/request-email-change': { window: 60, max: 3 },
        '/send-verification-email': { window: 60, max: 3 },
      },
    },
  });
}

export type GezalinkAuth = ReturnType<typeof createGezalinkAuth>;

export { COOKIE_PREFIX, SESSION_CACHE_MAX_AGE_SECONDS } from './constants';
// For Server Actions that call `auth.api.*` directly: the response's Set-Cookie header
// must be copied onto the browser response by hand (see `adoptSessionCookies` in
// packages/api/src/public/auth.ts). Re-exported so `@Gezalink/api` needs no direct dependency on better-auth.
export { parseSetCookieHeader, toCookieOptions } from 'better-auth/cookies';
export {
  phoneTempEmail, isSyntheticPhoneEmail, profileDefaultsFor, containsPhoneNumber, isPlaceholderName, usableDisplayName,
  NEUTRAL_DISPLAY_NAME,
} from './identity';
export { hashCurrent, verifyLegacyOrCurrent, isBcryptHash } from './legacy-password';
export { canonicalPhone, ensurePhoneVerificationFor, recordPhoneVerified } from './phone-verification';
