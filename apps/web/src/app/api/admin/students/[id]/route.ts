import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

async function assertStudentAccess(studentId: string, role: Role, teacherId?: string) {
  if (role === Role.ADMIN) return true;
  if (role === Role.TEACHER && teacherId) {
    const assigned = await prisma.examStudent.findFirst({
      where: {
        studentId,
        exam: { createdByTeacherId: teacherId },
      },
      select: { id: true },
    });
    return Boolean(assigned);
  }
  return false;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: studentId } = await params;
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: {
      user: { select: { id: true, fullName: true, email: true } },
    },
  });
  if (!student) return NextResponse.json({ error: "Student not found" }, { status: 404 });

  const allowed = await assertStudentAccess(student.id, auth.user!.role as Role, auth.user!.teacherId);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden: student is outside your authorized scope" }, { status: 403 });
  }

  const [attemptsCount, submissionsCount, answersCount, proctorEventsCount, enrollmentsCount] =
    await Promise.all([
      prisma.attempt.count({ where: { studentId: student.id } }),
      prisma.codeSubmission.count({ where: { attempt: { studentId: student.id } } }),
      prisma.answer.count({ where: { attempt: { studentId: student.id } } }),
      prisma.proctorEvent.count({ where: { attempt: { studentId: student.id } } }),
      prisma.examStudent.count({ where: { studentId: student.id } }),
    ]);

  return NextResponse.json({
    student: {
      id: student.id,
      userId: student.userId,
      fullName: student.user.fullName,
      email: student.user.email,
      rollNumber: student.rollNumber,
      department: student.department,
      yearOfStudy: student.yearOfStudy,
      section: student.section,
      batch: student.batch,
    },
    counts: {
      attemptsCount,
      submissionsCount,
      answersCount,
      proctorEventsCount,
      enrollmentsCount,
      totalRelatedRecords:
        attemptsCount + submissionsCount + answersCount + proctorEventsCount + enrollmentsCount + 2,
    },
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: studentId } = await params;
  const body = await req.json().catch(() => ({}));
  if (!body?.confirmed && body?.confirmText !== "PERMANENTLY DELETE STUDENT") {
    return NextResponse.json({ error: "Explicit permanent deletion confirmation required" }, { status: 400 });
  }

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { user: { select: { id: true } } },
  });
  if (!student) {
    return NextResponse.json({ error: "Student not found or already deleted" }, { status: 404 });
  }

  const allowed = await assertStudentAccess(student.id, auth.user!.role as Role, auth.user!.teacherId);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden: student is outside your authorized scope" }, { status: 403 });
  }

  const deletedCounts = await prisma.$transaction(async (tx) => {
    const attemptIds = (
      await tx.attempt.findMany({ where: { studentId: student.id }, select: { id: true } })
    ).map((a) => a.id);

    const [submissionsCount, answersCount, proctorCount] = await Promise.all([
      tx.codeSubmission.count({ where: { attempt: { studentId: student.id } } }),
      tx.answer.count({ where: { attempt: { studentId: student.id } } }),
      tx.proctorEvent.count({ where: { attempt: { studentId: student.id } } }),
    ]);

    const submissionIds = (
      await tx.codeSubmission.findMany({ where: { attempt: { studentId: student.id } }, select: { id: true } })
    ).map((s) => s.id);
    if (submissionIds.length > 0) {
      await tx.plagiarismMatch.deleteMany({
        where: { OR: [{ submissionAId: { in: submissionIds } }, { submissionBId: { in: submissionIds } }] },
      });
    }
    await tx.auditLog.deleteMany({
      where: {
        OR: [{ actorId: student.userId }, { entityId: student.id }, { entityId: student.userId }],
      },
    });
    // Deleting User cascades Student, ExamStudent, Attempt, Answer, CodeSubmission, SubmissionCaseResult,
    // ProctorEvent, ProctorSnapshot, SystemCheckResult, PasswordResetToken, Notification, ReportExport.
    await tx.user.delete({ where: { id: student.userId } });

    return {
      attempts: attemptIds.length,
      submissions: submissionsCount,
      answers: answersCount,
      proctorEvents: proctorCount,
      total: attemptIds.length + submissionsCount + answersCount + proctorCount + 2,
    };
  });

  return NextResponse.json({ ok: true, deletedStudentId: studentId, deletedCounts });
}
