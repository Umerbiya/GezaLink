// Shared helpers for the S7.2 k6 scripts. The ids and tokens match seed-load.sql.
/**
 * API_BASE is one origin, or several separated by commas (R5.4: one per replica, so a run measures the replicas themselves and not
 * a proxy in front of them; a proxy would also collapse the per-person X-Forwarded-For below into its own address). `api()` picks
 * the replica for this call: a VU's iterations walk the list, so every replica sees every kind of request.
 */
export const API_BASES = (__ENV.API_BASE || 'http://localhost:4100').split(',').map((b) => b.trim().replace(/\/+$/, '')).filter(Boolean);
export const api = () => API_BASES[(__VU + __ITER) % API_BASES.length];
export const PORTAL = (__ENV.PORTAL_BASE || '').replace(/\/+$/, '');

const pad = (n) => String(n).padStart(12, '0');
/** Listing n (1..50,000) of the fixture. */
export const listingId = (n) => `00000000-0000-4000-a000-${pad(n)}`;
/** Seeker k (1..2,000): profile n = 5,000 + k. */
export const seekerProfileId = (k) => `00000000-0000-4000-9000-${pad(5000 + k)}`;
/** Seeker k's one open thread. */
export const threadId = (k) => `00000000-0000-4000-b000-${pad(k)}`;
export const seekerToken = (k) => `load-seeker-${k}`;
/**
 * One client address per simulated person. apps/api trusts one proxy hop, so behind nginx `req.ip` is the address nginx appended to
 * X-Forwarded-For; k6 connects directly, so it sends that header itself. Without it every request is one IP and the per-IP
 * backstop (`@fastify/rate-limit`, 300 a minute) answers 429, which measures the limiter, not the service.
 */
export const clientIp = (k) => `10.${(k >> 16) & 255}.${(k >> 8) & 255}.${k & 255}`;
export const guestHeaders = () => ({ 'X-Forwarded-For': clientIp(1 + Math.floor(Math.random() * 60000)) });
export const authHeaders = (token, k) => ({
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
  'X-Forwarded-For': clientIp(k ?? 1 + Math.floor(Math.random() * 60000)),
});

export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const randInt = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

export function uuidv4() {
  const h = '0123456789abcdef';
  let s = '';
  for (let i = 0; i < 32; i++) s += h[Math.floor(Math.random() * 16)];
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-8${s.slice(17, 20)}-${s.slice(20, 32)}`;
}

/** Free-text terms for the `q` search: a title word, a description word, an area, a title that names one listing, and a miss. */
export const FREE_TEXT_TERMS = ['Area 2', 'bright', 'quiet home', 'Load listing 123', 'Adama', 'Area 3-7 main road', 'zzzzqx'];
export const freeTextTerm = () => encodeURIComponent(pick(FREE_TEXT_TERMS));

/** The web search's filter mix: purpose always, a type half the time, an area or a price band sometimes. */
export function webSearchQuery() {
  const p = [`purpose=${pick(['rent', 'sale'])}`];
  if (Math.random() < 0.5) p.push(`property_type=${pick(['apartment', 'house', 'condo', 'commercial', 'land'])}`);
  if (Math.random() < 0.3) p.push(`sub_city_id=00000000-0000-4000-8001-${pad(randInt(1, 3) * 100 + randInt(1, 10))}`);
  if (Math.random() < 0.3) p.push(`bedrooms=${randInt(1, 4)}`);
  if (Math.random() < 0.2) p.push(`sort=${pick(['newest', 'price_asc', 'price_desc'])}`);
  return p.join('&');
}
