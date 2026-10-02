'use client';

/**
 * The browser-side auth client.
 *
 * One instance for the whole portal, so that `useSession()` subscribes to a
 * single shared store rather than one per component. Every component the
 * migration plan's §2.7 table lists — `TopBar`, `Sidebar`, `IdleTimeout`,
 * `auth-sync-listener`, `auth-modal-host`, `sign-out-button`, `profile-form`,
 * and the four `auth/*` pages — imports from here.
 *
 * Two things it deliberately does NOT do:
 *
 * - **It does not read `NEXT_PUBLIC_SUPABASE_*`.** The old `createBrowserClient`
 *   calls each built their own client from those two env vars and silently
 *   degraded to "guest" when either was missing. Better Auth talks to our own
 *   origin, so there is nothing to configure and nothing to be missing.
 *
 * - **It does not own token refresh.** Same division of labour as before: the
 *   session lives in an HttpOnly cookie the server rotates. The client can
 *   observe the session and end it; it cannot mint one.
 */

import { createAuthClient } from 'better-auth/react';
import { emailOTPClient, phoneNumberClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  // Same-origin: the Better Auth handler is mounted at the portal's own
  // /api/auth/* tree (`basePath` in ./index.ts), which is also why no
  // cross-origin credentials configuration is needed.
  basePath: '/api/auth',
  plugins: [emailOTPClient(), phoneNumberClient()],
});

/**
 * Note `requestPasswordReset` rather than `forgetPassword`: the `emailOTP` plugin
 * registers a `/forget-password/email-otp` endpoint, and the client's
 * path-to-object mapping therefore turns `forgetPassword` into a namespace object
 * (`{ emailOtp }`) instead of a callable. `/request-password-reset` is the
 * link-based flow the portal's forgot-password page uses.
 */
export const { useSession, signIn, signOut, signUp, getSession, requestPasswordReset, resetPassword } =
  authClient;

export type ClientSession = ReturnType<typeof useSession>;
