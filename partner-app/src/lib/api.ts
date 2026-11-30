/**
 * `@Gezalink/api-client` wired up for this app — the typed REST client that
 * replaces `supabase.rpc()` / `supabase.from()` (Phase 8).
 *
 * `partner-app` is not a pnpm workspace member, so `@Gezalink/api-client`
 * is pulled in via a `file:../packages/api-client` dependency in
 * `package.json` rather than a `workspace:*` reference. The package is
 * zero-dependency, dependency-free TypeScript with no Node/Next imports
 * (confirmed by reading `packages/api-client/src/index.ts`), so it resolves
 * and transforms cleanly through Metro like any other source dependency.
 *
 * `getToken` reads the bearer token `auth-client.ts` tracks in SecureStore —
 * populated by `onSuccess` on every `authClient` request that resolves a
 * session (sign-in, phone-OTP verify, the one-time legacy-session migration),
 * same as `marketplace-app`. **Not** `authClient.getSession()`: that performs
 * an actual `GET /v1/auth/get-session` round trip, which would have meant
 * every single RPC call this client makes first made a second network call
 * just to read a token already sitting in SecureStore.
 */
import { createGezalinkClient } from '@Gezalink/api-client';
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';

import { authClient, getBearerToken } from './auth-client';

const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;

if (!apiBaseUrl) {
  throw new Error(
    'Missing EXPO_PUBLIC_API_BASE_URL. Set it in .env (e.g. http://localhost:4000 for local dev).',
  );
}

export const apiClient = createGezalinkClient({
  baseUrl: apiBaseUrl,
  getToken: getBearerToken,
  // The server counts calls per route per build (v2 S0.6): that is how the v1 compatibility window ends.
  app: { name: 'partner', version: Constants.expoConfig?.version, platform: Platform.OS },
});

AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    // Nudges the session to refresh on foreground, mirroring
    // `supabase.auth.startAutoRefresh()`. Best-effort — a failure here just
    // means the next `getToken()` call refreshes lazily instead.
    void authClient.getSession().catch(() => {});
  }
});
