/**
 * Decide whether a listing image should go through the Next.js image optimizer.
 *
 * `next.config.ts` intentionally locks `remotePatterns` to the Supabase CDN (and
 * an optional media CDN) to avoid an open image proxy. Real listing media lives
 * there. Seed/sample data, however, references external hosts (e.g. Unsplash) —
 * those are served `unoptimized` (a plain <img> src, bypassing the optimizer and
 * its host allow-list) so they render without widening remotePatterns.
 *
 * Returns true when the optimizer should be BYPASSED (i.e. pass to `unoptimized`).
 */
export function shouldBypassOptimizer(src: string | null | undefined): boolean {
  if (!src || !src.startsWith('http')) return false; // relative/local — optimizable

  try {
    const host = new URL(src).hostname;
    const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const cdnBase = process.env.NEXT_PUBLIC_MEDIA_CDN_BASE;
    const allowed = new Set<string>();
    if (supaUrl) allowed.add(new URL(supaUrl).hostname);
    if (cdnBase) allowed.add(new URL(cdnBase).hostname);
    return !allowed.has(host);
  } catch {
    return true; // unparseable — don't hand it to the optimizer
  }
}
