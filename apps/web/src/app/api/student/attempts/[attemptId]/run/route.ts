import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { LANGUAGES, isSuspendedSecurityState } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { getExecutionQueue, getRedis, publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const runSchema = z.object({
  questionId: z.string(),
  language: z.enum(LANGUAGES),
  code: z.string().max(100_000),
  customInput: z.string().max(50_000).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const rl = checkRateLimit(`run:${auth.user!.sub}:${attemptId}`, 1, 3000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Please wait ${rl.retryAfterSec}s before running again.` },
      { status: 429 }
    );
  }

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: { exam: { select: { isPractice: true, examMode: true } } },
  });
  if (!attempt || attempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }
  if (attempt.exam.examMode === "MCQ_ONLY") {
    return NextResponse.json({ error: "Code execution is disabled for MCQ-only examinations." }, { status: 403 });
  }
  if (attempt.isLocked) {
    return NextResponse.json({ error: "Attempt is locked" }, { status: 409 });
  }
  if (Date.now() > attempt.expiresAt.getTime()) {
    const fin = await finalizeAttemptById(attemptId, "TIMEOUT");
    if (fin?.attempt && !fin.alreadySubmitted) {
      await publishRealtimeEvent(`attempt:${attemptId}`, "attempt:finalized", {
        attemptId,
        examId: attempt.examId,
        status: fin.attempt.status,
        reason: "TIMEOUT",
      }).catch(() => {});
    }
    return NextResponse.json(
      { error: "Exam time expired; attempt has been automatically submitted.", expired: true },
      { status: 409 }
    );
  }
  if (!attempt.exam.isPractice && isSuspendedSecurityState(attempt.securityState)) {
    return NextResponse.json(
      { error: attempt.securityReason || "Examination is suspended. Complete security verification to continue." },
      { status: 403 }
    );
  }
  if (!attempt.exam.isPractice && (attempt.cameraState === "CAMERA_INVALID" || attempt.cameraState === "CAMERA_RECOVERING")) {
    return NextResponse.json({ error: "Camera validation required before running code" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = runSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  await prisma.answer.upsert({
    where: { attemptId_questionId: { attemptId, questionId: d.questionId } },
    update: { runCount: { increment: 1 }, code: d.code, language: d.language },
    create: {
      attemptId,
      questionId: d.questionId,
      code: d.code,
      language: d.language,
      runCount: 1,
    },
  });

  try {
    const queue = getExecutionQueue();
    const [workers, driverRaw] = await Promise.all([
      Promise.race([
        queue.getWorkers(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Queue timeout")), 3000)),
      ]).catch(() => []),
      getRedis().get("worker:driver:status").catch(() => null),
    ]);
    const parsedDrv = driverRaw
      ? (JSON.parse(driverRaw) as { driver?: string; status?: Record<string, boolean>; updatedAt?: number })
      : null;
    const heartbeatFresh =
      typeof parsedDrv?.updatedAt === "number" && Date.now() - parsedDrv.updatedAt < 180_000;
    if ((!workers || workers.length === 0) && !heartbeatFresh) {
      return NextResponse.json(
        { error: "Code execution service is currently unavailable (no active worker). Please try again shortly." },
        { status: 503 }
      );
    }
    if (parsedDrv?.status && parsedDrv.status[d.language] === false) {
      return NextResponse.json(
        { error: `Execution driver (${parsedDrv.driver || "local"}) is not ready for ${d.language}. Check worker sandbox/compiler setup.` },
        { status: 503 }
      );
    }
    const waitingCount = await queue.getWaitingCount();
    const job = await queue.add("run", {
      type: "RUN",
      userId: auth.user!.sub,
      attemptId,
      examId: attempt.examId,
      questionId: d.questionId,
      language: d.language,
      code: d.code,
      customInput: d.customInput,
    });

    return NextResponse.json({ jobId: job.id, queuePosition: waitingCount + 1 });
  } catch {
    return NextResponse.json(
      { error: "Code execution queue is unavailable. Please try again in a moment." },
      { status: 503 }
    );
  }
}
