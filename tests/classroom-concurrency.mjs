// Node 24. Exercise production functions with deterministic, in-memory dependencies.
// Run from repo root with node tests/classroom-concurrency.mjs
import { stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import crypto from "node:crypto";

function load(file, deps, names) {
  const src = readFileSync("apps/web/src/" + file + ".ts", "utf8");
  const js = stripTypeScriptTypes(src)
    .replace(/^import [^;]+;/gm, "")
    .replace(/^export \{[^}]+\};/gm, "")
    .replace(/^export /gm, "");
  return Function(...Object.keys(deps), js + "\nreturn {" + names + "};")(...Object.values(deps));
}
const classroom = fn => Promise.all(Array.from({length:60}, (_, i) => fn(i)));
const NextResponse = Response;
let reads = 0, imports = 0, writes = 0, seeds = 0;
const lessons = [];
const prisma = {
  codeTemplate: { async findMany({where}) {
    reads++;
    assert.equal(where.OR[0].questionId.in.length, 10);
    return [
      {scope:"GLOBAL",language:"cpp",bodyCode:"g"},
      {scope:"EXAM",language:"cpp",bodyCode:"e"},
      {scope:"QUESTION",questionId:"q0",language:"cpp",bodyCode:"q"},
      {scope:"GLOBAL",language:"java",bodyCode:"j"},
    ];
  }},
  techNews: { async createMany({data,skipDuplicates}) {
    writes++;
    assert.ok(skipDuplicates);
    return {count:data.length};
  }},
  $transaction: fn => fn(prisma),
  $queryRaw: async () => [],
  dailyLearningContent: {
    findMany: async () => lessons,
    createMany: async ({data}) => { seeds++; lessons.push(...data); },
  },
};
const {loadExamTemplates} = load("lib/templates", {prisma,renderTemplate:t=>t,DEFAULT_STARTER_TEMPLATES:{}}, "loadExamTemplates");
const ids = Array.from({length:10}, (_,i) => "q"+i);
await classroom(async () => {
  const resolve = await loadExamTemplates("exam",ids);
  for (const id of ids) {
    assert.equal(resolve(id,"cpp").bodyCode,id==="q0"?"q":"e");
    assert.equal(resolve(id,"java").bodyCode,"j");
    for(const lang of ["c","js","python"]) assert.equal(resolve(id,lang).bodyCode,"");
  }
});
await loadExamTemplates("mcq",[]);
assert.equal(reads,60);
console.log("60 starts, 3000 template resolutions,",reads,"mock template reads");
const store = new Map();
const redis = {
  async get(k) { return store.get(k); },
  async set(k,v) { store.set(k,v); return "OK"; },
  async incr(k) { const n=(store.get(k)??0)+1; store.set(k,n); return n; },
  async pexpire() {}, async pttl() {return 1000;},
};
const getRedis = () => redis;
const news = load("lib/tech-intelligence", {
  prisma,getRedis,fetchParsedTechNewsItems:async () => {
    imports++;
    return {items:[{url:"https://example.org"}],sourcesSucceeded:1,sourcesFailed:0,errors:[]};
  },
}, "refreshTechNewsFromFeeds,ensureCuratedDailyLearningSeeded");
await classroom(news.refreshTechNewsFromFeeds);
assert.equal(imports,1);
assert.equal(writes,1);
const daily = load("app/api/daily-learning/route", {NextResponse,prisma,...news}, "GET");
const original = Date.now;
try {
  Date.now = () => Date.parse("2026-12-28T18:29:59Z");
  const before = await classroom(async () => (await daily.GET()).json());
  assert.equal(seeds,1);
  assert.equal(before[0].items.length,7);
  Date.now = () => Date.parse("2026-12-28T18:30:00Z");
  const after = await (await daily.GET()).json();
  after.items.forEach((item,i) => assert.notEqual(item.topic,before[0].items[i].topic));
} finally { Date.now=original; }
console.log("60 refresh calls, one mock feed import, all 7 categories rotated at IST midnight");
const {checkDistributedRateLimit} = load("lib/rate-limit",{getRedis},"checkDistributedRateLimit");
const login = load("app/api/auth/login/route", {
  NextResponse, crypto, checkDistributedRateLimit, loginSchema:{safeParse:data=>({success:true,data})},
  prisma:{user:{findUnique:async()=>null}},
},"POST");
const attempt = i => login.POST(new Request("http://localhost/", {
  method:"POST",body:JSON.stringify({email:i+"@example.org",password:"fixture"}),
}));
const results = await classroom(attempt);
assert.ok(results.every(r=>r.status===401));
for(let i=0;i<5;i++) assert.equal((await attempt(0)).status,401);
assert.equal((await attempt(0)).status,429);
console.log("60 distinct identities reached mock credential check, repeated attempts throttled");
const time = load("app/api/time/route",{},"GET");
const server = createServer(async (_,res)=>{
  const response=time.GET();
  res.writeHead(response.status,Object.fromEntries(response.headers));
  res.end(await response.text());
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
try {
  const samples=[];
  for(let round=0;round<10;round++) await classroom(async()=>{
    const start=performance.now();
    const res=await fetch("http://127.0.0.1:"+server.address().port+"/api/time");
    assert.equal(res.headers.get("cache-control"),"no-store");
    assert.ok(Number.isFinite((await res.json()).ts));
    samples.push(performance.now()-start);
  });
  samples.sort((a,b)=>a-b);
  console.log("Clock only, loopback HTTP, 10 bursts x 60 requests, p95 ms",samples[569].toFixed(1));
} finally {server.close();}
