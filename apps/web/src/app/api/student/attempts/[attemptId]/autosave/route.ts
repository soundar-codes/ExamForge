import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { isSuspendedSecurityState } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const autosaveSchema = z.object({
  questionId: z.string(),
  code: z.string().optional().nullable(),
  language: z.string().optional().nullable(),
  selectedOptionIds: z.array(z.string()).optional(),
  textAnswer: z.string().optional().nullable(),
  selectedLanguage: z.string().optional().nullable(),
  visited: z.boolean().optional(),
  answered: z.boolean().optional(),
  flaggedForReview: z.boolean().optional(),
  timeSpentDeltaSec: z.number().int().min(0).max(300).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    select: { studentId: true, isLocked: true, securityState: true, expiresAt: true, examId: true, exam: { select: { isPractice: true, endTime: true } } },
  });
  if (!attempt || attempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }
  if (attempt.isLocked) {
    return NextResponse.json({ error: "Attempt is locked" }, { status: 409 });
  }
  if (!attempt.exam.isPractice && isSuspendedSecurityState(attempt.securityState)) {
    return NextResponse.json({ error: "Examination is suspended; autosave paused until verified." }, { status: 403 });
  }
  const effectiveExpiresMs = attempt.exam.isPractice
    ? attempt.expiresAt.getTime()
    : attempt.exam.endTime.getTime();
  if (Date.now() > effectiveExpiresMs) {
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

  const body = await req.json().catch(() => null);
  const parsed = autosaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  // Server-side section navigation rule enforcement (allowRevisit=false locks answered questions)
  const existingAns = await prisma.answer.findUnique({
    select: { answered: true },
    where: { attemptId_questionId: { attemptId, questionId: d.questionId } },
  });
  if (existingAns?.answered) {
    const eq = await prisma.examQuestion.findUnique({
      where: { examId_questionId: { examId: attempt.examId, questionId: d.questionId } },
      select: { section: { select: { allowRevisit: true } } },
    });
    if (eq?.section && eq.section.allowRevisit === false) {
      return NextResponse.json({ error: "Section does not allow revisiting answered questions" }, { status: 403 });
    }
  }

  const updated = await prisma.answer.update({
    select: { updatedAt: true },
    where: { attemptId_questionId: { attemptId, questionId: d.questionId } },
    data: {
      ...(d.code !== undefined ? { code: d.code } : {}),
      ...(d.language !== undefined ? { language: d.language } : {}),
      ...(d.selectedOptionIds !== undefined ? { selectedOptionIds: d.selectedOptionIds } : {}),
      ...(d.textAnswer !== undefined ? { textAnswer: d.textAnswer } : {}),
      ...(d.visited !== undefined ? { visited: d.visited } : {}),
      ...(d.answered !== undefined ? { answered: d.answered } : {}),
      ...(d.flaggedForReview !== undefined ? { flaggedForReview: d.flaggedForReview } : {}),
      ...(d.timeSpentDeltaSec ? { timeSpentSec: { increment: d.timeSpentDeltaSec } } : {}),
    },
  });

  if (d.selectedLanguage) {
    await prisma.attempt.update({
      where: { id: attemptId },
      data: { selectedLanguage: d.selectedLanguage },
    });
  }

  return NextResponse.json({ ok: true, updatedAt: updated.updatedAt, serverTime: Date.now() });
}
