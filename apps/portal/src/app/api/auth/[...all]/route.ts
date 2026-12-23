/**
 * The Better Auth HTTP surface, mounted where the Supabase routes used to live.
 *
 * `basePath: '/api/auth'` in `packages/auth/src/index.ts` means every endpoint
 * the browser client and the Expo apps call — `/sign-in/email`, `/sign-out`,
 * `/request-password-reset`, `/reset-password`, `/email-otp/*`, `/phone-number/*`,
 * `/callback/google`, `/jwks`, `/token` — is served from this one catch-all.
 *
 * The three sibling routes in this directory are deliberately NOT part of it:
 * `login/`, `verify-2fa/` and `session-context/` are static segments, and Next
 * matches those before a catch-all, so the portal's own two-factor endpoints keep
 * their existing URLs (the login form posts to them) and no Better Auth endpoint
 * is shadowed — none of them is named `login`, `verify-2fa` or `session-context`.
 *
 * Rate limits (dec-8 M1): a POST meets the same Redis windows as `apps/api`'s `/v1/auth/*` (`@Gezalink/api/auth-limits`, one table)
 * before Better Auth sees it. Without them this route let anyone text codes to any number with only Better Auth's per-process
 * limiter in the way. The per-IP key is `clientIpFrom` (the hop the edge proxy appended), never the first `x-forwarded-for` entry.
 *
 * Node runtime, not Edge: the handler reaches Prisma.
 */

import { auth } from '@Gezalink/api/auth-server';
import { authContentTypeAllowed, authRequestAllowed } from '@Gezalink/api/auth-limits';
import { clientIpFrom } from '@Gezalink/api/ratelimit';

export const runtime = 'nodejs';
// Auth endpoints are never cacheable and always need cookies.
export const dynamic = 'force-dynamic';

export const GET = (request: Request) => auth.handler(request);
export async function POST(request: Request) {
  const path = new URL(request.url).pathname.replace(/^\/api\/auth/, '');
  const hasBody = (await request.clone().text()) !== '';
  if (!authContentTypeAllowed(path, request.headers.get('content-type'), hasBody)) {
    return Response.json({ data: null, error: 'unsupported_media_type', message: 'unsupported_media_type' }, { status: 415 });
  }
  // a clone, so Better Auth can still read the body; an unreadable one is left to Better Auth to refuse
  const body: unknown = await request.clone().json().catch(() => null);
  if (!(await authRequestAllowed(path, body, clientIpFrom(request.headers.get('x-forwarded-for'))))) {
    return Response.json({ data: null, error: 'rate_limited', message: 'rate_limited' }, { status: 429 });
  }
  return auth.handler(request);
}
