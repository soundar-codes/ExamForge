import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { assignStudentsToExamInTx, dispatchExamAssignmentSideEffects } from "@/lib/exam-eligibility";
import { z } from "zod";

const assignSchema = z.object({
  studentIds: z.array(z.string().min(1)).optional(),
  selectAllFiltered: z.boolean().optional(),
  filters: z
    .object({
      q: z.string().optional(),
      dept: z.string().optional(),
      year: z.number().int().optional(),
      section: z.string().optional(),
    })
    .optional(),
  targetAllStudents: z.boolean().optional(),
  targetDepartment: z.string().optional().nullable(),
  targetYear: z.number().int().min(1).max(6).optional().nullable(),
  targetSection: z.string().optional().nullable(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });

  const assigned = await prisma.examStudent.findMany({
    where: { examId },
    select: {
      studentId: true,
      accessCode: true,
      invitedAt: true,
      student: {
        select: {
          rollNumber: true,
          department: true,
          yearOfStudy: true,
          section: true,
          user: { select: { fullName: true, email: true } },
        },
      },
    },
    orderBy: { invitedAt: "desc" },
  });

  return NextResponse.json({
    assignedStudentIds: assigned.map((a) => a.studentId),
    assigned,
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });

  const body = await req.json().catch(() => null);
  const parsed = assignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid assignment payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const exam = await prisma.exam.findFirst({
    where: { id: examId, deletedAt: null },
    select: { id: true, title: true, status: true },
  });
  if (!exam || exam.status === "CANCELLED") {
    return NextResponse.json({ error: "Exam not found or cancelled" }, { status: 404 });
  }

  let resolvedIds = d.studentIds ? Array.from(new Set(d.studentIds)) : [];
  if (d.selectAllFiltered) {
    const q = d.filters?.q?.trim() || "";
    const dept = d.filters?.dept?.trim() || "";
    const year = d.filters?.year;
    const section = d.filters?.section?.trim() || "";
    const matched = await prisma.student.findMany({
      where: {
        ...(dept ? { department: { equals: dept, mode: "insensitive" } } : {}),
        ...(year ? { yearOfStudy: year } : {}),
        ...(section ? { section: { equals: section, mode: "insensitive" } } : {}),
        user: { deletedAt: null, isActive: true, role: Role.STUDENT },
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
      select: { id: true },
    });
    resolvedIds = Array.from(new Set([...resolvedIds, ...matched.map((m) => m.id)]));
  }

  const hasTargeting =
    Boolean(d.targetAllStudents) ||
    Boolean(d.targetDepartment?.trim()) ||
    (d.targetYear !== null && d.targetYear !== undefined) ||
    Boolean(d.targetSection?.trim());

  if (resolvedIds.length === 0 && !hasTargeting) {
    return NextResponse.json({ error: "Select at least one student or class target." }, { status: 400 });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      if (hasTargeting) {
        await tx.exam.update({
          where: { id: examId },
          data: {
            ...(d.targetAllStudents !== undefined ? { targetAllStudents: d.targetAllStudents } : {}),
            ...(d.targetDepartment !== undefined
              ? { targetDepartment: d.targetDepartment?.trim() || null }
              : {}),
            ...(d.targetYear !== undefined ? { targetYear: d.targetYear } : {}),
            ...(d.targetSection !== undefined
              ? { targetSection: d.targetSection?.trim() || null }
              : {}),
          },
        });
      }

      const assignRes = await assignStudentsToExamInTx(tx, examId, {
        studentIds: resolvedIds,
        targetAllStudents: d.targetAllStudents,
        targetDepartment: d.targetDepartment,
        targetYear: d.targetYear,
        targetSection: d.targetSection,
      });

      if (assignRes.invalidOrInactiveIds.length > 0) {
        throw new Error(`INVALID_STUDENT_IDS:${assignRes.invalidOrInactiveIds.join(",")}`);
      }

      await tx.auditLog.create({
        data: {
          actorId: auth.user!.sub,
          action: "TEACHER_ASSIGN_EXAM",
          entityType: "exam",
          entityId: examId,
          metadata: {
            assignedCount: assignRes.assignedCount,
            skippedDuplicates: assignRes.skippedDuplicates,
          },
        },
      });

      return assignRes;
    });

    await dispatchExamAssignmentSideEffects({
      examId: exam.id,
      examTitle: exam.title,
      status: exam.status,
      senderId: auth.user!.sub,
      userIds: result.newlyAssignedUserIds,
      reason: "TEACHER_ASSIGNED",
    });

    return NextResponse.json({
      ok: true,
      examId: exam.id,
      examStatus: exam.status,
      assignedCount: result.assignedCount,
      skippedDuplicates: result.skippedDuplicates,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Assignment failed";
    if (msg.startsWith("INVALID_STUDENT_IDS:")) {
      return NextResponse.json(
        { error: `Invalid or inactive student ID(s): ${msg.slice("INVALID_STUDENT_IDS:".length)}` },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
