import AsyncStorage from '@react-native-async-storage/async-storage';

import { apiClient } from '@/lib/api';
import { setBearerToken } from '@/lib/auth-client';

/**
 * One-time exchange of a still-live legacy Supabase session for a Better Auth
 * bearer token, so an install that hasn't yet opened this Phase 8 build doesn't
 * get silently signed out on update (migration plan §8.2). Calls
 * `POST /v1/auth/migrate-session` (`apps/api/src/routes/v1/auth-migrate.ts`),
 * a deliberately time-boxed escape hatch — see that file's
 * `TODO(2026-10-30): remove` comment.
 *
 * Guarded by a stored flag so it only ever runs once per install. Best-effort
 * throughout: a missing legacy session, a malformed one, or a failed exchange
 * all just fall through to a normal signed-out state rather than blocking
 * startup — this must never be the thing that hangs the splash screen.
 */

const MIGRATED_FLAG = 'phase8_session_migrated';

/**
 * The legacy Supabase auth SDK's default `AsyncStorage` key, `sb-<project-ref>-
 * auth-token` — derived from the project's URL host, the same way that SDK
 * itself did (this app no longer carries that dependency to ask it directly).
 * `EXPO_PUBLIC_SUPABASE_URL` only needs to still be set in `.env` for the
 * duration of the 30-day grace window this migration covers.
 */
function legacyStorageKey(): string | null {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (!url) return null;
  const match = /^https?:\/\/([^.]+)\.supabase\.co/i.exec(url);
  if (!match) return null;
  return `sb-${match[1]}-auth-token`;
}

async function markDone(): Promise<void> {
  await AsyncStorage.setItem(MIGRATED_FLAG, 'true').catch(() => {});
}

export async function migrateLegacySupabaseSession(): Promise<void> {
  try {
    const already = await AsyncStorage.getItem(MIGRATED_FLAG);
    if (already) return;

    const key = legacyStorageKey();
    if (!key) return markDone();

    const raw = await AsyncStorage.getItem(key);
    if (!raw) return markDone();

    let accessToken: string | undefined;
    try {
      const parsed = JSON.parse(raw) as { access_token?: unknown } | null;
      if (typeof parsed?.access_token === 'string') accessToken = parsed.access_token;
    } catch {
      accessToken = undefined;
    }

    if (accessToken) {
      const { data } = await apiClient.request<{ token: string }>('POST', '/auth/migrate-session', {
        supabase_access_token: accessToken,
      });
      if (data?.token) await setBearerToken(data.token);
    }

    await AsyncStorage.removeItem(key).catch(() => {});
  } catch {
    // Best-effort — proceed to a normal signed-out state.
  } finally {
    await markDone();
  }
}
