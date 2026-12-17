// R5.3 C6.6 (axe half): axe-core on member pages of staging, signed in as a staging test member, headless Chrome. Staging only.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(HERE, f), 'utf8').trim();
const PORTAL = 'https://staging.gezalink.et';
const AXE = readFileSync(process.argv[2], 'utf8');
const CONV = JSON.parse(read('conv.json')).data.conversation_id;
const L = process.env.LOC || 'en'; const DRAFT = '29c83147-f513-4bf1-8a39-46349f796ccf'; const PAGES = ['/dashboard', '/dashboard/plan', '/dashboard/invoices', '/dashboard/listings/new', '/dashboard/listings/' + DRAFT + '/edit', '/inbox', '/inbox/' + CONV, '/account', '/account/notifications', '/offers', '/viewings', '/listings/a05e1868-91f4-4237-8595-52b0aa168fe0'].map((p) => '/' + L + p);
const PORT = 9336;
const dir = mkdtempSync(join(tmpdir(), 'axe-'));
const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-sandbox', '--window-size=1366,900', 'about:blank'], { stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-chrome.pid); } catch {} };
process.on('exit', stop);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: `${PORTAL}/en` }); await sleep(5000);
const si = await ev(`(async()=>{const r=await fetch('/api/auth/sign-in/email',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({email:'r53-lister2@staging.gezalink.et',password:${JSON.stringify(read('lister.pw'))}})});return r.status})()`);
const results = [];
for (const path of PAGES) {
  await send('Page.navigate', { url: PORTAL + path }); await sleep(7000);
  const finalPath = await ev('location.pathname');
  await ev(AXE);
  const r = JSON.parse(await ev(`axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}).then(r=>JSON.stringify({v:r.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length,help:v.help,target:v.nodes[0]&&v.nodes[0].target.join(' ')})),passes:r.passes.length,incomplete:r.incomplete.length}))`));
  results.push({ path, finalPath, redirected: finalPath !== path, violations: r.v, passes: r.passes, incomplete: r.incomplete });
}
console.log(JSON.stringify({ at: new Date().toISOString(), axe: '4.11.4', rules: 'wcag2a, wcag2aa, wcag21a, wcag21aa', viewport: '1366x900', signIn: si, results }, null, 1));
stop(); process.exit(0);
