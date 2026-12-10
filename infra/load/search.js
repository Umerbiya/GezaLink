// S7.2: search with the Premium strip. Target p95 < 400 ms.
//
// Two surfaces search:
//   app_feed    GET /v1/listings?limit=N on apps/api: the mobile app's feed. The app cuts the Premium strip from the
//               rows' listing_badges, so the strip costs this read nothing extra. Sends the paged-feed marker
//               (x-app-feed: 2, so LIMIT defaults to 50, max 100). FEED_LEGACY=1 drops the marker and asks the
//               installed builds' way (limit 1000, FEED_LIMIT=1000) to measure that cost.
//   web_search  GET {PORTAL_BASE}/en/listings?<filters> on the portal: runSearch (strip candidates, pick, organic page, count,
//               badges) and the page render. Runs only when PORTAL_BASE is set.
//
//   k6 run -e API_BASE=http://localhost:4100 -e PORTAL_BASE=http://localhost:3100 -e FEED_LIMIT=1000 infra/load/search.js
import http from 'k6/http';
import { check } from 'k6';
import { API, PORTAL, guestHeaders, webSearchQuery } from './lib.js';

const FEED_LEGACY = __ENV.FEED_LEGACY === '1';
const FEED_LIMIT = Number(__ENV.FEED_LIMIT || (FEED_LEGACY ? 1000 : 50));
const RATE = Number(__ENV.RATE || 20); // requests per second per scenario
const DURATION = __ENV.DURATION || '2m';

const scenarios = {
  app_feed: { executor: 'constant-arrival-rate', exec: 'appFeed', rate: RATE, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 50, maxVUs: 400 },
};
if (PORTAL) {
  scenarios.web_search = { executor: 'constant-arrival-rate', exec: 'webSearch', rate: RATE, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 50, maxVUs: 400 };
}

export const options = {
  scenarios,
  thresholds: {
    'http_req_duration{scenario:app_feed}': ['p(95)<400'],
    ...(PORTAL ? { 'http_req_duration{scenario:web_search}': ['p(95)<400'] } : {}),
    http_req_failed: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function appFeed() {
  const offset = Math.random() < 0.8 ? 0 : FEED_LIMIT * Math.floor(Math.random() * 3);
  const headers = FEED_LEGACY ? guestHeaders() : { ...guestHeaders(), 'x-app-feed': '2' };
  const res = http.get(`${API}/v1/listings?limit=${FEED_LIMIT}&offset=${offset}`, { headers, tags: { name: 'GET /v1/listings' } });
  check(res, { 'feed 200': (r) => r.status === 200 });
}

export function webSearch() {
  const res = http.get(`${PORTAL}/en/listings?${webSearchQuery()}`, { headers: guestHeaders(), tags: { name: 'GET /en/listings' } });
  check(res, { 'search 200': (r) => r.status === 200 });
}
