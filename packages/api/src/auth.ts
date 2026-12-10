'use server';

/**
 * Server-side session reads.
 *
 * `getServerSession()` and `signOut()` keep one shape for every call site
 * (`packages/api` and `apps/portal`):
 *
 *   const { data: { user } } = await getServerSession();
 *
 * Two behaviours are load-bearing:
 * - **The `DYNAMIC_SERVER_USAGE` rethrow.** Reading cookies/headers during a
 *   static render throws this, and Next's static analysis *depends* on seeing it
 *   propagate in order to mark the route dynamic. Swallowing it produces a page
 *   that is statically rendered as a guest and then serves that HTML to
 *   signed-in users.
 * - **The graceful unauthenticated fallback.** Any other failure — misconfigured
 *   env, database unreachable — returns "no user" rather than throwing, so a
 *   public marketplace page degrades to its guest view instead of 500-ing.
 *
 * A session-bound database call needs `auth.uid()` set inside the transaction:
 * that is `withUser` in `./rpc-core`, not this file.
 */

import { headers } from 'next/headers';
import { isSyntheticPhoneEmail } from '@Gezalink/auth';

import { auth } from './auth-server';

/**
 * The user shape the call sites expect. `phone` (not `phoneNumber`) and `email`
 * are spelled this way on purpose.
 */
export type AuthUser = {
  id: string;
  /**
   * `null` for a phone-only account. Better Auth requires a non-null, unique
   * `ba_user.email`, so phone-only users carry a synthetic
   * `<msisdn>@phone.gezalink.invalid` address — which must never be written into
   * `profiles.email` or shown to anyone. Callers previously saw `null` here for
   * exactly these users, so filtering it keeps that true.
   */
  email: string | null;
  phone: string | null;
  name: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
};

const isDynamicServerUsage = (error: unknown): boolean => {
  const e = error as { digest?: string; message?: string } | null;
  return e?.digest === 'DYNAMIC_SERVER_USAGE' || Boolean(e?.message?.includes('DYNAMIC_SERVER_USAGE'));
};

// permissions: n/a — authentication entry point: it reads or ends the caller's own session
export async function getServerSession(): Promise<{
  data: { user: AuthUser | null };
  error: Error | null;
}> {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user) return { data: { user: null }, error: null };

    const u = session.user as {
      id: string;
      email: string;
      name?: string | null;
      emailVerified?: boolean;
      phoneNumber?: string | null;
      phoneNumberVerified?: boolean | null;
    };

    return {
      data: {
        user: {
          id: u.id,
          email: isSyntheticPhoneEmail(u.email) ? null : u.email,
          phone: u.phoneNumber ?? null,
          name: u.name ?? null,
          emailVerified: Boolean(u.emailVerified),
          phoneVerified: Boolean(u.phoneNumberVerified),
        },
      },
      error: null,
    };
  } catch (error: unknown) {
    if (isDynamicServerUsage(error)) throw error;
    // Graceful fallback: misconfiguration or an unreachable database →
    // unauthenticated, not a 500 on a public page.
    return { data: { user: null }, error: error instanceof Error ? error : new Error(String(error)) };
  }
}

// permissions: n/a — authentication entry point: it reads or ends the caller's own session
export async function signOut(): Promise<void> {
  try {
    await auth.api.signOut({ headers: await headers() });
  } catch (error) {
    if (isDynamicServerUsage(error)) throw error;
    console.error('Failed to sign out:', error);
  }
}
