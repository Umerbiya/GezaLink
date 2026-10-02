/**
 * The Better Auth HTTP surface, mounted where the Supabase routes used to live.
 *
 * `basePath: '/api/auth'` in `packages/auth/src/index.ts` means every endpoint
 * the browser client and the Expo apps call — `/sign-in/email`, `/sign-out`,
 * `/forget-password`, `/reset-password`, `/email-otp/*`, `/phone-number/*`,
 * `/callback/google`, `/jwks`, `/token` — is served from this one catch-all.
 *
 * The three sibling routes in this directory are deliberately NOT part of it:
 * `login/`, `verify-2fa/` and `session-context/` are static segments, and Next
 * matches those before a catch-all, so the portal's own two-factor endpoints keep
 * their existing URLs (the login form posts to them) and no Better Auth endpoint
 * is shadowed — none of them is named `login`, `verify-2fa` or `session-context`.
 *
 * Node runtime, not Edge: the handler reaches Prisma.
 */

import { auth } from '@Gezalink/api/auth-server';

export const runtime = 'nodejs';
// Auth endpoints are never cacheable and always need cookies.
export const dynamic = 'force-dynamic';

export const GET = (request: Request) => auth.handler(request);
export const POST = (request: Request) => auth.handler(request);
