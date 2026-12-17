// staging only: signed-in lister browser attaches the test PNG in the thread composer and sends it; also reports whether it can SEE the phone's image
import { spawn } from 'node:child_process'; import { mkdtempSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const D='/tmp/claude-1000/s/858635593579/scratchpad/', PORTAL='https://staging.gezalink.et';
const CONV=JSON.parse(readFileSync(D+'f3/conv.json','utf8')).data.conversation_id, PW=readFileSync(D+'lister.pw','utf8').trim();
const DO_SEND=process.argv[2]==='send';
const PORT=9381, dir=mkdtempSync(join(tmpdir(),'lp-'));
const chrome=spawn('google-chrome',['--headless=new',`--remote-debugging-port=${PORT}`,`--user-data-dir=${dir}`,'--no-sandbox','--window-size=1280,900','about:blank'],{stdio:'ignore',detached:true});
const stop=()=>{try{process.kill(-chrome.pid)}catch{}}; process.on('exit',stop); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let t; for(let i=0;i<40;i++){try{t=await(await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if(t.length)break}catch{} await sleep(250)}
const ws=new WebSocket(t.find(x=>x.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend=new Map(); ws.onmessage=m=>{const d=JSON.parse(m.data); if(d.id&&pend.has(d.id)){pend.get(d.id)(d.result??d.error);pend.delete(d.id)}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend.set(i,r);ws.send(JSON.stringify({id:i,method,params}))});
const ev=async e=>(await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true})).result?.value;
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
await send('Page.navigate',{url:PORTAL+'/en'}); await sleep(5000);
console.log('signin',await ev(`(async()=>{const r=await fetch('/api/auth/sign-in/email',{method:'POST',headers:{'content-type':'application/json'},credentials:'include',body:JSON.stringify({email:'r53-lister2@staging.gezalink.et',password:${JSON.stringify(PW)}})});return 'HTTP '+r.status})()`));
await send('Page.navigate',{url:`${PORTAL}/en/inbox/${CONV}`}); await sleep(12000);
console.log('imgs in thread:', await ev(`[...document.querySelectorAll('img')].filter(i=>/messages|X-Amz|r2|cloudflarestorage/i.test(i.src)).length`));
console.log('file inputs:', await ev(`document.querySelectorAll('input[type=file]').length`));
console.log('buttons:', await ev(`[...document.querySelectorAll('button')].map(b=>(b.getAttribute('aria-label')||b.textContent||'').trim()).filter(Boolean).slice(-8).join(' | ')`));
if(DO_SEND){
  const doc=await send('DOM.getDocument',{depth:-1}); const q=await send('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'input[type=file]'});
  await send('DOM.setFileInputFiles',{nodeId:q.nodeId,files:[D+'r53-test-photo.png']}); await sleep(4000);
  console.log('after attach, preview imgs:', await ev(`document.querySelectorAll('img[src^=blob]').length`));
  const T=Date.now(); console.log('click send:', await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>/^send/i.test((b.getAttribute('aria-label')||b.textContent||'').trim()));if(!b)return 'no send button';b.click();return 'clicked '+(b.getAttribute('aria-label')||b.textContent)})()`), new Date().toISOString());
  await sleep(8000);
  console.log('imgs after send:', await ev(`[...document.querySelectorAll('img')].filter(i=>/messages|X-Amz|r2|cloudflarestorage/i.test(i.src)).length`));
}
stop(); process.exit(0);
