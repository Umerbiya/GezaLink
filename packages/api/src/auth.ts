'use server';

/**
 * Server-side session reads. Migration plan §2.5.
 *
 * The exported surface is deliberately unchanged, because 97 call sites across
 * `packages/api` and `apps/portal` destructure exactly this shape:
 *
 *   const { data: { user } } = await getServerSession();
 *
 * and read `user.id` (111 times), `user.email` (7) and `user.phone` (4). Keeping
 * `getServerSession()` and `signOut()` identical is what makes the rest of Phase
 * 2 a change to five files rather than a hundred.
 *
 * ---------------------------------------------------------------------------
 * `createClient()` is gone, and its callers did NOT all want what §2.5 assumed
 * ---------------------------------------------------------------------------
 * The plan says: "`createClient()` is removed — it leaked the Supabase client
 * type. Audit its callers first; each one wants either `getServerSession()` or
 * prisma directly."
 *
 * The audit found three kinds of caller, not two:
 *
 *   1. **Session reads** (`public/auth.ts`, `account.ts`) → `getServerSession()`
 *      or the Better Auth API directly. As the plan says.
 *   2. **Ten session-bound `.rpc()` calls** (`offers.ts` ×2, `public/offers.ts`
 *      ×8) → these need `auth.uid()` set inside a SECURITY DEFINER function, and
 *      want neither of the plan's two options. They are why `./rpc.ts` exists;
 *      read its header. Leaving them on a Supabase client that no longer carries
 *      a JWT would have made `auth.uid()` NULL and turned every one of those
 *      functions into a silent refusal or an empty read.
 *   3. **One `functions.invoke('notify-offer')`** → an Edge Function call, which
 *      is Phase 6's work, not identity. It moves to the service-role admin
 *      client for now (it never needed the user's JWT) and is marked there.
 *
 * ---------------------------------------------------------------------------
 * Two behaviours preserved verbatim, both load-bearing
 * ---------------------------------------------------------------------------
 * - **The `DYNAMIC_SERVER_USAGE` rethrow.** Reading cookies/headers during a
 *   static render throws this, and Next's static analysis *depends* on seeing it
 *   propagate in order to mark the route dynamic. Swallowing it produces a page
 *   that is statically rendered as a guest and then serves that HTML to
 *   signed-in users.
 * - **The graceful unauthenticated fallback.** Any other failure — misconfigured
 *   env, database unreachable — returns "no user" rather than throwing, so a
 *   public marketplace page degrades to its guest view instead of 500-ing.
 */

import { headers } from 'next/headers';
import { isSyntheticPhoneEmail } from '@Gezalink/auth';

import { auth } from './auth-server';

/**
 * The user shape the 97 call sites already expect. `phone` (not `phoneNumber`)
 * and `email` are spelled as Supabase spelled them, on purpose.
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
