#!/usr/bin/env node
// S7.2: 2,000 concurrent SSE connections to GET /v1/events, held for a while, with a delivery probe.
//
// k6 has no SSE client in its core, and the xk6-sse extension needs a custom k6 build, so this one is plain Node (fetch streams).
// Each of CONNECTIONS seekers (seed-load.sql) subscribes to its inbox and its one thread, exactly as the app's open thread does.
// While they are held, PROBES of them send a message into their own thread every PROBE_EVERY_MS and time how long the
// `conversation:<id>` event takes to come back on their own stream: the send-to-delivery latency through _send_message, NOTIFY,
// the one LISTEN connection and the fan-out.
//
//   API_BASE=http://localhost:4100 CONNECTIONS=2000 HOLD_S=120 node infra/load/sse-soak.mjs
//   API_BASE=http://api-1:4000,http://api-2:4000 CONNECTIONS=2000 HOLD_S=90 node infra/load/sse-soak.mjs   # two replicas
//
// Run it on its own (or with message-send.js for background traffic). It prints one JSON summary line at the end.

// API_BASE is one origin or several, comma separated (R5.4: one per replica). Connection k streams from base k % n and its probe sends
// through the NEXT base, so with two replicas every probe crosses replicas: the event has to travel send -> NOTIFY -> the other
// replica's one LISTEN connection -> its fan-out, which is what "SSE is replica-safe" claims.
const BASES = (process.env.API_BASE || 'http://localhost:4100').split(',').map((b) => b.trim().replace(/\/+$/, '')).filter(Boolean);
const streamBase = (k) => BASES[k % BASES.length];
const sendBase = (k) => BASES[(k + 1) % BASES.length];
const CONNECTIONS = Number(process.env.CONNECTIONS || 2000);
const HOLD_S = Number(process.env.HOLD_S || 120);
const RAMP_S = Number(process.env.RAMP_S || 30);
const PROBES = Number(process.env.PROBES || 20);
const PROBE_EVERY_MS = Number(process.env.PROBE_EVERY_MS || 3000);

const pad = (n) => String(n).padStart(12, '0');
const profile = (k) => `00000000-0000-4000-9000-${pad(5000 + k)}`;
const thread = (k) => `00000000-0000-4000-b000-${pad(k)}`;
const ip = (k) => `10.${(k >> 16) & 255}.${(k >> 8) & 255}.${k & 255}`;
const headers = (k) => ({ Authorization: `Bearer load-seeker-${k}`, 'X-Forwarded-For': ip(k) });

const pct = (xs, p) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};

const stats = { connected: 0, failed: 0, dropped: 0, events: 0, connectMs: [], deliveryMs: [], probeSends: 0, probeLost: 0, errors: {} };
const waiters = new Map(); // k -> resolve(eventTime)
const controllers = [];

async function open(k) {
  const ac = new AbortController();
  controllers.push(ac);
  const t0 = performance.now();
  try {
    const res = await fetch(`${streamBase(k)}/v1/events?topics=inbox:${profile(k)},conversation:${thread(k)}`, { headers: headers(k), signal: ac.signal });
    if (res.status !== 200 || !res.body) {
      stats.failed++;
      stats.errors[res.status] = (stats.errors[res.status] || 0) + 1;
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let first = true;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        if (!ac.signal.aborted) stats.dropped++;
        return;
      }
      buf += decoder.decode(value, { stream: true });
      if (first && buf.includes(': connected')) {
        first = false;
        stats.connected++;
        stats.connectMs.push(performance.now() - t0);
      }
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const m = frame.match(/^event: (.+)$/m);
        if (!m) continue;
        stats.events++;
        if (m[1] === `conversation:${thread(k)}`) waiters.get(k)?.(performance.now());
      }
    }
  } catch (err) {
    if (ac.signal.aborted) return;
    stats.failed++;
    const key = err?.cause?.code || err?.name || 'error';
    stats.errors[key] = (stats.errors[key] || 0) + 1;
  }
}

async function probe(k) {
  const delivered = new Promise((resolve) => waiters.set(k, resolve));
  const t0 = performance.now();
  const res = await fetch(`${sendBase(k)}/v1/conversations/${thread(k)}/messages`, {
    method: 'POST',
    headers: { ...headers(k), 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: `sse probe ${Date.now()}`, client_id: crypto.randomUUID() }),
  }).catch(() => null);
  stats.probeSends++;
  if (!res || res.status !== 200) {
    stats.probeLost++;
    waiters.delete(k);
    return;
  }
  const at = await Promise.race([delivered, new Promise((r) => setTimeout(() => r(null), 10_000))]);
  waiters.delete(k);
  if (at === null) stats.probeLost++;
  else stats.deliveryMs.push(at - t0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const started = Date.now();
const streams = [];
for (let k = 1; k <= CONNECTIONS; k++) {
  streams.push(open(k));
  if (k % 50 === 0) await sleep((RAMP_S * 1000 * 50) / CONNECTIONS);
}
await sleep(2000);
const rampedAt = Date.now();
const heldAfterRamp = stats.connected;

// The probe seekers are spread over the whole range; each sends every PROBE_EVERY_MS (well under the 30-a-minute limit).
const probeIds = Array.from({ length: PROBES }, (_, i) => 1 + Math.floor((i * CONNECTIONS) / PROBES));
const until = rampedAt + HOLD_S * 1000;
await Promise.all(
  probeIds.map(async (k, i) => {
    await sleep((i * PROBE_EVERY_MS) / PROBES);
    while (Date.now() < until) {
      await probe(k);
      await sleep(PROBE_EVERY_MS);
    }
  }),
);
const heldAtEnd = stats.connected - stats.dropped;

for (const ac of controllers) ac.abort();
await Promise.allSettled(streams);

console.log(JSON.stringify({
  bases: BASES.length,
  cross_replica_probes: BASES.length > 1,
  connections: CONNECTIONS,
  connected: stats.connected,
  held_after_ramp: heldAfterRamp,
  held_at_end: heldAtEnd,
  failed: stats.failed,
  dropped: stats.dropped,
  errors: stats.errors,
  connect_ms: { p50: pct(stats.connectMs, 50), p95: pct(stats.connectMs, 95), max: pct(stats.connectMs, 100) },
  delivery_ms: { n: stats.deliveryMs.length, p50: pct(stats.deliveryMs, 50), p95: pct(stats.deliveryMs, 95), max: pct(stats.deliveryMs, 100) },
  probe_sends: stats.probeSends,
  probe_lost: stats.probeLost,
  events_received: stats.events,
  ramp_s: Math.round((rampedAt - started) / 1000),
  hold_s: HOLD_S,
}));
