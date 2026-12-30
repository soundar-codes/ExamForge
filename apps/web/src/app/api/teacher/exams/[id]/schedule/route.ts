import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { enrollTargetedStudentsForExam, dispatchExamAssignmentSideEffects } from "@/lib/exam-eligibility";
import { validateExamForPublication } from "@/lib/publication-validator";
import { z } from "zod";

const scheduleSchema = z.object({
  startTime: z.string().datetime().optional(),
  endTime: z.string().datetime().optional(),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  status: z.enum(["DRAFT", "SCHEDULED", "LIVE", "ENDED", "CANCELLED"]).optional(),
  strictPublicationCheck: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const own = await assertExamAccess(examId, auth.user!);
  if (own.error) return NextResponse.json({ error: own.error }, { status: own.status });

  const body = await req.json().catch(() => null);
  const parsed = scheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid schedule payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const existing = await prisma.exam.findUnique({
    where: { id: examId },
    include: { examStudents: { select: { student: { select: { userId: true } } } } },
  });
  if (!existing || existing.deletedAt) return NextResponse.json({ error: "Exam not found" }, { status: 404 });

  const startTime = parsed.data.startTime ? new Date(parsed.data.startTime) : existing.startTime;
  const endTime = parsed.data.endTime ? new Date(parsed.data.endTime) : existing.endTime;
  const durationMinutes = parsed.data.durationMinutes ?? existing.durationMinutes;

  if (endTime <= startTime) {
    return NextResponse.json({ error: "End time must be after start time" }, { status: 400 });
  }

  const now = new Date();
  const nextStatus =
    parsed.data.status ??
    (existing.status === "DRAFT"
      ? startTime <= now && endTime > now
        ? "LIVE"
        : "SCHEDULED"
      : existing.status);

  if (parsed.data.strictPublicationCheck && (nextStatus === "SCHEDULED" || nextStatus === "LIVE") && !existing.isPractice) {
    const pubCheck = await validateExamForPublication(examId);
    if (!pubCheck.valid) {
      return NextResponse.json(
        { error: "Exam failed publication readiness validation", details: pubCheck.questionResults },
        { status: 422 }
      );
    }
  }

  if ((existing.status === "ENDED" || existing.status === "EVALUATED") && nextStatus === "DRAFT") {
    return NextResponse.json(
      { error: `Cannot transition exam from ${existing.status} back to DRAFT.` },
      { status: 400 }
    );
  }

  const updated = await prisma.exam.update({
    where: { id: examId },
    data: {
      startTime,
      endTime,
      durationMinutes,
      status: nextStatus,
    },
  });

  if (existing.examStudents.length > 0 && nextStatus !== "DRAFT") {
    await prisma.notification
      .create({
        data: {
          examId,
          senderId: auth.user!.sub,
          title: nextStatus === "CANCELLED" ? "Exam Cancelled" : "Exam Schedule Updated",
          type: "EXAM_SCHEDULED",
          message:
            nextStatus === "CANCELLED"
              ? `Exam "${existing.title}" has been cancelled.`
              : `Schedule updated for "${existing.title}": ${startTime.toLocaleString()} (${durationMinutes} mins) [${nextStatus}].`,
        },
      })
      .catch(() => {});
  }

  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: nextStatus === "CANCELLED" ? "EXAM_CANCELLED" : "EXAM_SCHEDULE_UPDATED",
      entityType: "exam",
      entityId: examId,
      metadata: {
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        durationMinutes,
        status: nextStatus,
      },
    },
  });

  const payload = {
    examId,
    startTime: startTime.toISOString(),
    endTime: endTime.toISOString(),
    durationMinutes,
    status: nextStatus,
  };

  await publishRealtimeEvent(`exam:${examId}`, "exam:schedule_updated", payload).catch(() => {});
  if (nextStatus === "SCHEDULED" || nextStatus === "LIVE") {
    await enrollTargetedStudentsForExam(examId, auth.user!.sub).catch(() => 0);
    if (existing.status === "DRAFT" && existing.examStudents.length > 0) {
      await dispatchExamAssignmentSideEffects({
        examId,
        examTitle: existing.title,
        status: nextStatus,
        senderId: auth.user!.sub,
        userIds: existing.examStudents.map((es) => es.student.userId),
        reason: "DRAFT_PUBLISHED",
      }).catch(() => {});
    }
  }
  const enrolledStudents = await prisma.examStudent.findMany({
    where: { examId },
    select: { student: { select: { userId: true } } },
  });
  await Promise.all(
    enrolledStudents.map((es) =>
      publishRealtimeEvent(`user:${es.student.userId}`, "exam:schedule_updated", payload).catch(() => {})
    )
  );

  return NextResponse.json({ ok: true, exam: updated });
}
