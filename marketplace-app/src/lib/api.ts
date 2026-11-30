import { createGezalinkClient } from '@Gezalink/api-client';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { getBearerToken } from '@/lib/auth-client';

/**
 * The typed REST client — Phase 8. Replaces every `supabase.rpc(...)` /
 * `supabase.from(...)` call across the repo layer.
 *
 * `@Gezalink/api-client` is a workspace package, but `marketplace-app` is NOT a
 * pnpm workspace member (CLAUDE.md). It resolves here via a plain `file:` npm
 * dependency (`"@Gezalink/api-client": "file:../packages/api-client"` in
 * `package.json`) rather than a copy: `npm install` symlinks it into
 * `node_modules/@Gezalink/api-client`, and Metro (Expo SDK 57 ships a Metro
 * version with symlink support on by default) follows it like any other
 * dependency. This was tried first per the migration brief's preference — no
 * duplicated source to drift out of sync with `packages/api-client`'s tests —
 * and confirmed to resolve under both `tsc` and `npm test`'s Jest config. If a
 * real Metro bundle build ever fails to follow the symlink, the fallback is to
 * copy `packages/api-client/src/{index,generated}.ts` into
 * `src/lib/api-client/` verbatim (that package has zero dependencies and no
 * Next/Node imports, so the copy would need no adaptation) — see this repo's
 * Phase 8 handoff notes if that swap is ever needed.
 */

const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
if (!apiBaseUrl) {
  throw new Error('Missing EXPO_PUBLIC_API_BASE_URL. Set it in .env.');
}

export const apiClient = createGezalinkClient({
  baseUrl: apiBaseUrl,
  getToken: getBearerToken,
  // The server counts calls per route per build (v2 S0.6): that is how the v1 compatibility window ends.
  app: { name: 'marketplace', version: Constants.expoConfig?.version, platform: Platform.OS },
});

// `@/lib/supabase` used to start/stop `supabase.auth.startAutoRefresh()` on
// foreground/background (`AppState` listener). There is no equivalent needed
// here: Better Auth's session `updateAge` is a day and the short-lived (15m)
// Postgres JWT is minted fresh server-side on every request, so there is no
// client-driven refresh timer to start/stop — `getBearerToken` always reads
// whatever token `auth-client.ts` last captured, and `@better-auth/expo`'s
// `expoClient` plugin already re-validates the session on every foreground
// transition via its own focus manager (`setupExpoFocusManager`).
