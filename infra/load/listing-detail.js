// S7.2: the listing detail. The app's screen reads the listing with its media and the lister card; the web page is the
// portal's (cached) listing page. No numeric target in the plan; the search target (p95 < 400 ms) is applied.
//
//   k6 run -e API_BASE=http://localhost:4100 -e PORTAL_BASE=http://localhost:3100 infra/load/listing-detail.js
import http from 'k6/http';
import { check } from 'k6';
import { PORTAL, api, authHeaders, guestHeaders, listingId, randInt, seekerToken } from './lib.js';

const RATE = Number(__ENV.RATE || 50);
const DURATION = __ENV.DURATION || '2m';

const scenarios = {
  app_detail: { executor: 'constant-arrival-rate', exec: 'appDetail', rate: RATE, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 50, maxVUs: 400 },
};
if (PORTAL) {
  scenarios.web_detail = { executor: 'constant-arrival-rate', exec: 'webDetail', rate: RATE, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 50, maxVUs: 400 };
}

export const options = {
  scenarios,
  thresholds: {
    'http_req_duration{scenario:app_detail}': ['p(95)<400'],
    ...(PORTAL ? { 'http_req_duration{scenario:web_detail}': ['p(95)<400'] } : {}),
    http_req_failed: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function appDetail() {
  const id = listingId(randInt(1, 50000));
  const k = randInt(1, 2000);
  const headers = authHeaders(seekerToken(k), k);
  const API = api();
  const responses = http.batch([
    ['GET', `${API}/v1/listings/${id}`, null, { headers, tags: { name: 'GET /v1/listings/:id' } }],
    ['GET', `${API}/v1/listings/${id}/lister`, null, { headers, tags: { name: 'GET /v1/listings/:id/lister' } }],
  ]);
  check(responses[0], { 'detail 200': (r) => r.status === 200 });
  check(responses[1], { 'lister 200': (r) => r.status === 200 });
}

export function webDetail() {
  const res = http.get(`${PORTAL}/en/listings/${listingId(randInt(1, 50000))}`, { headers: guestHeaders(), tags: { name: 'GET /en/listings/:id' } });
  check(res, { 'page 200': (r) => r.status === 200 });
}
