import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const studentIds: string[] = Array.isArray(body?.studentIds)
    ? Array.from(new Set(body.studentIds.filter((x: unknown) => typeof x === "string")))
    : [];
  const confirmed = Boolean(body?.confirmed) || body?.confirmText === "PERMANENTLY DELETE STUDENT";

  if (!confirmed) {
    return NextResponse.json({ error: "Explicit permanent deletion confirmation required" }, { status: 400 });
  }
  if (studentIds.length === 0) {
    return NextResponse.json({ error: "Select at least one student to remove" }, { status: 400 });
  }

  const students = await prisma.student.findMany({
    where: { id: { in: studentIds } },
    select: { id: true, userId: true },
  });
  if (students.length === 0) {
    return NextResponse.json({ error: "No matching students found" }, { status: 404 });
  }

  if (auth.user!.role === Role.TEACHER) {
    const allowedEnrollments = await prisma.examStudent.findMany({
      where: {
        studentId: { in: students.map((s) => s.id) },
        exam: { createdByTeacherId: auth.user!.teacherId },
      },
      select: { studentId: true },
    });
    const allowedSet = new Set(allowedEnrollments.map((e) => e.studentId));
    const unauthorized = students.filter((s) => !allowedSet.has(s.id));
    if (unauthorized.length > 0) {
      return NextResponse.json(
        { error: "Forbidden: one or more selected students are outside your authorized scope" },
        { status: 403 }
      );
    }
  }

  const deletedCount = await prisma.$transaction(async (tx) => {
    const sIds = students.map((s) => s.id);
    const uIds = students.map((s) => s.userId);
    const attemptIds = (
      await tx.attempt.findMany({ where: { studentId: { in: sIds } }, select: { id: true } })
    ).map((a) => a.id);

    const submissionIds = (
      await tx.codeSubmission.findMany({ where: { attempt: { studentId: { in: sIds } } }, select: { id: true } })
    ).map((s) => s.id);
    if (submissionIds.length > 0) {
      await tx.plagiarismMatch.deleteMany({
        where: { OR: [{ submissionAId: { in: submissionIds } }, { submissionBId: { in: submissionIds } }] },
      });
    }
    await tx.auditLog.deleteMany({
      where: {
        OR: [{ actorId: { in: uIds } }, { entityId: { in: sIds } }, { entityId: { in: uIds } }],
      },
    });
    const del = await tx.user.deleteMany({ where: { id: { in: uIds } } });
    return del.count;
  });

  return NextResponse.json({ ok: true, deletedCount, deletedStudentIds: students.map((s) => s.id) });
}
