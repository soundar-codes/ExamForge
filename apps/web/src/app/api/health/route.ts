import { NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { getRedis } from "@/lib/queue";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    let redisOk = false;
    try {
      redisOk = (await getRedis().ping()) === "PONG";
    } catch {
      redisOk = false;
    }
    return NextResponse.json({
      ok: true,
      service: "web",
      db: "connected",
      redis: redisOk ? "connected" : "degraded",
      ts: Date.now(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, service: "web", db: "disconnected", error: err instanceof Error ? err.message : "DB error" },
      { status: 503 }
    );
  }
}
