import { NextResponse } from "next/server";
import { getExecutionQueue, getRedis } from "@/lib/queue";

export async function GET() {
  try {
    const queue = getExecutionQueue();
    const [workers, driverRaw] = await Promise.all([
      Promise.race([
        queue.getWorkers(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Queue timeout")), 2500)),
      ]).catch(() => []),
      getRedis().get("worker:driver:status").catch(() => null),
    ]);

    let driverInfo: {
      driver?: string;
      status?: Record<string, boolean>;
      updatedAt?: number;
    } | null = null;
    if (driverRaw) {
      try {
        driverInfo = JSON.parse(driverRaw);
      } catch {
        driverInfo = null;
      }
    }

    const heartbeatFresh =
      typeof driverInfo?.updatedAt === "number" &&
      Date.now() - driverInfo.updatedAt < 180_000;
    const workerCount = Array.isArray(workers) ? workers.length : 0;
    const workerOnline = workerCount > 0 || heartbeatFresh;

    return NextResponse.json(
      {
        ok: workerOnline,
        workerOnline,
        workerCount,
        heartbeatFresh,
        driver: driverInfo?.driver ?? "unknown",
        languages: driverInfo?.status ?? {},
        updatedAt: driverInfo?.updatedAt ?? null,
      },
      { status: workerOnline ? 200 : 503 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        workerOnline: false,
        workerCount: 0,
        error: err instanceof Error ? err.message : "Execution health check failed",
      },
      { status: 503 }
    );
  }
}
