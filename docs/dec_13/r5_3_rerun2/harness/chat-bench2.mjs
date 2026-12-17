// R5.3 F3, signed-in: a staging member's inbox page in headless Chrome must receive a message over its own EventSource
// (no CSP error), and show it long before the ~20 s polling fallback.
// Reads credentials from files next to this script; never prints them. Staging only.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const pexec = promisify(execFile);
const MODE = process.env.SEND_FROM || 'local'; // local: the seeker's POST leaves this machine; host: it leaves the staging host (the recipient's view alone)
const HOST = '161.97.86.152';
const SSH = ['-o', 'ControlMaster=auto', '-o', 'ControlPath=/tmp/chatbench-cm-%C', '-o', 'ControlPersist=120', '-o', 'ConnectTimeout=10', HOST];
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(HERE, f), 'utf8').trim();
const PORTAL = 'https://staging.gezalink.et';
const API = 'https://api.staging.gezalink.et';
const CONV = JSON.parse(read('conv.json')).data.conversation_id;
const SEEKER_TOKEN = read('stok.txt');
const LISTER_EMAIL = 'r53-lister2@staging.gezalink.et';
const LISTER_PW = read('lister.pw');
const PORT = 9335;
const N = Number(process.env.N || 10);
const GAP = Number(process.env.GAP_MS || 6000);

const dir = mkdtempSync(join(tmpdir(), 'chat-'));
const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-sandbox', 'about:blank'], { stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-chrome.pid); } catch {} };
process.on('exit', stop);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let targets;
for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.length) break; } catch {} await sleep(250); }
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
const logs = [], sse = [], reqs = [], net = [], evIds = new Set(), allReqs = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); }
  const p = d.params;
  if (d.method === 'Log.entryAdded') logs.push(p.entry.text);
  if (d.method === 'Runtime.consoleAPICalled') logs.push(p.args.map((a) => a.value ?? a.description).join(' '));
  if (d.method === 'Network.requestWillBeSent' && /\/v1\/events/.test(p.request.url)) reqs.push({ url: p.request.url.replace(/topics=.*/, 'topics=<redacted>'), t: Date.now() });
  if (d.method === 'Network.requestWillBeSent' && /\/v1\/events/.test(p.request.url)) evIds.add(p.requestId);
  if (p && evIds.has(p.requestId)) {
    if (d.method === 'Network.responseReceived') net.push({ ev: 'response', status: p.response.status, mime: p.response.mimeType, acao: p.response.headers['access-control-allow-origin'], acac: p.response.headers['access-control-allow-credentials'] });
    if (d.method === 'Network.requestWillBeSentExtraInfo') net.push({ ev: 'request', cookiesSent: (p.associatedCookies ?? []).filter((c) => !c.blockedReasons?.length).map((c) => c.cookie.name), cookiesBlocked: (p.associatedCookies ?? []).filter((c) => c.blockedReasons?.length).map((c) => ({ name: c.cookie.name, why: c.blockedReasons })), hasCookieHeader: Boolean(p.headers?.cookie || p.headers?.Cookie) });
    if (d.method === 'Network.loadingFailed') net.push({ ev: 'failed', error: p.errorText, blocked: p.blockedReason, cors: p.corsErrorStatus });
  }
  if (d.method === 'Network.requestWillBeSent') allReqs.set(p.requestId, { m: p.request.method, u: p.request.url.replace(/^https:\/\/[^/]+/, '').replace(/[0-9a-f-]{36}/g, ':id').slice(0, 70), t0: Date.now() });
  if (d.method === 'Network.loadingFinished' && allReqs.has(p.requestId)) allReqs.get(p.requestId).t1 = Date.now();
  if (d.method === 'Network.eventSourceMessageReceived') sse.push({ name: p.eventName, t: Date.now() });
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
for (const m of ['Log.enable', 'Runtime.enable', 'Page.enable', 'Network.enable']) await send(m);


