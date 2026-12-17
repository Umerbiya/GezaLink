import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const PORT = 9338; const dir = mkdtempSync(join(tmpdir(), 'title-'));
const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-sandbox', '--proxy-server=socks5://127.0.0.1:1080', 'about:blank'], { stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-chrome.pid); } catch {} }; process.on('exit', stop);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let t; for (let i = 0; i < 40; i++) { try { t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (t.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(t.find((x) => x.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const logs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') logs.push(d.params.exceptionDetails.text); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result?.value;
await send('Runtime.enable'); await send('Page.enable');
for (const p of ['/en', '/en/listings/a05e1868-91f4-4237-8595-52b0aa168fe0', '/am/listings/a05e1868-91f4-4237-8595-52b0aa168fe0', '/en/listings/6457de76-ed45-45c4-8785-251968060863', '/am/listings/6457de76-ed45-45c4-8785-251968060863']) {
  await send('Page.navigate', { url: 'https://staging.gezalink.et' + p }); for (let k = 0; k < 40 && (await ev('document.readyState')) !== 'complete'; k++) await sleep(1000); await sleep(3000);
  console.log(p.slice(0, 40), '| title:', JSON.stringify(await ev('document.title')), '| titleEls:', await ev('document.querySelectorAll("title").length'), '| h1:', JSON.stringify((await ev('(document.querySelector("h1")||{}).textContent')) || null)?.slice(0, 50));
}
console.log('exceptions:', logs.slice(0, 3));
stop(); process.exit(0);
