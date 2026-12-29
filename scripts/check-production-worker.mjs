// From the repo root: node --env-file=.env scripts/check-production-worker.mjs
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(resolve("apps/worker/package.json"));
const Redis = require("ioredis");
const raw = process.env.REDIS_URL;
if (!raw || !process.env.DATABASE_URL) {
  console.error("Missing REDIS_URL or DATABASE_URL. Use the existing production configuration.");
  process.exit(1);
}
let url;
try { url = new URL(raw); } catch { console.error("Invalid REDIS_URL."); process.exit(1); }
const id = createHash("sha256").update(JSON.stringify([url.hostname.toLowerCase(), url.port || "6379", url.pathname.replace(/^\//, "") || "0"])).digest("hex").slice(0, 16);
const health = await fetch("https://exam-forge-alpha.vercel.app/api/health", {signal: AbortSignal.timeout(10000)}).then(r=>r.json());
console.log("Endpoint matches hosted web:", health.redisEndpointId === id);
if (health.redisEndpointId !== id) { console.error("Different Redis endpoint or logical DB. Use the production REDIS_URL from Vercel."); process.exit(1); }
const redis = new Redis(raw, {lazyConnect:true,connectTimeout:5000,maxRetriesPerRequest:1,retryStrategy:()=>null});
redis.on("error",()=>{});
try {
  await redis.connect();
  console.log("Redis authenticated:", await redis.ping() === "PONG");
  const heartbeat = await redis.get("worker:driver:status");
  console.log("Worker status:", heartbeat ? "present" : "missing");
  console.log("Hosted worker:", health.worker);
} catch { console.error("Redis connection failed. Check production credentials and TLS."); process.exitCode=1; }
finally { redis.disconnect(); }
