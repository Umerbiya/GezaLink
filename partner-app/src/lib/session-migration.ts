/**
 * One-time session migration: an install that has not yet opened the Phase 8
 * build still holds a live Supabase session in `AsyncStorage`. Without this,
 * that install's next launch is a silent sign-out. Runs once, best-effort,
 * on app start — see `AuthProvider`'s init effect.
 *
 * `POST /v1/auth/migrate-session` (`apps/api/src/routes/v1/auth-migrate.ts`)
 * verifies the Supabase access token and mints a fresh Better Auth session,
 * returning `{ token }` — a bare session token, not a `Set-Cookie` header
 * (the route bypasses Better Auth's own endpoint dispatch, so nothing sets
 * one).
 *
 * The token is persisted via `setBearerToken`, not forged into a cookie: Better
 * Auth's session cookie is **signed** (`setSignedCookie`/`getSignedCookie`,
 * HMAC-keyed on `BETTER_AUTH_SECRET`, only the server holds that secret), so a
 * hand-built `Set-Cookie` string here would fail verification and be silently
 * treated as "no session". `auth-client.ts` already sends the stored bearer
 * token as `Authorization: Bearer <token>` on every `authClient` request — the
 * documented path for Better Auth's `bearer()` plugin to sign a raw token into
 * a valid session cookie **server-side**, which is what makes `getSession()`
 * resolve it correctly.
 *
 * `TODO(2026-10-30): remove — matches the server route's own 30-day grace
 * window comment (migration plan §8.4).`
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { setBearerToken } from './auth-client';

const MIGRATION_DONE_KEY = 'gzp_session_migrated_v1';

/** Matches the old Supabase JS SDK's default storage key: `sb-${host.split('.')[0]}-auth-token`. */
function legacySupabaseStorageKey(): string | null {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    return `sb-${host.split('.')[0]}-auth-token`;
  } catch {
    return null;
  }
}

/**
 * Runs once per install. Never throws — every failure just leaves the old
 * session in place (or already cleared), and the user falls back to a normal
 * sign-in.
 */
export async function migrateLegacySupabaseSessionIfNeeded(): Promise<void> {
  try {
    const alreadyDone = await AsyncStorage.getItem(MIGRATION_DONE_KEY);
    if (alreadyDone === 'true') return;

    const legacyKey = legacySupabaseStorageKey();
    if (!legacyKey) {
      await AsyncStorage.setItem(MIGRATION_DONE_KEY, 'true');
      return;
    }

    const raw = await AsyncStorage.getItem(legacyKey);
    if (!raw) {
      await AsyncStorage.setItem(MIGRATION_DONE_KEY, 'true');
      return;
    }

    const parsed = JSON.parse(raw) as { access_token?: string } | null;
    const accessToken = parsed?.access_token;
    if (!accessToken) {
      await AsyncStorage.multiRemove([legacyKey, MIGRATION_DONE_KEY]);
      await AsyncStorage.setItem(MIGRATION_DONE_KEY, 'true');
      return;
    }

    const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
    if (!apiBaseUrl) {
      await AsyncStorage.setItem(MIGRATION_DONE_KEY, 'true');
      return;
    }

    const response = await fetch(`${apiBaseUrl.replace(/\/+$/, '')}/v1/auth/migrate-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ supabase_access_token: accessToken }),
    });

    if (response.ok) {
      const body = (await response.json()) as { data?: { token?: string } };
      const token = body.data?.token;
      if (token) await setBearerToken(token);
    }

    await AsyncStorage.removeItem(legacyKey);
    await AsyncStorage.setItem(MIGRATION_DONE_KEY, 'true');
  } catch {
    // Best-effort — never block startup, never throw into the caller.
  }
}
