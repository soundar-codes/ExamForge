import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const reassignSchema = z.object({
  targetType: z.enum(["ALL", "SELECTED", "NOT_ATTEMPTED", "FAILED", "ABSENT", "TERMINATED", "SUBMITTED"]),
  studentIds: z.array(z.string()).optional(),
  availableFrom: z.string().datetime().optional(),
  availableUntil: z.string().datetime().optional(),
  reason: z.string().max(500).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const own = await assertExamAccess(examId, auth.user!);
  if (own.error) return NextResponse.json({ error: own.error }, { status: own.status });

  const body = await req.json().catch(() => null);
  const parsed = reassignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid reassignment payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      examStudents: {
        include: {
          student: { select: { id: true, userId: true } },
        },
      },
      attempts: {
        orderBy: { attemptNumber: "desc" },
        select: { studentId: true, status: true, isLocked: true, totalScore: true, attemptNumber: true },
      },
    },
  });

  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });

  const now = new Date();
  const availableFrom = parsed.data.availableFrom ? new Date(parsed.data.availableFrom) : now;
  const availableUntil = parsed.data.availableUntil
    ? new Date(parsed.data.availableUntil)
    : new Date(Math.max(exam.endTime.getTime(), now.getTime() + 24 * 3600_000));

  if (availableUntil <= availableFrom) {
    return NextResponse.json({ error: "availableUntil must be after availableFrom" }, { status: 400 });
  }

  const latestByStudent = new Map<string, { status: string; isLocked: boolean; totalScore: number; count: number }>();
  for (const a of exam.attempts) {
    const prev = latestByStudent.get(a.studentId);
    if (!prev) {
      latestByStudent.set(a.studentId, { status: a.status, isLocked: a.isLocked, totalScore: a.totalScore, count: 1 });
    } else {
      prev.count += 1;
    }
  }

  const passMarks = (exam.passPercentage / 100) * exam.totalMarks;
  const { targetType, studentIds, reason } = parsed.data;

  const targetEnrollments = exam.examStudents.filter((es) => {
    const att = latestByStudent.get(es.studentId);
    if (targetType === "ALL") return true;
    if (targetType === "SELECTED") return Array.isArray(studentIds) && studentIds.includes(es.studentId);
    if (targetType === "NOT_ATTEMPTED" || targetType === "ABSENT") return !att;
    if (targetType === "FAILED") return Boolean(att && att.isLocked && att.totalScore < passMarks);
    if (targetType === "TERMINATED") return Boolean(att && att.status === "TERMINATED_VIOLATION");
    if (targetType === "SUBMITTED") return Boolean(att && att.isLocked);
    return false;
  });

  if (targetEnrollments.length === 0) {
    return NextResponse.json({ error: "No matching students found for reassignment criteria" }, { status: 400 });
  }

  await prisma.$transaction(async (tx) => {
    for (const es of targetEnrollments) {
      const att = latestByStudent.get(es.studentId);
      const nextMaxAttempts = Math.max(es.maxAttempts + 1, (att?.count ?? 0) + 1);
      await tx.examStudent.update({
        where: { id: es.id },
        data: {
          isReassigned: true,
          reassignedAt: now,
          availableFrom,
          availableUntil,
          maxAttempts: nextMaxAttempts,
          reassignmentNote: reason || `Reassigned (${targetType})`,
        },
      });
    }

    await tx.examReassignment.create({
      data: {
        examId,
        reassignedById: auth.user!.sub,
        targetType,
        availableFrom,
        availableUntil,
        maxAttempts: 2,
        reason: reason || "",
        studentCount: targetEnrollments.length,
      },
    });

    await tx.notification.create({
      data: {
        examId,
        senderId: auth.user!.sub,
        message: `Exam Reassigned: "${exam.title}" has been reassigned (${targetEnrollments.length} student(s), available until ${availableUntil.toLocaleString()}).`,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "EXAM_REASSIGNED",
        entityType: "exam",
        entityId: examId,
        metadata: {
          targetType,
          reassignedCount: targetEnrollments.length,
          availableFrom: availableFrom.toISOString(),
          availableUntil: availableUntil.toISOString(),
          reason: reason || null,
        },
      },
    });
  });

  await publishRealtimeEvent(`exam:${examId}`, "exam:reassigned", {
    examId,
    availableFrom: availableFrom.toISOString(),
    availableUntil: availableUntil.toISOString(),
  }).catch(() => {});

  return NextResponse.json({
    ok: true,
    reassignedCount: targetEnrollments.length,
    availableFrom,
    availableUntil,
  });
}
