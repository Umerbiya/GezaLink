import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';
import { routing } from './i18n/routing';
import createMiddleware from 'next-intl/middleware';

const intlMiddleware = createMiddleware(routing);

// ============================================================================
// BOT / SCRAPER BLOCKLIST
// Block on listing detail pages only — prevents scraping of property data
// ============================================================================

const BLOCKED_UA_PATTERNS = [
  /AhrefsBot/i,
  /SemrushBot/i,
  /DotBot/i,
  /MJ12bot/i,
  /BLEXBot/i,
  /DataForSeoBot/i,
  /GPTBot/i,
  /Claude-Web/i,
  /CCBot/i,
  /anthropic-ai/i,
  /Scrapy/i,
  /python-requests/i,
  /Go-http-client/i,
];

/** Paths on which bot blocking is enforced */
const BOT_BLOCKED_PATTERNS = [
  /^\/[^/]+\/listings\/[^/]+/, // listing detail pages only
];

function isBlockedBot(ua: string | null): boolean {
  if (!ua) return false;
  return BLOCKED_UA_PATTERNS.some((p) => p.test(ua));
}

function isBotBlockedPath(pathname: string): boolean {
  return BOT_BLOCKED_PATTERNS.some((p) => p.test(pathname));
}

// ============================================================================
// AUTH ROUTE GUARDS
// ============================================================================

const PROTECTED_PATTERNS = [
  /^\/[^/]+\/account(\/.*)?$/,
  /^\/[^/]+\/owner(\/.*)?$/,
  /^\/[^/]+\/broker(\/.*)?$/,
  /^\/[^/]+\/showings(\/.*)?$/,
];

const AUTH_ONLY_PATTERNS = [
  /^\/[^/]+\/auth\/login(\/.*)?$/,
  /^\/[^/]+\/auth\/verify(\/.*)?$/,
];

function isProtected(pathname: string) {
  return PROTECTED_PATTERNS.some((p) => p.test(pathname));
}

function isAuthRoute(pathname: string) {
  return AUTH_ONLY_PATTERNS.some((p) => p.test(pathname));
}

// ============================================================================
// MAIN PROXY
// ============================================================================

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.includes('.')
  ) {
    return NextResponse.next();
  }

  // Block known scrapers on listing detail pages
  if (isBotBlockedPath(pathname)) {
    const ua = req.headers.get('user-agent');
    if (isBlockedBot(ua)) {
      return new NextResponse('Forbidden', { status: 403 });
    }
  }

  let intlResponse = intlMiddleware(req);

  // Guard: skip auth if Supabase isn't configured (e.g. missing env vars)
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return intlResponse;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
          intlResponse = intlMiddleware(req);
          cookiesToSet.forEach(({ name, value, options }) =>
            intlResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();

  if (isProtected(pathname) && !user) {
    const locale = pathname.split('/')[1] || routing.defaultLocale;
    const loginUrl = new URL(`/${locale}/auth/login`, req.url);
    loginUrl.searchParams.set('redirect', pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (isAuthRoute(pathname) && user) {
    const locale = pathname.split('/')[1] || routing.defaultLocale;
    return NextResponse.redirect(new URL(`/${locale}`, req.url));
  }

  return intlResponse;
}

export const config = {
  // Match all request paths except static assets
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf)).*)',
  ],
};
