import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const confirmActive = Boolean(body?.confirmActive) || req.nextUrl.searchParams.get("confirmActive") === "true";

  const exam = await prisma.exam.findUnique({
    where: { id },
    include: {
      _count: { select: { examQuestions: true, examStudents: true, attempts: true } },
    },
  });
  if (!exam) {
    return NextResponse.json({ error: "Test not found or already deleted" }, { status: 404 });
  }
  if (auth.user!.role === Role.TEACHER && exam.createdByTeacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden: you can only delete tests you own" }, { status: 403 });
  }

  const activeAttemptsCount = await prisma.attempt.count({
    where: { examId: id, status: "IN_PROGRESS", isLocked: false },
  });
  const isActiveExam = exam.status === "LIVE" || activeAttemptsCount > 0;
  if (isActiveExam && !confirmActive) {
    return NextResponse.json(
      {
        error: `This test is currently ${exam.status} with ${activeAttemptsCount} active attempt(s). Confirm active deletion to proceed.`,
        requiresActiveConfirmation: true,
        activeAttemptsCount,
      },
      { status: 409 }
    );
  }

  const counts = await prisma.$transaction(async (tx) => {
    const submissionsCount = await tx.codeSubmission.count({ where: { attempt: { examId: id } } });
    const proctorEventsCount = await tx.proctorEvent.count({ where: { attempt: { examId: id } } });
    await tx.exam.delete({ where: { id } });
    return {
      questions: exam._count.examQuestions,
      students: exam._count.examStudents,
      attempts: exam._count.attempts,
      submissions: submissionsCount,
      proctorEvents: proctorEventsCount,
    };
  });

  return NextResponse.json({ ok: true, deletedExamId: id, counts });
}
