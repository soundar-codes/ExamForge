// Node 24. Use an isolated staging DB and 60 disposable students who accepted
// the rules. This creates attempts and records time in a dedicated practice exam.
// STAGING_ORIGIN=https://... PRACTICE_ID=... node tests/classroom-staging.mjs < accounts.json
// Supply a JSON array of 60 distinct {email,password} records via stdin only.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const origin = new URL(process.env.STAGING_ORIGIN);
assert.ok(origin.protocol==="https:" || ["localhost","127.0.0.1"].includes(origin.hostname));
const exam = process.env.PRACTICE_ID;
assert.ok(exam && /^[\w-]+$/.test(exam));
const users=JSON.parse(readFileSync(0,"utf8"));
assert.equal(users.length,60);
assert.equal(new Set(users.map(u=>u.email.trim().toLowerCase())).size,60);
const metrics=new Map();
async function request(name,path,cookie="",data) {
  const start=performance.now();
  const row={ok:false};
  if (!metrics.has(name)) metrics.set(name,[]);
  metrics.get(name).push(row);
  try {
    const response=await fetch(new URL(path,origin),{
      method:data?"POST":"GET", redirect:"error", signal:AbortSignal.timeout(20000),
      headers:{"Content-Type":"application/json",Cookie:cookie},
      body:data?JSON.stringify(data):undefined,
    });
    row.status=response.status;
    if(!response.ok) throw Error(name);
    const body=await response.json();
    const cookies=response.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
    if(name==="login" && !cookies.includes("exam_access_token=")) throw Error("missing session");
    row.ok=true;
    return {body,cookies};
  } finally { row.ms=performance.now()-start; }
}
const sessions=await Promise.allSettled(users.map(async ({email,password})=>{
  const {cookies}=await request("login","/api/auth/login","",{email,password});
  await request("dashboard","/api/student/exams",cookies);
  const {body}=await request("start","/api/student/exams/"+exam+"/start",cookies,{deviceFingerprint:"staging-test"});
  if(!body.exam.isPractice || !body.questions.length) throw Error("practice fixture required");
  for(let i=0;i<6;i++){
    await new Promise(resolve=>setTimeout(resolve,5000));
    await request("autosave","/api/student/attempts/"+body.attempt.id+"/autosave",cookies,{
      questionId:body.questions[0].id,visited:true,timeSpentDeltaSec:5,
    });
  }
}));
for(const [name,rows] of metrics) {
  const sorted=rows.map(r=>r.ms).sort((a,b)=>a-b);
  const percentile=p=>Math.round(sorted[Math.ceil(p*sorted.length)-1]);
  console.log(name,{requests:rows.length,errors:rows.filter(r=>!r.ok).length,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99)});
}
const completed=sessions.filter(s=>s.status==="fulfilled").length;
console.log({completed});
if(completed!==60) process.exitCode=1;
