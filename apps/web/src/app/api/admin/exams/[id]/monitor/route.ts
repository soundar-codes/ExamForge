import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: {
      id: true,
      title: true,
      status: true,
      maxViolations: true,
      createdByTeacherId: true,
    },
  });

  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });
  if (auth.user!.role === Role.TEACHER && exam.createdByTeacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const attempts = await prisma.attempt.findMany({
    where: { examId },
    include: {
      student: { include: { user: { select: { fullName: true, email: true } } } },
      answers: { select: { answered: true } },
      proctorEvents: { orderBy: { occurredAt: "desc" }, take: 5 },
    },
    orderBy: { startedAt: "desc" },
  });

  const events = await prisma.proctorEvent.findMany({
    where: { attempt: { examId } },
    include: {
      attempt: {
        include: { student: { include: { user: { select: { fullName: true, email: true } } } } },
      },
    },
    orderBy: { occurredAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ exam, attempts, events });
}
