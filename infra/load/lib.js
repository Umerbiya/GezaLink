// Shared helpers for the S7.2 k6 scripts. The ids and tokens match seed-load.sql.
export const API = (__ENV.API_BASE || 'http://localhost:4100').replace(/\/+$/, '');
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

/** The web search's filter mix: purpose always, a type half the time, an area or a price band sometimes. */
export function webSearchQuery() {
  const p = [`purpose=${pick(['rent', 'sale'])}`];
  if (Math.random() < 0.5) p.push(`property_type=${pick(['apartment', 'house', 'condo', 'commercial', 'land'])}`);
  if (Math.random() < 0.3) p.push(`sub_city_id=00000000-0000-4000-8001-${pad(randInt(1, 3) * 100 + randInt(1, 10))}`);
  if (Math.random() < 0.3) p.push(`bedrooms=${randInt(1, 4)}`);
  if (Math.random() < 0.2) p.push(`sort=${pick(['newest', 'price_asc', 'price_desc'])}`);
  return p.join('&');
}
