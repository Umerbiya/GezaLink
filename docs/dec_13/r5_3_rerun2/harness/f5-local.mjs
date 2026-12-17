// R5.3 finding F5: load public listing pages from a LOCAL `next dev` (unminified React) and print every console error in full,
// including React's hydration diff. Usage: node f5-local.mjs <origin> <runs> <path> [<path> ...]
// Runs headless Chrome with a throwaway profile; touches nothing but the page it loads.
import { spawn } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [origin, runs, ...paths] = process.argv.slice(2);
const PORT = 9355; const dir = mkdtempSync(join(tmpdir(), 'f5-'));
const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-sandbox', 'about:blank'], { stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-chrome.pid); } catch {} }; process.on('exit', stop);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t; for (let i = 0; i < 40; i++) { try { t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (t.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); let msgs = [];
const argText = (a) => a.value ?? a.description ?? a.unserializableValue ?? '';
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') msgs.push('EXCEPTION ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  if (d.method === 'Runtime.consoleAPICalled' && (d.params.type === 'error' || d.params.type === 'warning')) msgs.push(d.params.type.toUpperCase() + ' ' + d.params.args.map(argText).join(' '));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.value;
await send('Runtime.enable'); await send('Page.enable');
const summary = {};
for (const p of paths) for (let n = 1; n <= Number(runs); n++) {
  msgs = []; await send('Page.navigate', { url: origin + p });
  for (let k = 0; k < 90 && (await ev('document.readyState')) !== 'complete'; k++) await sleep(1000); await sleep(4000);
  const hyd = msgs.filter((x) => /hydrat|did not match|didn't match|#418|#423|#425/i.test(x));
  summary[p] = summary[p] || { loads: 0, withHydrationError: 0 }; summary[p].loads++; if (hyd.length) summary[p].withHydrationError++;
  console.log(`--- ${p} run ${n}: ${msgs.length} console error/warning(s), ${hyd.length} hydration`);
  if (process.env.EVAL) console.log('EVAL =>', JSON.stringify(await ev(process.env.EVAL)));
  if (process.env.SHOW_ALL) for (const x of msgs) console.log(x.slice(0, 4000));
  else for (const x of hyd.slice(0, 1)) console.log(x.slice(0, 4000));
}
console.log('SUMMARY', JSON.stringify(summary, null, 1));
stop(); process.exit(0);
