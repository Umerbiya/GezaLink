/**
 * Better Auth client — replaces the old Supabase JS SDK's `supabase.auth.*`
 * (Phase 8 of `docs/api/migration-to-rest-api.md`).
 *
 * `better-auth/react` (not the vanilla `better-auth/client`) per
 * `@better-auth/expo`'s own README — its `expoClient` plugin is documented
 * against the React entrypoint, which also gives us `authClient.useSession()`
 * (a reactive nanostore-backed hook) in place of the old
 * `supabase.auth.onAuthStateChange` subscription.
 *
 * Plugins:
 *  - `expoClient` — secure session storage (SecureStore), deep-link session
 *    handoff, bearer-token injection into every request. `scheme` must match
 *    `app.json`'s `"scheme"` field exactly ("gezalinkpartner") — the server's
 *    `trustedOrigins()` in `packages/auth/src/index.ts` trusts
 *    `gezalinkpartner://` alongside marketplace's `gezalink://`.
 *  - `phoneNumberClient` — broker phone+password sign-in, phone OTP
 *    (application signup + password reset).
 *  - `emailOTPClient` — not currently used by any screen (this app has no
 *    email-OTP flow — SubCity Admins sign in with email+password, which is
 *    core `emailAndPassword`, not a plugin), but harmless to include for
 *    parity with the server's plugin list and future-proofing.
 *
 * No Google/social sign-in — confirmed by search: this app has zero OAuth
 * code today (only privacy-policy prose mentions "google").
 */
import { createAuthClient } from 'better-auth/react';
import { expoClient } from '@better-auth/expo/client';
import { emailOTPClient, phoneNumberClient } from 'better-auth/client/plugins';
import * as SecureStore from 'expo-secure-store';

const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;

if (!apiBaseUrl) {
  throw new Error(
    'Missing EXPO_PUBLIC_API_BASE_URL. Set it in .env (e.g. http://localhost:4000 for local dev).',
  );
}

/**
 * A bearer token tracked separately from `expoClient`'s own cookie jar, mirroring
 * `marketplace-app/src/lib/auth-client.ts`. Needed for one path the cookie jar
 * cannot cover: `session-migration.ts` mints a session token directly from
 * `POST /v1/auth/migrate-session` (a bespoke route outside Better Auth's own
 * handler, so it returns a bare token with no `Set-Cookie` to persist). Writing
 * that token here and sending it as `Authorization: Bearer <token>` on every
 * `authClient` request lets Better Auth's `bearer()` plugin sign it into a valid
 * session cookie **server-side** on each request — the plugin's documented
 * "no dot in the token → sign it with the server secret" path
 * (`better-auth/dist/plugins/bearer/index.mjs`). The client must never attempt to
 * forge that signed cookie value itself: `getSignedCookie`/`setSignedCookie` use
 * an HMAC keyed on `BETTER_AUTH_SECRET`, which only the server holds, so a
 * hand-built `Set-Cookie` string fails verification and is silently treated as no
 * session at all.
 */
const BEARER_TOKEN_KEY = 'gezalinkpartner_bearer_token';

async function getStoredToken(): Promise<string | undefined> {
  try {
    return (await SecureStore.getItemAsync(BEARER_TOKEN_KEY)) ?? undefined;
  } catch {
    return undefined;
  }
}

async function setStoredToken(token: string | null): Promise<void> {
  try {
    if (token) await SecureStore.setItemAsync(BEARER_TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(BEARER_TOKEN_KEY);
  } catch {
    // Best-effort — a failed write just means the next request falls back to
    // the cookie session the expoClient plugin already manages.
  }
}

/**
 * Must match `advanced.cookiePrefix` in `packages/auth/src/index.ts`
 * (`COOKIE_PREFIX` from `packages/auth/src/constants.ts`, currently
 * `'gezalink'`) — NOT the Expo plugin's own `'better-auth'` default. The
 * plugin's `onSuccess` hook only persists a `Set-Cookie` response as a
 * session if its name starts with this prefix
 * (`hasBetterAuthCookies(setCookie, cookiePrefix)` in
 * `@better-auth/expo/client`'s `client.js`); left at the default, every
 * sign-in would silently fail to persist a session on this app.
 */
export const COOKIE_PREFIX = 'gezalink';
/** Must match `expoClient({ storagePrefix })` below — shared with session-migration.ts. */
export const AUTH_STORAGE_PREFIX = 'gezalinkpartner';

export const authClient = createAuthClient({
  baseURL: `${apiBaseUrl.replace(/\/+$/, '')}/v1/auth`,
  plugins: [
    expoClient({
      scheme: 'gezalinkpartner',
      storagePrefix: AUTH_STORAGE_PREFIX,
      cookiePrefix: COOKIE_PREFIX,
      storage: SecureStore,
    }),
    phoneNumberClient(),
    emailOTPClient(),
  ],
  fetchOptions: {
    auth: {
      type: 'Bearer',
      token: getStoredToken,
    },
    onSuccess: (ctx) => {
      const token = ctx.response.headers.get('set-auth-token');
      if (token) void setStoredToken(token);
    },
  },
});

export type AuthSession = NonNullable<
  Awaited<ReturnType<typeof authClient.getSession>>['data']
>;

/** The stored bearer token, or `null` for a guest. Used as `api.ts`'s `getToken`. */
export async function getBearerToken(): Promise<string | null> {
  return (await getStoredToken()) ?? null;
}

/** Persist a bearer token minted outside the normal `authClient` request flow
 * (currently only the one-time legacy-session migration — see `session-migration.ts`). */
export async function setBearerToken(token: string): Promise<void> {
  await setStoredToken(token);
}

/** Clear the stored bearer token. Called on sign-out in addition to `authClient.signOut()`
 * (which clears the plugin's own cookie jar but not this separately-tracked token). */
export async function clearBearerToken(): Promise<void> {
  await setStoredToken(null);
}
