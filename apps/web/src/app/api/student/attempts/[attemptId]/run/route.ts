import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { LANGUAGES, isSuspendedSecurityState } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { getExecutionQueue, publishRealtimeEvent } from "@/lib/queue";
import { executionReadiness } from "@/lib/execution-readiness";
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
    return NextResponse.json({ error: parsed.error.issues.map(issue => issue.message).join("; ") }, { status: 400 });
  }

  const d = parsed.data;
  if (d.language === "sql" && d.customInput !== undefined) {
    return NextResponse.json({ error: "SQL runs against the supplied schema and sample data. Edit the SQL query instead of custom stdin." }, { status: 400 });
  }
  const examQuestion = await prisma.examQuestion.findUnique({
    where: { examId_questionId: { examId: attempt.examId, questionId: d.questionId } },
    select: { question: { select: { type: true, allowedLanguages: true } }, exam: { select: { allowedLanguages: true } } },
  });
  if (!examQuestion || !["CODING", "SQL"].includes(examQuestion.question.type)) {
    return NextResponse.json({ error: "Coding question not found in this exam." }, { status: 404 });
  }
  const allowed = examQuestion.question.type === "SQL" ? ["sql"] :
    (examQuestion.question.allowedLanguages.length ? examQuestion.question.allowedLanguages : examQuestion.exam.allowedLanguages);
  if (!allowed.includes(d.language)) {
    return NextResponse.json({ error: "This language is not allowed for this question." }, { status: 400 });
  }


  try {
    const queue = getExecutionQueue();
    const ready = await executionReadiness();
    if (!ready.online) {
      return NextResponse.json(
        { error: "Coding worker is offline. Contact your exam administrator. Your code remains in the editor." },
        { status: 503 }
      );
    }
    if (ready.languages[d.language] !== true) {
      return NextResponse.json({ error: "The worker has not verified this language." }, { status: 503 });
    }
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
    const waitingCount = await queue.getWaitingCount();
    const job = await queue.add("run", {
      type: "RUN",
      userId: auth.user!.sub,
      attemptId,
      examId: attempt.examId,
      questionId: d.questionId,
      language: d.language,
      code: d.code,
      customInput: d.customInput?.replace(/\r\n?/g, "\n"),
    });

    return NextResponse.json({ jobId: job.id, queuePosition: waitingCount + 1 });
  } catch {
    return NextResponse.json(
      { error: "Code execution queue is unavailable. Please try again in a moment." },
      { status: 503 }
    );
  }
}
