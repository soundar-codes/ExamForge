import { NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { getRedis } from "@/lib/queue";
import { bounded, executionReadiness, redisEndpointId } from "@/lib/execution-readiness";

export const dynamic = "force-dynamic";
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  const db = await bounded(prisma.$queryRaw`SELECT 1`.then(() => true), false);
  const redis = await bounded(getRedis().ping(), null);
  const worker = redis === "PONG" ? await executionReadiness() : {
    online: false, count: 0, driver: "unknown", languages: {}, concurrency: null, heartbeatAgeMs: null,
  };
  return NextResponse.json({
    ok: db, service: "web", db: db ? "connected" : "disconnected",
    redis: redis === "PONG" ? "connected" : "degraded", redisEndpointId: redisEndpointId(), worker, ts: Date.now(),
  }, { status: db ? 200 : 503, headers });
}
