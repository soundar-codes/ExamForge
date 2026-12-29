import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { LANGUAGES, isSuspendedSecurityState } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { getExecutionQueue, publishRealtimeEvent } from "@/lib/queue";
import { executionReadiness } from "@/lib/execution-readiness";
import { z } from "zod";

const submitCodeSchema = z.object({
  questionId: z.string(),
  language: z.enum(LANGUAGES),
  code: z.string().max(100_000),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const rl = checkRateLimit(`submit:${auth.user!.sub}:${attemptId}`, 2, 5000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Please wait ${rl.retryAfterSec}s before submitting again.` },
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
    return NextResponse.json({ error: "Code submission is disabled for MCQ-only examinations." }, { status: 403 });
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
    return NextResponse.json({ error: "Camera validation required before submitting code" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = submitCodeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map(issue => issue.message).join("; ") }, { status: 400 });
  }

  const d = parsed.data;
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

  // Preserve the student's source even when official grading is offline.
  // This is a draft save, not a graded submission.
  await prisma.answer.update({
    where: { attemptId_questionId: { attemptId, questionId: d.questionId } },
    data: { code: d.code, language: d.language },
  });

  try {
    const queue = getExecutionQueue();
    const ready = await executionReadiness();
    if (!ready.online) {
      return NextResponse.json(
        { error: "Code saved as a draft. The official grading worker is offline; contact your administrator before final submission. No marks have been assigned for this run.", saved: true },
        { status: 503 }
      );
    }
    if (ready.languages[d.language] !== true) {
      return NextResponse.json({ error: "The worker has not verified this language." }, { status: 503 });
    }
    const waitingCount = await queue.getWaitingCount();
    const job = await queue.add("submit", {
      type: "SUBMIT",
      userId: auth.user!.sub,
      attemptId,
      examId: attempt.examId,
      questionId: d.questionId,
      language: d.language,
      code: d.code,
    });

    return NextResponse.json({ jobId: job.id, queuePosition: waitingCount + 1 });
  } catch {
    return NextResponse.json(
      { error: "Code execution queue is unavailable. Please try again in a moment." },
      { status: 503 }
    );
  }
}
