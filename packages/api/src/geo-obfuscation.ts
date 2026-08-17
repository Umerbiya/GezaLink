import crypto from 'node:crypto';

// NOTE: intentionally free of `server-only` (like `media-url.ts`) so the jitter
// can be unit-tested directly. It uses `node:crypto` and is imported only by
// server-only modules (`public/map.ts`, `public/listing-detail.ts`), so it never
// reaches a client bundle in practice.

/**
 * Anti-leakage coordinate obfuscation (R4).
 *
 * Deterministically shifts a listing's exact coordinate by a 120–250 m offset so
 * the true pin never reaches the browser for a `show_map = false` listing, while
 * staying inside the ~400 m "generalized area" circle the client draws. Seeded by
 * the listing id (stable across requests) so the jitter can't be averaged away.
 *
 * This is a faithful port of the Postgres `mobile_listings` view jitter
 * (`marketplace-app/db/2026-07-09-map-leakage-and-listing-details.sql`) so web and
 * mobile obfuscate identically:
 *
 *   angle  = (abs(md5(id||'bearing')[0..8) as int4) % 100000) / 100000 * 2π
 *   dist_m = 120 + (abs(md5(id||'dist')[0..8)   as int4) % 100000) / 100000 * 130
 *   lat' = lat + (dist_m * cos(angle)) / 111320
 *   lng' = lng + (dist_m * sin(angle)) / (111320 * cos(radians(lat)))
 */

const METERS_PER_DEGREE = 111320.0;

/**
 * Reproduces `abs((('x' || substr(md5(seed), 1, 8))::bit(32)::int))` — the first
 * 8 md5 hex chars reinterpreted as a signed 32-bit int, then absolute value.
 * JS `| 0` performs the exact two's-complement ToInt32 reinterpretation Postgres's
 * `bit(32)::int` cast does.
 */
function seededMagnitude(id: string, salt: string): number {
  const hex = crypto.createHash('md5').update(id + salt).digest('hex').slice(0, 8);
  const signed = parseInt(hex, 16) | 0;
  return Math.abs(signed);
}

export function jitterCoord(
  id: string,
  lat: number,
  lng: number
): { lat: number; lng: number } {
  const angle = ((seededMagnitude(id, 'bearing') % 100000) / 100000) * 2 * Math.PI;
  const distM = 120.0 + ((seededMagnitude(id, 'dist') % 100000) / 100000) * 130.0;

  const jitteredLat = lat + (distM * Math.cos(angle)) / METERS_PER_DEGREE;
  const jitteredLng =
    lng + (distM * Math.sin(angle)) / (METERS_PER_DEGREE * Math.cos((lat * Math.PI) / 180));

  return { lat: jitteredLat, lng: jitteredLng };
}
