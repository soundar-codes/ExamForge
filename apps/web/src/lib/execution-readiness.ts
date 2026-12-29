import { createHash } from "node:crypto";
import { getExecutionQueue, getRedis } from "./queue";

// Identify the endpoint and logical DB without revealing credentials or hostnames.
export function redisEndpointId(raw = process.env.REDIS_URL || "redis://localhost:6379") {
  try {
    const url = new URL(raw);
    const db = url.pathname.replace(/^\//, "") || "0";
    return createHash("sha256").update(JSON.stringify([url.hostname.toLowerCase(), url.port || "6379", db])).digest("hex").slice(0, 16);
  } catch { return null; }
}

export async function bounded<T>(operation: Promise<T>, fallback: T, ms = 3000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation.catch(() => fallback), new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), ms); })]);
  } finally { clearTimeout(timer); }
}

export async function executionReadiness() {
  const [workers, raw] = await Promise.all([
    bounded(getExecutionQueue().getWorkers(), []),
    bounded(getRedis().get("worker:driver:status"), null),
  ]);
  let status: { driver?: string; status?: Record<string, boolean>; updatedAt?: number; concurrency?: number } | null = null;
  try { if (raw) status = JSON.parse(raw); } catch { /* invalid heartbeat */ }
  const age = typeof status?.updatedAt === "number" ? Date.now() - status.updatedAt : Infinity;
  const fresh = age >= -30_000 && age < 180_000;
  return {
    online: fresh && (workers.length > 0 || Boolean(status?.driver)),
    count: workers.length,
    driver: fresh ? status?.driver || "unknown" : "unknown",
    languages: fresh ? status?.status ?? {} : {},
    concurrency: fresh ? status?.concurrency ?? null : null,
    heartbeatAgeMs: fresh ? Math.max(0, age) : null,
  };
}