const out = { at: new Date().toISOString(), n: N, runs: [] };
await send('Page.navigate', { url: `${PORTAL}/en` });
await sleep(5000);
out.signIn = await ev(`(async () => { const r = await fetch('/api/auth/sign-in/email', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ email: ${JSON.stringify(LISTER_EMAIL)}, password: ${JSON.stringify(LISTER_PW)} }) }); return 'HTTP ' + r.status; })()`);
await send('Page.navigate', { url: `${PORTAL}/en/inbox/${CONV}` });
await sleep(9000);
out.path = await ev('location.pathname');
out.eventSourceRequests = reqs.length;
// clock offset host - local, from the min-RTT sample of 15 (ms; positive: the host clock is ahead)
let offset = 0, offsetRtt = null;
if (MODE === 'host') {
  for (let i = 0; i < 15; i++) {
    const a = Date.now(); const { stdout } = await pexec('ssh', [...SSH, 'date +%s%3N']); const b = Date.now();
    if (offsetRtt === null || b - a < offsetRtt) { offsetRtt = b - a; offset = Number(stdout.trim()) - (a + b) / 2; }
  }
  out.clockOffsetMs = Math.round(offset); out.clockOffsetRttMs = offsetRtt;
}
const sendScript = (marker, cid) => `T0=$(date +%s%3N); C=$(curl -s -o /dev/null -w "%{http_code}" -X POST ${API}/v1/conversations/${CONV}/messages -H "authorization: Bearer ${SEEKER_TOKEN}" -H "origin: ${PORTAL}" -H "content-type: application/json" -d '{"body":"${marker}","client_id":"${cid}"}'); echo "$T0 $(date +%s%3N) $C"`;
for (let k = 0; k < N; k++) {
  const marker = `R5.3 latency bench ${MODE} ${k + 1}/${N} ${Date.now()}`;
  const cid = crypto.randomUUID();
  let t0 = Date.now(), tSend = 0, status = null, err = null, commitLocal = null;
  try {
    if (MODE === 'host') {
      const { stdout } = await pexec('ssh', [...SSH, sendScript(marker, cid)], { timeout: 30000 });
      const [h0, h1, code] = stdout.trim().split(' ');
      status = Number(code); tSend = Date.now(); commitLocal = Number(h1) - offset; t0 = Number(h0) - offset;
    } else {
      const sr = await fetch(`${API}/v1/conversations/${CONV}/messages`, { method: 'POST', headers: { authorization: `Bearer ${SEEKER_TOKEN}`, origin: PORTAL, 'content-type': 'application/json' }, body: JSON.stringify({ body: marker, client_id: cid }), signal: AbortSignal.timeout(30000) });
      status = sr.status; tSend = Date.now(); commitLocal = tSend;
    }
  } catch (e) { err = String(e.cause?.code || e.message).slice(0, 60); }
  if (err) { out.runs.push({ k: k + 1, error: err }); await sleep(GAP); continue; }
  let shownAt = 0;
  for (let i = 0; i < 300 && !shownAt; i++) { if (await ev(`document.body.innerText.includes(${JSON.stringify(marker)})`)) shownAt = Date.now(); else await sleep(50); }
  const firstSse = sse.find((e) => e.t >= t0 - 50 && /message|inbox|conversation/i.test(e.name));
  const refetch = [...allReqs.values()].filter((r) => r.t0 >= t0 && !/v1\/events/.test(r.u) && r.t1);
  out.runs.push({ k: k + 1, status, sendMs: tSend - t0, sseAtMs: firstSse ? Math.round(firstSse.t - t0) : null,
    // what the recipient lives: from the moment the server had committed (the response) to the message on screen
    shownMs: shownAt ? Math.round(shownAt - t0) : null, afterCommitMs: shownAt ? Math.round(shownAt - commitLocal) : null,
    afterSseMs: shownAt && firstSse ? Math.round(shownAt - firstSse.t) : null,
    refetch: refetch.map((r) => `${r.m} ${r.u} +${Math.round(r.t0 - t0)} took ${r.t1 - r.t0}`) });
  await sleep(GAP);
}
const okRuns = out.runs.filter((r) => !r.error);
const stat = (key) => { const v = okRuns.map((r) => r[key]).filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); const q = (p) => v.length ? v[Math.min(v.length - 1, Math.ceil(p * v.length) - 1)] : null; return { n: v.length, p50: q(0.5), p95: q(0.95), max: v[v.length - 1] ?? null }; };
out.summary = { mode: MODE, runs: N, failedSends: out.runs.length - okRuns.length, sendToDisplay: stat('shownMs'), commitToDisplay: stat('afterCommitMs'), sseToDisplay: stat('afterSseMs'), sendRequest: stat('sendMs') };
out.cspErrors = logs.filter((l) => /Content Security Policy|Refused to connect/i.test(l)).map((l) => l.slice(0, 200));
out.eventSourceUrls = reqs.length;
console.log(JSON.stringify(out, null, 1));
stop();
process.exit(0);
