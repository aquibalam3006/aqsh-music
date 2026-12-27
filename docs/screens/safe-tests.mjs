// Site on :3123 behind a relay (:3130) that answers email-sending auth calls itself, so no email leaves.
import http from "node:http"; import { createWriteStream } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { spawn, execSync } from "node:child_process";
process.loadEnvFile(".env.local"); const E=process.env,U=E.SUPABASE_URL.replace(/\/$/,""); let blocked=[];
http.createServer(async(q,r)=>{const b=[];for await(const c of q)b.push(c);const p=q.url.split("?")[0];
 const J=(s,o)=>{blocked.push(p);r.writeHead(s,{"content-type":"application/json"});r.end(JSON.stringify(o))};
 if(["/auth/v1/recover","/auth/v1/otp","/auth/v1/resend"].includes(p))return J(200,{});
 if(p==="/auth/v1/signup")return J(400,{code:400,error_code:"email_address_invalid",msg:"Email address is invalid"});
 if(p==="/auth/v1/user"&&q.method==="PUT"&&/"email"/.test(Buffer.concat(b)+""))return J(400,{code:400,error_code:"email_address_invalid",msg:"Email address is invalid"});
 const h={...q.headers};for(const k of["host","connection","content-length","accept-encoding","transfer-encoding"])delete h[k];
 for(let i=0;;i++){try{const x=await fetch(U+q.url,{method:q.method,headers:h,body:b.length?Buffer.concat(b):undefined,redirect:"manual"});const o={};x.headers.forEach((v,k)=>{if(!["content-encoding","content-length","transfer-encoding","connection"].includes(k))o[k]=v});r.writeHead(x.status,o);return r.end(Buffer.from(await x.arrayBuffer()))}catch(e){if(i>=3){r.writeHead(503);return r.end("{}")}}}
}).listen(3130);
const n=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-p","3123"],{env:{...E,SUPABASE_URL:"http://127.0.0.1:3130"},stdio:"ignore"});
for(let i=0;i<60;i++){try{await fetch("http://localhost:3123/login");break}catch{await new Promise(s=>setTimeout(s,500))}}
const run=(f)=>new Promise(d=>{let o="";const c=spawn(process.execPath,[f],{env:{...E}});const log=createWriteStream(join(tmpdir(),"aqsh-"+f.split("/").pop()+".log"));for(const p of[c.stdout,c.stderr])p.on("data",x=>{o+=x;log.write(x)});const t=setTimeout(()=>c.kill(),400000);c.on("close",k=>{clearTimeout(t);console.log("==",f.split("/").pop(),"rc",k,"\n"+o.split("\n").filter(l=>/FAIL|passed|All checks|Error/.test(l)).map(l=>l.slice(0,400)).join("\n"));d()})});
const D="docs/screens/";
// All by default; or name some: node docs/screens/safe-tests.mjs auth motion. Live logs: <temp>/aqsh-<name>-test.mjs.log
const pick=process.argv.slice(2),on=(n,f)=>!pick.length||pick.includes(n)?run(D+f):undefined;
await Promise.all([on("auth","phase-4.1/auth-test.mjs"),on("security","phase-5.5/security-test.mjs"),on("motion","phase-5.5/motion-test.mjs"),(async()=>{await on("otp","phase-5.5/otp-test.mjs");await on("outage","phase-5.5/outage-test.mjs")})()]);
console.log("held back, not sent:",blocked.join(" "));
try{execSync(`taskkill /PID ${n.pid} /T /F`,{stdio:"ignore"})}catch{} process.exit(0);
