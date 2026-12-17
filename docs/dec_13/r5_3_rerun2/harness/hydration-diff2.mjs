// R5.3: which text differs between the server HTML and the hydrated DOM on a public listing page (React error 418). Staging only, guest.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const PORT = 9342; const dir = mkdtempSync(join(tmpdir(), 'hyd-'));
const proxy = process.env.PROXY ? [`--proxy-server=${process.env.PROXY}`] : [];
const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-sandbox', ...proxy, 'about:blank'], { stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-chrome.pid); } catch {} }; process.on('exit', stop);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t; for (let i = 0; i < 40; i++) { try { t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (t.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const errs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') errs.push((d.params.exceptionDetails.exception?.description || '').split('\n')[0].slice(0, 160)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
await send('Runtime.enable'); await send('Page.enable');
const PATH = process.argv[2] || '/en/listings/a05e1868-91f4-4237-8595-52b0aa168fe0';
await send('Page.navigate', { url: 'https://staging.gezalink.et' + PATH });
for (let k = 0; k < 60 && (await ev('document.readyState')) !== 'complete'; k++) await sleep(1000);
await sleep(4000);
const out = await ev(`(async () => {
  const html = await (await fetch(location.href, { credentials: 'omit' })).text();
  const d = new DOMParser().parseFromString(html, 'text/html');
  const seq = (root) => { const o = []; const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT); let n; while ((n = w.nextNode())) { if (['SCRIPT','STYLE','NOSCRIPT','LINK','META','TEMPLATE'].includes(n.tagName)) continue; let depth = 0, p = n; while (p && p !== root) { depth++; p = p.parentElement; } o.push(depth + ':' + n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + '|' + (n.getAttribute('class') || '').slice(0, 50)); } return o; };
  const a = seq(d.body), b = seq(document.body);
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return JSON.stringify({ counts: [a.length, b.length], firstDivergence: i, server: a.slice(Math.max(0, i - 3), i + 6), client: b.slice(Math.max(0, i - 3), i + 6) }, null, 1);
})()`);
console.log(out); console.log('errors:', errs);
stop(); process.exit(0);
