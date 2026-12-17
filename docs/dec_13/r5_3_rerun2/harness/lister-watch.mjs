// staging only: headless Chrome signed in as r53-lister2 on the R53 thread; logs the first time each C51-P2L-* marker is in the page text
import { spawn } from 'node:child_process'; import { mkdtempSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os';
import { join } from 'node:path';
const D='/tmp/claude-1000/s/858635593579/scratchpad/', PORTAL='https://staging.gezalink.et';
const CONV=JSON.parse(readFileSync(D+'f3/conv.json','utf8')).data.conversation_id, PW=readFileSync(D+'lister.pw','utf8').trim();
const SECS=Number(process.argv[2]||200), PREFIX=process.argv[3]||'C51-P2L-';
const PORT=9361, dir=mkdtempSync(join(tmpdir(),'lw-'));
const chrome=spawn('google-chrome',['--headless=new',`--remote-debugging-port=${PORT}`,`--user-data-dir=${dir}`,'--no-sandbox','about:blank'],{stdio:'ignore',detached:true});
const stop=()=>{try{process.kill(-chrome.pid)}catch{}}; process.on('exit',stop);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let t; for(let i=0;i<40;i++){try{t=await(await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if(t.length)break}catch{} await sleep(250)}
const ws=new WebSocket(t.find(x=>x.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend=new Map(); ws.onmessage=m=>{const d=JSON.parse(m.data); if(d.id&&pend.has(d.id)){pend.get(d.id)(d.result);pend.delete(d.id)}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend.set(i,r);ws.send(JSON.stringify({id:i,method,params}))});
const ev=async e=>(await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true})).result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate',{url:PORTAL+'/en'}); await sleep(5000);
console.log('signin',await ev(`(async()=>{const r=await fetch('/api/auth/sign-in/email',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({email:'r53-lister2@staging.gezalink.et',password:${JSON.stringify(PW)}})});return 'HTTP '+r.status})()`));
await send('Page.navigate',{url:`${PORTAL}/en/inbox/${CONV}`}); await sleep(9000);
console.log('READY',new Date().toISOString(), await ev('location.pathname'));
const seen=new Set(); const end=Date.now()+SECS*1000;
while(Date.now()<end){
  const txt=await ev('document.body.innerText')||'';
  for(const m of txt.matchAll(new RegExp(PREFIX+'[A-Za-z0-9-]+','g'))) if(!seen.has(m[0])){seen.add(m[0]); console.log('SEEN',m[0],new Date().toISOString());}
  await sleep(100);
}
console.log('END'); stop(); process.exit(0);
