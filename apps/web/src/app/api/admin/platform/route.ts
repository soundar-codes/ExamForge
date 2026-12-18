import { NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { getExecutionQueue, getRedis } from "@/lib/queue";

export async function GET() {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let dbOk = false;
  let redisOk = false;
  let queueCounts = { waiting: 0, active: 0, completed: 0, failed: 0 };
  let failedJobs: { id?: string; name: string; failedReason: string }[] = [];

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    dbOk = false;
  }

  try {
    const pong = await getRedis().ping();
    redisOk = pong === "PONG";
    const q = getExecutionQueue();
    queueCounts = (await q.getJobCounts("waiting", "active", "completed", "failed")) as typeof queueCounts;
    const f = await q.getFailed(0, 10);
    failedJobs = f.map((j) => ({ id: j.id, name: j.name, failedReason: j.failedReason || "Unknown" }));
  } catch {
    redisOk = false;
  }

  const auditLogs = await prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { actor: { select: { email: true, fullName: true, role: true } } },
  });

  return NextResponse.json({
    health: { dbOk, redisOk },
    queueCounts,
    failedJobs,
    auditLogs,
  });
}
