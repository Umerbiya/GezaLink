import AsyncStorage from '@react-native-async-storage/async-storage';

import { apiClient } from '@/lib/api';
import { authClient, clearBearerToken } from '@/lib/auth-client';
import { normalizeDeleteError, normalizeReauthError, personalStorageKeys, type DeleteErrorCode } from '@/lib/account-delete';
import { toE164Ethiopia } from '@/lib/phone';

/**
 * The network and session side of the Delete account screen (dec-13 R3.2). Every function resolves; none throws: a failure comes back as
 * `{ error: <code> }` for `account-delete.ts` to turn into a line.
 *
 * Re-authentication is a SIGN-IN (see `@/lib/account-delete`): the server accepts the deletion only from a session minted in the last
 * five minutes. These calls therefore go straight to `authClient` rather than through `auth-service.ts`, whose `sendPhoneOtp` would start a
 * password RESET for a number that is not a pending sign-up, and whose Google sign-in cannot tell "dismissed" from "done" when a session
 * already exists.
 */

export interface StepResult {
  error?: DeleteErrorCode;
}

async function guard(run: () => Promise<{ error?: unknown } | undefined | null>): Promise<StepResult> {
  try {
    const res = await run();
    return res?.error ? { error: normalizeReauthError(res.error) } : {};
  } catch (e) {
    return { error: normalizeReauthError(e) };
  }
}

/** Sign in again with the phone number and password. */
export function reauthWithPassword(phone: string, password: string): Promise<StepResult> {
  return guard(() => authClient.signIn.phoneNumber({ phoneNumber: toE164Ethiopia(phone), password }));
}

/** Send the SMS code (the same call the phone gate uses for a signed-in person). */
export function sendReauthCode(phone: string): Promise<StepResult> {
  return guard(() => authClient.phoneNumber.sendOtp({ phoneNumber: toE164Ethiopia(phone) }));
}

/** Check the SMS code. For an existing number Better Auth signs in, which mints the fresh session. */
export function reauthWithCode(phone: string, code: string): Promise<StepResult> {
  return guard(() => authClient.phoneNumber.verify({ phoneNumber: toE164Ethiopia(phone), code: code.trim() }));
}

/**
 * Sign in with Google again. The person is already signed in, so "a session exists afterwards" proves nothing about a dismissed browser:
 * success is a DIFFERENT session id than the one before.
 */
export async function reauthWithGoogle(): Promise<StepResult> {
  try {
    const before = (await authClient.getSession({ query: { disableCookieCache: true } })).data?.session?.id ?? null;
    const { error } = await authClient.signIn.social({ provider: 'google', callbackURL: '/' });
    if (error) return { error: normalizeReauthError(error) };
    const after = (await authClient.getSession({ query: { disableCookieCache: true } })).data?.session?.id ?? null;
    return after && after !== before ? {} : { error: 'reauth_failed' };
  } catch (e) {
    return { error: normalizeReauthError(e) };
  }
}

/** The deletion itself (`DELETE /v1/me`). */
export async function deleteMyAccount(): Promise<{ error?: DeleteErrorCode | 'unauthenticated' }> {
  try {
    const { error } = await apiClient.contract('identity.deleteMyAccount', {});
    return error ? { error: normalizeDeleteError(error) } : {};
  } catch (e) {
    return { error: normalizeDeleteError(e) };
  }
}

/**
 * Make this phone forget the account. The server has already removed the login, so `signOut` may be answered with a 401 and leave the
 * session store as it was; nothing here may fail the flow for that. So, whatever `signOut` did: drop the stored bearer token, remove the
 * person's own cached data, and tell the session store to look again (a missing session is what sends the root layout to sign-in).
 */
export async function forgetAccountLocally(userId: string, signOut: () => Promise<void>): Promise<void> {
  try {
    await signOut();
  } catch {
    // The login is already gone on the server; there is nothing left to end there.
  }
  await clearBearerToken();
  try {
    await AsyncStorage.multiRemove(personalStorageKeys(userId));
  } catch {
    // Best effort: a stale cache entry is replaced on the next sign-in.
  }
  try {
    authClient.$store.notify('$sessionSignal');
  } catch {
    // The store is only a nudge.
  }
}
