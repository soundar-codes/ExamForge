import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, ExamStatus } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  const teacherId = sp.get("teacherId");
  const q = sp.get("q");
  const fromDate = sp.get("fromDate");
  const toDate = sp.get("toDate");

  const exams = await prisma.exam.findMany({
    where: {
      deletedAt: null,
      ...(status && ["DRAFT", "SCHEDULED", "LIVE", "ENDED", "EVALUATED"].includes(status)
        ? { status: status as ExamStatus }
        : {}),
      ...(teacherId ? { createdByTeacherId: teacherId } : {}),
      ...(q ? { title: { contains: q.trim(), mode: "insensitive" } } : {}),
      ...(fromDate || toDate
        ? {
            startTime: {
              ...(fromDate ? { gte: new Date(fromDate) } : {}),
              ...(toDate ? { lte: new Date(toDate) } : {}),
            },
          }
        : {}),
    },
    include: {
      createdBy: { include: { user: { select: { fullName: true, email: true } } } },
      _count: { select: { examQuestions: true, examStudents: true, attempts: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ exams });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const examIds: string[] = Array.isArray(body?.examIds)
    ? Array.from(new Set(body.examIds.filter((x: unknown) => typeof x === "string")))
    : [];
  const confirmActive = Boolean(body?.confirmActive);

  if (examIds.length === 0) {
    return NextResponse.json({ error: "Select at least one test to delete" }, { status: 400 });
  }

  const exams = await prisma.exam.findMany({
    where: { id: { in: examIds } },
    select: { id: true, title: true, status: true },
  });
  if (exams.length === 0) {
    return NextResponse.json({ error: "No matching tests found" }, { status: 404 });
  }

  const activeAttempts = await prisma.attempt.count({
    where: { examId: { in: examIds }, status: "IN_PROGRESS", isLocked: false },
  });
  const liveExams = exams.filter((e) => e.status === "LIVE");
  if ((liveExams.length > 0 || activeAttempts > 0) && !confirmActive) {
    return NextResponse.json(
      {
        error: `${liveExams.length} selected test(s) are currently LIVE (${activeAttempts} active attempt(s)). Confirm active deletion to proceed.`,
        requiresActiveConfirmation: true,
        activeAttemptsCount: activeAttempts,
      },
      { status: 409 }
    );
  }

  const deletedCount = await prisma.$transaction(async (tx) => {
    const del = await tx.exam.deleteMany({ where: { id: { in: exams.map((e) => e.id) } } });
    return del.count;
  });

  return NextResponse.json({ ok: true, deletedCount, deletedIds: exams.map((e) => e.id) });
}
