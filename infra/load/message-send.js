// S7.2: the message send path, POST /v1/conversations/:id/messages (`_send_message`: the door, the row, the realtime NOTIFY
// and the push job, one transaction). Target p95 < 250 ms.
//
// Each VU is one seeker writing in their own thread, so the 30-a-minute per-person limit is never what is measured: at RATE
// sends a second over 2,000 seekers, one person sends far fewer than 30 a minute.
//
//   k6 run -e API_BASE=http://localhost:4100 -e RATE=50 infra/load/message-send.js
import http from 'k6/http';
import { check } from 'k6';
import { api, authHeaders, randInt, seekerToken, threadId, uuidv4 } from './lib.js';

const RATE = Number(__ENV.RATE || 50);
const DURATION = __ENV.DURATION || '2m';
const SEEKERS = Number(__ENV.SEEKERS || 2000);

export const options = {
  scenarios: {
    send: { executor: 'constant-arrival-rate', exec: 'send', rate: RATE, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 50, maxVUs: 400 },
    inbox: { executor: 'constant-arrival-rate', exec: 'inbox', rate: Math.max(1, Math.round(RATE / 2)), timeUnit: '1s', duration: DURATION, preAllocatedVUs: 20, maxVUs: 200 },
  },
  thresholds: {
    'http_req_duration{scenario:send}': ['p(95)<250'],
    'http_req_duration{scenario:inbox}': ['p(95)<400'],
    http_req_failed: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function send() {
  const k = randInt(1, SEEKERS);
  const res = http.post(
    `${api()}/v1/conversations/${threadId(k)}/messages`,
    JSON.stringify({ body: `Load message ${Date.now()}`, client_id: uuidv4() }),
    { headers: authHeaders(seekerToken(k), k), tags: { name: 'POST /v1/conversations/:id/messages' } },
  );
  check(res, { 'send 200': (r) => r.status === 200 });
}

/** The inbox list and the open thread's page, which the sender's screens read next. */
export function inbox() {
  const k = randInt(1, SEEKERS);
  const API = api();
  const responses = http.batch([
    ['GET', `${API}/v1/conversations`, null, { headers: authHeaders(seekerToken(k), k), tags: { name: 'GET /v1/conversations' } }],
    ['GET', `${API}/v1/conversations/${threadId(k)}/messages?limit=50`, null, { headers: authHeaders(seekerToken(k), k), tags: { name: 'GET /v1/conversations/:id/messages' } }],
  ]);
  check(responses[0], { 'inbox 200': (r) => r.status === 200 });
  check(responses[1], { 'thread 200': (r) => r.status === 200 });
}
