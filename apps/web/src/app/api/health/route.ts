import { NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { getExecutionQueue, getRedis } from "@/lib/queue";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    let redisOk = false;
    let workerOnline = false;
    let workerCount = 0;
    let driver = "unknown";
    try {
      redisOk = (await getRedis().ping()) === "PONG";
      if (redisOk) {
        const [workers, driverRaw] = await Promise.all([
          getExecutionQueue().getWorkers().catch(() => []),
          getRedis().get("worker:driver:status").catch(() => null),
        ]);
        workerCount = Array.isArray(workers) ? workers.length : 0;
        if (driverRaw) {
          const parsed = JSON.parse(driverRaw) as { driver?: string; updatedAt?: number };
          driver = parsed.driver ?? "unknown";
          const fresh = typeof parsed.updatedAt === "number" && Date.now() - parsed.updatedAt < 180_000;
          workerOnline = workerCount > 0 || fresh;
        } else {
          workerOnline = workerCount > 0;
        }
      }
    } catch {
      redisOk = false;
    }
    return NextResponse.json({
      ok: true,
      service: "web",
      db: "connected",
      redis: redisOk ? "connected" : "degraded",
      worker: {
        online: workerOnline,
        count: workerCount,
        driver,
      },
      ts: Date.now(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, service: "web", db: "disconnected", error: err instanceof Error ? err.message : "DB error" },
      { status: 503 }
    );
  }
}
