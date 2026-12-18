import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const studentId = auth.user!.studentId!;

  const attempt = await prisma.attempt.findFirst({
    where: { examId, studentId },
    orderBy: { attemptNumber: "desc" },
    include: {
      exam: { select: { id: true, title: true, totalMarks: true, passPercentage: true, resultsPublished: true } },
      answers: {
        orderBy: { position: "asc" },
        select: {
          questionId: true,
          score: true,
          maxScore: true,
          overrideScore: true,
          isCorrect: true,
          question: { select: { title: true, type: true } },
        },
      },
    },
  });

  if (!attempt || !attempt.isLocked) {
    return NextResponse.json({ error: "Submitted attempt not found" }, { status: 404 });
  }

  if (!attempt.exam.resultsPublished) {
    return NextResponse.json({ error: "Results have not been published yet" }, { status: 403 });
  }

  const pct = attempt.exam.totalMarks > 0 ? Math.round((attempt.totalScore / attempt.exam.totalMarks) * 1000) / 10 : 0;
  return NextResponse.json({
    exam: attempt.exam,
    attempt: {
      id: attempt.id,
      status: attempt.status,
      submittedAt: attempt.submittedAt,
      totalScore: attempt.totalScore,
      percentage: pct,
      passed: pct >= attempt.exam.passPercentage,
    },
    answers: attempt.answers.map((a) => ({
      questionId: a.questionId,
      title: a.question.title,
      type: a.question.type,
      score: a.overrideScore ?? a.score,
      maxScore: a.maxScore,
      isCorrect: a.isCorrect,
    })),
  });
}
