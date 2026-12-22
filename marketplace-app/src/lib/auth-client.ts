import { createAuthClient } from 'better-auth/react';
import { emailOTPClient, phoneNumberClient } from 'better-auth/client/plugins';
import { expoClient } from '@better-auth/expo/client';
import * as SecureStore from 'expo-secure-store';

/**
 * Better Auth client — Phase 8 (`docs/api/migration-to-rest-api.md` §11). Talks
 * to `apps/api`'s `/v1/auth/*` (proxied to the same Better Auth instance the
 * portal uses — see `packages/auth/src/index.ts`), replacing `@/lib/supabase`'s
 * `supabase.auth.*`.
 *
 * ---------------------------------------------------------------------------
 * Cookie session (the plugin's job) + a separately-captured bearer token
 * ---------------------------------------------------------------------------
 * The brief's sketch assumed `@better-auth/expo`'s `expoClient` plugin exposes a
 * readable bearer token directly. The installed version (peer-pinned to
 * `better-auth@^1.7.6`, matching the server's `1.7.6` exactly) does not: it
 * manages its OWN session via a `Cookie` header it stores in SecureStore
 * (`getSetCookie`/`getCookie` in its `client.d.ts`), captured from `Set-Cookie`
 * response headers, and replays it on every subsequent `authClient` request. That
 * is enough for `authClient` itself (`signIn`, `signOut`, `getSession`, the phone/
 * email-OTP plugins, and the built-in social sign-in browser dance) to work
 * end to end with zero extra code.
 *
 * It is NOT enough for `packages/api-client`'s `createGezalinkClient`, whose
 * `getToken()` needs a plain bearer string to send as `Authorization: Bearer
 * <token>` — the shape `apps/api`'s `resolveIdentity()` reads first (see
 * `apps/api/src/context.ts`: "Bearer first, cookie second"). So this file
 * additionally captures the token the server's `bearer()` plugin (`packages/
 * auth/src/index.ts`) hands back in the `set-auth-token` response header on every
 * request that resolves a session (sign-in, sign-up-via-phone-verify, OAuth
 * callback, session refresh, …) and persists it to SecureStore under its own
 * key. This is the documented Better Auth pattern for native/bearer clients —
 * `createAuthClient`'s `fetchOptions.auth` accepts a `{ type: 'Bearer', token }`
 * descriptor for exactly this purpose, so every `authClient` request also
 * carries the stored token as a belt-and-braces `Authorization` header
 * alongside the cookie the `expoClient` plugin attaches.
 *
 * ---------------------------------------------------------------------------
 * One further deviation: `better-auth/react`, not `better-auth/client`
 * ---------------------------------------------------------------------------
 * The two share the same options shape (`better-auth/react`'s `createAuthClient`
 * is generic over the same `BetterAuthClientOptions`), but only the React entry
 * point's return type adds a proper `useSession()` hook
 * (`{ data, isPending, error, refetch }`, backed by `nanostores` + `useStore`)
 * — `auth-provider.tsx` needs that hook, and the framework-agnostic client only
 * exposes a raw `$store` atom a consumer would have to wire up by hand.
 */

const BEARER_TOKEN_KEY = 'gezalink_bearer_token';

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

const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
if (!apiBaseUrl) {
  throw new Error(
    'Missing EXPO_PUBLIC_API_BASE_URL. Set it in .env to the Fastify API origin (e.g. ' +
      'http://localhost:4000 in dev).',
  );
}

export const authClient = createAuthClient({
  baseURL: `${apiBaseUrl.replace(/\/+$/, '')}/v1/auth`,
  plugins: [
    // `cookiePrefix` must match the server's actual cookie name prefix
    // (`COOKIE_PREFIX` in `packages/auth/src/constants.ts`, `'gezalink'`) — left
    // at its `'better-auth'` default, `hasBetterAuthCookies()` never recognises
    // the server's `gezalink.session_token` cookie, so `expoClient`'s own
    // cookie-jar/session-cache silently never populates (traced in the
    // installed `@better-auth/expo/client` source: the write in its
    // `onSuccess` hook is gated behind that exact check). This app's actual
    // authorization doesn't depend on that cookie jar — the bearer token above
    // is captured and sent independently — but leaving the mismatch in place
    // is a footgun for anything that starts relying on `authClient.getCookie()`
    // or the session cache later, and partner-app's identical config already
    // sets this correctly.
    expoClient({
      scheme: 'gezalink',
      storagePrefix: 'gezalink',
      cookiePrefix: 'gezalink',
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

/**
 * The signed session token inside the cookie jar `expoClient` keeps (`name=value; name2=value2`), or `null`. The `bearer()` plugin accepts
 * exactly this value (`<token>.<signature>`, URL-encoded in the cookie), so it is a valid `Authorization: Bearer` credential.
 */
export function sessionTokenFromCookie(cookie: string | null | undefined): string | null {
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (name !== 'gezalink.session_token' && name !== '__Secure-gezalink.session_token') continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * The bearer token, or `null` for a guest. Used as `api.ts`'s `getToken`.
 *
 * The `set-auth-token` header is not always seen (the sign-up session is minted by `phoneNumber.verify`, and `useSession` goes on
 * reporting a user from the cookie jar), which left a signed-in app calling the API as a guest: every authenticated call answered
 * `unauthenticated` ("Please sign in again"). So when no token was captured, the session cookie `expoClient` stored is used, and kept.
 */
export async function getBearerToken(): Promise<string | null> {
  const stored = await getStoredToken();
  if (stored) return stored;
  try {
    const token = sessionTokenFromCookie(await authClient.getCookie());
    if (token) await setStoredToken(token);
    return token;
  } catch {
    return null;
  }
}

/** Clear the stored bearer token. Called on sign-out in addition to `authClient.signOut()`
 * (which clears the plugin's own cookie jar but not this separately-tracked token). */
export async function clearBearerToken(): Promise<void> {
  await setStoredToken(null);
}
