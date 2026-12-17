// staging only: sign in as r53-lister2 (password from file), send one text to the R53 conversation, print timing + status only
import { readFileSync } from 'node:fs';
const D='/tmp/claude-1000/s/858635593579/scratchpad/';
const API='https://api.staging.gezalink.et', PORTAL='https://staging.gezalink.et';
const CONV=JSON.parse(readFileSync(D+'f3/conv.json','utf8')).data.conversation_id;
const pw=readFileSync(D+'lister.pw','utf8').trim();
const text=process.argv[2];
const si=await fetch(API+'/v1/auth/sign-in/email',{method:'POST',headers:{'content-type':'application/json',origin:PORTAL},body:JSON.stringify({email:'r53-lister2@staging.gezalink.et',password:pw})});
const tok=si.headers.get('set-auth-token'); console.log('sign-in',si.status,'token',tok?'yes':'no');
const t0=Date.now();
const r=await fetch(`${API}/v1/conversations/${CONV}/messages`,{method:'POST',headers:{authorization:`Bearer ${tok}`,origin:PORTAL,'content-type':'application/json'},body:JSON.stringify({body:text,client_id:crypto.randomUUID()})});
console.log('send',r.status,Date.now()-t0,'ms', new Date().toISOString());
