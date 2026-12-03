/**
 * Boost rotation (S4.5, spec monetization §4): which Premium listings fill the strip at the top of a search, and which Featured
 * listings fill a carousel, in a given hour.
 *
 * Pure and dependency-free, because three callers must agree on it: the portal's search (`packages/api/src/modules/discovery/ranking.ts`),
 * the mobile app (`packages/api-client/src/shared/premium-strip.ts`, a copy: the app cannot import this package) and the tests. A
 * fixture (`__fixtures__/premium-strip.json`) is asserted from both sides, so the two copies cannot drift.
 *
 * **Fairness by construction, not by luck.** The spec says "rotate by a seeded shuffle keyed on (search hash, hour)". A fresh random
 * shuffle every hour gives each listing the same chance but no guarantee: with ten Premium listings and three slots a listing could
 * be missed for a day. This is the same idea with a bound: the candidates are put in a fixed ring ordered by a hash of
 * (search key, listing id), and the strip is a window of `slots` consecutive places whose start advances by `slots` every hour.
 * Every listing is on show at least once in any `ceil(candidates / slots)` consecutive hours, every search sees its own ring (so
 * the same listing is not first everywhere), and one hour's answer is the same for every request, which is also what keeps a cached
 * page and the page after it consistent.
 */

/** 32-bit FNV-1a over the UTF-16 code units of `input`. Unsigned. */
export function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * A finalizer (murmur3's `fmix32`) over the FNV hash. FNV-1a alone keeps nearby inputs near each other: listing ids that differ in
 * their last characters would keep their relative order under every search key, so every search would rank the same listing first.
 * The finalizer spreads each bit of the input over the whole word.
 */
export function mix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

export const HOUR_MS = 3_600_000;

/** The hour a moment belongs to: whole hours since the epoch, UTC. */
export function hourBucket(now: number | Date): number {
  return Math.floor((typeof now === 'number' ? now : now.getTime()) / HOUR_MS);
}

/** Keys that choose how results are ordered or paged, never which results match: they are not part of a search's identity. */
const NOT_A_FILTER = new Set(['sort', 'cursor', 'page', 'limit', 'offset']);

function isUnset(v: unknown): boolean {
  return v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && v.length === 0);
}

/**
 * A canonical string for a filter set: the same filters in any key order, any array order and any letter case give the same key,
 * and `sort` and paging never change it. This is the "search hash" that seeds the ring.
 */
export function searchKey(filters: Readonly<Record<string, unknown>>): string {
  const entries: [string, unknown][] = [];
  for (const [k, v] of Object.entries(filters)) {
    if (NOT_A_FILTER.has(k) || isUnset(v)) continue;
    let value: unknown = v;
    if (Array.isArray(v)) value = v.map((x) => String(x).trim().toLowerCase()).sort();
    else if (typeof v === 'string') value = v.trim().toLowerCase();
    entries.push([k, value]);
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(entries);
}

export interface RotationOptions {
  /** `searchKey(filters)`, or a scope such as `featured:home` / `featured:city:<id>`. */
  key: string;
  /** `hourBucket(now)`. */
  hour: number;
  /** How many places the strip has. */
  slots: number;
}

/**
 * The strip for this hour: up to `slots` of `candidates`, in display order. Deterministic in (`candidates`, `key`, `hour`,
 * `slots`) and independent of the order the candidates arrive in.
 */
export function rotate<T extends { id: string }>(candidates: readonly T[], { key, hour, slots }: RotationOptions): T[] {
  const m = candidates.length;
  const k = Math.min(Math.max(0, Math.floor(slots)), m);
  if (k === 0) return [];
  const ring = candidates
    .map((c) => ({ c, h: mix32(fnv1a32(`${key}|${c.id}`)) }))
    .sort((a, b) => a.h - b.h || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0))
    .map((x) => x.c);
  const start = (Math.max(0, Math.floor(hour)) * k) % m;
  return Array.from({ length: k }, (_, i) => ring[(start + i) % m]);
}

/** How many consecutive hours cover every candidate once: the bound the fairness guarantee is stated in. */
export function rotationPeriodHours(candidates: number, slots: number): number {
  if (candidates <= 0 || slots <= 0) return 0;
  return Math.ceil(candidates / Math.min(slots, candidates));
}

/**
 * Splits an already filtered, already ordered result list into the Premium strip and the organic rest, for a client that holds the
 * whole result set (the mobile app). `isPremium` says which results carry a live Premium boost. The strip is taken out of the
 * organic list, so no listing appears twice; every other listing keeps its place.
 */
export function splitPremiumStrip<T extends { id: string }>(
  results: readonly T[],
  isPremium: (item: T) => boolean,
  options: RotationOptions,
): { strip: T[]; organic: T[] } {
  const strip = rotate(results.filter(isPremium), options);
  if (strip.length === 0) return { strip, organic: [...results] };
  const taken = new Set(strip.map((s) => s.id));
  return { strip, organic: results.filter((r) => !taken.has(r.id)) };
}
