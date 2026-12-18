import { NextRequest, NextResponse } from "next/server";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { getExecutionQueue, getRedis } from "@/lib/queue";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const auth = await requireRole([Role.STUDENT, Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { jobId } = await params;
  const job = await getExecutionQueue().getJob(jobId);

  if (job && auth.user!.role === Role.STUDENT && job.data?.userId && job.data.userId !== auth.user!.sub) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const cached = await getRedis().get(`job:result:${jobId}`);
  if (cached) {
    const parsed = JSON.parse(cached) as { userId?: string };
    if (auth.user!.role === Role.STUDENT && parsed.userId && parsed.userId !== auth.user!.sub) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ status: "completed", result: parsed });
  }

  if (!job) {
    return NextResponse.json({ status: "unknown" }, { status: 404 });
  }

  const state = await job.getState();
  return NextResponse.json({
    status: state,
    result: job.returnvalue ?? null,
    failedReason: job.failedReason ?? null,
  });
}
