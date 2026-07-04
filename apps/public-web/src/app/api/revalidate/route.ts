import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { PUBLIC_CACHE_TAGS } from '@kiraylink/api/cache-tags';

// POST /api/revalidate
//
// On-demand cache invalidation for public-web (§5.7). The portal (server actions
// + lifecycle crons) calls this after listing approval/rejection, renewal,
// demotion/soft-delete, FOMO close-out, boost activation/deactivation, and
// system-config changes, so the cached homepage aggregates rebuild immediately
// instead of waiting out their ISR window.
//
// Secured by REVALIDATE_SECRET (falls back to CRON_SECRET). When neither is set
// (local dev) auth is skipped so it can be exercised by hand.

const VALID_TAGS = new Set<string>(Object.values(PUBLIC_CACHE_TAGS));

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.REVALIDATE_SECRET ?? process.env.CRON_SECRET;
  if (!secret) return true; // dev convenience — no secret configured
  return request.headers.get('x-revalidate-secret') === secret;
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { tags?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const tags = Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === 'string') : [];
  // Only honor known tags — an attacker (or a typo) can't force arbitrary purges.
  const accepted = tags.filter((t) => VALID_TAGS.has(t));

  // Next 16 two-arg form: 'max' marks the tag stale with stale-while-revalidate
  // semantics (non-blocking) — the single-arg form is deprecated.
  for (const tag of accepted) {
    revalidateTag(tag, 'max');
  }

  return NextResponse.json({ ok: true, revalidated: accepted });
}
