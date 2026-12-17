// R5.3: count uncaught React hydration errors per public page (guest), staging, through the ssh SOCKS tunnel.
import { spawn } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const PORT = 9344; const dir = mkdtempSync(join(tmpdir(), 'hs-'));
const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-sandbox', '--proxy-server=socks5://127.0.0.1:1080', 'about:blank'], { stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-chrome.pid); } catch {} }; process.on('exit', stop);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t; for (let i = 0; i < 40; i++) { try { t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (t.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); let errs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') errs.push(((d.params.exceptionDetails.exception?.description || '').match(/error #(\d+)/) || [])[1] || 'other'); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.value;
await send('Runtime.enable'); await send('Page.enable');
for (const p of process.argv.slice(2)) {
  errs = []; await send('Page.navigate', { url: 'https://staging.gezalink.et' + p });
  for (let k = 0; k < 60 && (await ev('document.readyState')) !== 'complete'; k++) await sleep(1000); await sleep(5000);
  console.log(p.padEnd(60), 'React errors:', errs.length ? errs.join(',') : 'none');
}
stop(); process.exit(0);
