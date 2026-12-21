import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { createNotificationForUser } from "@/lib/notifications";
import { z } from "zod";

const bulkAssignSchema = z.object({
  examId: z.string().min(1),
  studentIds: z.array(z.string()).optional(),
  selectAllFiltered: z.boolean().optional(),
  filters: z
    .object({
      q: z.string().optional(),
      dept: z.string().optional(),
      year: z.number().int().optional(),
      section: z.string().optional(),
    })
    .optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = bulkAssignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid bulk assign payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const { examId, studentIds, selectAllFiltered, filters } = parsed.data;
  const exam = await prisma.exam.findFirst({
    where: { id: examId, deletedAt: null },
    select: { id: true, title: true, status: true },
  });
  if (!exam || exam.status === "CANCELLED" || exam.status === "DRAFT") {
    return NextResponse.json(
      { error: exam?.status === "DRAFT" ? "Cannot assign a DRAFT exam. Publish or schedule it first." : "Exam not found or cancelled" },
      { status: 400 }
    );
  }

  let candidateStudents: { id: string; userId: string; isActive: boolean }[] = [];

  if (selectAllFiltered) {
    const q = filters?.q?.trim() || "";
    const dept = filters?.dept?.trim() || "";
    const year = filters?.year;
    const section = filters?.section?.trim() || "";

    const rows = await prisma.student.findMany({
      where: {
        ...(dept ? { department: { equals: dept, mode: "insensitive" } } : {}),
        ...(year ? { yearOfStudy: year } : {}),
        ...(section ? { section: { equals: section, mode: "insensitive" } } : {}),
        user: {
          deletedAt: null,
          role: Role.STUDENT,
        },
        ...(q
          ? {
              OR: [
                { rollNumber: { contains: q, mode: "insensitive" } },
                { department: { contains: q, mode: "insensitive" } },
                { section: { contains: q, mode: "insensitive" } },
                { batch: { contains: q, mode: "insensitive" } },
                { user: { fullName: { contains: q, mode: "insensitive" } } },
                { user: { email: { contains: q, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      select: { id: true, userId: true, user: { select: { email: true, isActive: true } } },
    });
    candidateStudents = rows.map((r) => ({ id: r.id, userId: r.userId, isActive: r.user.isActive }));
  } else {
    const ids = Array.from(new Set(studentIds ?? []));
    if (ids.length === 0) {
      return NextResponse.json({ error: "No students selected" }, { status: 400 });
    }
    const rows = await prisma.student.findMany({
      where: { id: { in: ids }, user: { deletedAt: null, role: Role.STUDENT } },
      select: { id: true, userId: true, user: { select: { isActive: true } } },
    });
    candidateStudents = rows.map((r) => ({ id: r.id, userId: r.userId, isActive: r.user.isActive }));
  }

  const eligible = candidateStudents.filter((s) => s.isActive);
  const skippedDisabled = candidateStudents.length - eligible.length;

  if (eligible.length === 0) {
    return NextResponse.json({ error: "No eligible active students selected" }, { status: 400 });
  }

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.examStudent.findMany({
      where: { examId, studentId: { in: eligible.map((s) => s.id) } },
      select: { studentId: true },
    });
    const existingSet = new Set(existing.map((e) => e.studentId));
    const toCreate = eligible.filter((s) => !existingSet.has(s.id));

    if (toCreate.length > 0) {
      await tx.examStudent.createMany({
        data: toCreate.map((s) => ({
          examId,
          studentId: s.id,
          accessCode: crypto.randomBytes(4).toString("hex").toUpperCase(),
        })),
        skipDuplicates: true,
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "ADMIN_BULK_ASSIGN_EXAM",
        entityType: "exam",
        entityId: examId,
        metadata: {
          assignedCount: toCreate.length,
          skippedDuplicates: existingSet.size,
          skippedDisabled,
        },
      },
    });

    return {
      assignedCount: toCreate.length,
      skippedDuplicates: existingSet.size,
      skippedDisabled,
      newlyAssignedUserIds: toCreate.map((s) => s.userId),
    };
  });

  await Promise.all(
    result.newlyAssignedUserIds.map(async (uid) => {
      await publishRealtimeEvent(`user:${uid}`, "student:exam_updated", {
        examId,
        reason: "BULK_ASSIGNED",
      }).catch(() => {});
      await createNotificationForUser({
        userId: uid,
        examId,
        senderId: auth.user!.sub,
        title: "New Exam Assigned",
        type: "EXAM_SCHEDULED",
        message: `You have been assigned to "${exam.title}".`,
        link: `/student/exam/${examId}`,
        dedupeKey: `exam_assigned:${examId}:${uid}`,
      }).catch(() => {});
    })
  );

  return NextResponse.json({
    ok: true,
    examTitle: exam.title,
    assignedCount: result.assignedCount,
    skippedDuplicates: result.skippedDuplicates,
    skippedDisabled: result.skippedDisabled,
  });
}
