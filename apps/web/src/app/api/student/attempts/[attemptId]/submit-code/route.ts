import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { LANGUAGES, isSuspendedSecurityState } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { z } from "zod";

const submitCodeSchema = z.object({
  questionId: z.string().min(1),
  language: z.enum(LANGUAGES),
  code: z.string().max(100_000),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const rl = checkRateLimit(`submit:${auth.user!.sub}:${attemptId}`, 4, 5000);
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
    await finalizeAttemptById(attemptId, "TIMEOUT").catch(() => {});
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
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  if (d.code.trim().length === 0) {
    return NextResponse.json({ error: "Cannot submit empty source code." }, { status: 400 });
  }

  const examQuestion = await prisma.examQuestion.findFirst({
    where: { examId: attempt.examId, questionId: d.questionId },
    include: { question: { select: { schemaVersion: true, harnessVersion: true } } },
  });
  if (!examQuestion) {
    return NextResponse.json({ error: "Question is not part of this examination." }, { status: 404 });
  }

  if (d.idempotencyKey) {
    const existing = await prisma.codeSubmission.findUnique({
      where: { idempotencyKey: d.idempotencyKey },
    });
    if (existing && existing.attemptId === attemptId) {
      return NextResponse.json({
        ok: true,
        duplicate: true,
        status: existing.verdict,
        submissionId: existing.id,
        submissionSeq: existing.submissionSeq,
        submittedAt: existing.submittedAt.toISOString(),
        message: "Code submitted successfully — evaluation pending.",
      });
    }
  }

  try {
    const submission = await prisma.$transaction(async (tx) => {
      const latest = await tx.codeSubmission.findFirst({
        where: { attemptId, questionId: d.questionId },
        orderBy: { submissionSeq: "desc" },
        select: { submissionSeq: true },
      });
      const nextSeq = (latest?.submissionSeq ?? 0) + 1;

      await tx.codeSubmission.updateMany({
        where: { attemptId, questionId: d.questionId, isFinal: true },
        data: { isFinal: false },
      });

      const created = await tx.codeSubmission.create({
        data: {
          attemptId,
          questionId: d.questionId,
          language: d.language,
          code: d.code,
          verdict: "PENDING_EVALUATION",
          passedTests: 0,
          totalTests: 0,
          score: 0,
          runtimeMs: 0,
          memoryMb: 0,
          submissionSeq: nextSeq,
          isFinal: true,
          questionSchemaVersion: examQuestion.question.schemaVersion,
          harnessVersion: examQuestion.question.harnessVersion,
          ...(d.idempotencyKey ? { idempotencyKey: d.idempotencyKey } : {}),
        },
      });

      await tx.answer.upsert({
        where: { attemptId_questionId: { attemptId, questionId: d.questionId } },
        update: {
          code: d.code,
          language: d.language,
          answered: true,
          runCount: { increment: 1 },
        },
        create: {
          attemptId,
          questionId: d.questionId,
          code: d.code,
          language: d.language,
          answered: true,
          runCount: 1,
        },
      });

      return created;
    }, { maxWait: 10000, timeout: 15000 });

    return NextResponse.json({
      ok: true,
      duplicate: false,
      status: "PENDING_EVALUATION",
      submissionId: submission.id,
      submissionSeq: submission.submissionSeq,
      submittedAt: submission.submittedAt.toISOString(),
      message: "Code submitted successfully — evaluation pending.",
    });
  } catch (err) {
    if (d.idempotencyKey) {
      const existing = await prisma.codeSubmission.findUnique({
        where: { idempotencyKey: d.idempotencyKey },
      }).catch(() => null);
      if (existing && existing.attemptId === attemptId) {
        return NextResponse.json({
          ok: true,
          duplicate: true,
          status: existing.verdict,
          submissionId: existing.id,
          submissionSeq: existing.submissionSeq,
          submittedAt: existing.submittedAt.toISOString(),
          message: "Code submitted successfully — evaluation pending.",
        });
      }
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to persist submission. Please retry." },
      { status: 500 }
    );
  }
}
