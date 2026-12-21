import crypto from "crypto";
import { prisma, Role, type Prisma } from "@exam/db";
import { publishRealtimeEvent } from "@/lib/queue";
import { createNotificationForUser } from "@/lib/notifications";

export interface ExamAssignmentTargeting {
  studentIds?: string[];
  targetAllStudents?: boolean;
  targetDepartment?: string | null;
  targetYear?: number | null;
  targetSection?: string | null;
}

/**
 * Validates eligible active students and inserts ExamStudent rows inside an existing
 * Prisma transaction. Keeps database writes strictly inside the transaction, separate
 * from notifications and realtime events.
 */
export async function assignStudentsToExamInTx(
  tx: Prisma.TransactionClient,
  examId: string,
  targeting: ExamAssignmentTargeting
): Promise<{
  assignedCount: number;
  skippedDuplicates: number;
  invalidOrInactiveIds: string[];
  newlyAssignedUserIds: string[];
}> {
  const candidateMap = new Map<string, string>(); // studentId -> userId
  const invalidOrInactiveIds: string[] = [];

  const explicitIds = Array.from(new Set((targeting.studentIds ?? []).filter(Boolean)));
  if (explicitIds.length > 0) {
    const validExplicit = await tx.student.findMany({
      where: {
        id: { in: explicitIds },
        user: { isActive: true, deletedAt: null, role: Role.STUDENT },
      },
      select: { id: true, userId: true },
    });
    const validSet = new Set<string>();
    for (const s of validExplicit) {
      validSet.add(s.id);
      candidateMap.set(s.id, s.userId);
    }
    for (const id of explicitIds) {
      if (!validSet.has(id)) invalidOrInactiveIds.push(id);
    }
  }

  const hasTargetingRule =
    Boolean(targeting.targetAllStudents) ||
    Boolean(targeting.targetDepartment?.trim()) ||
    (targeting.targetYear !== null && targeting.targetYear !== undefined) ||
    Boolean(targeting.targetSection?.trim());

  if (hasTargetingRule) {
    const matching = await tx.student.findMany({
      where: {
        ...(!targeting.targetAllStudents && targeting.targetDepartment?.trim()
          ? { department: { equals: targeting.targetDepartment.trim(), mode: "insensitive" } }
          : {}),
        ...(!targeting.targetAllStudents && targeting.targetYear !== null && targeting.targetYear !== undefined
          ? { yearOfStudy: targeting.targetYear }
          : {}),
        ...(!targeting.targetAllStudents && targeting.targetSection?.trim()
          ? { section: { equals: targeting.targetSection.trim(), mode: "insensitive" } }
          : {}),
        user: { isActive: true, deletedAt: null, role: Role.STUDENT },
      },
      select: { id: true, userId: true },
    });
    for (const s of matching) {
      candidateMap.set(s.id, s.userId);
    }
  }

  if (candidateMap.size === 0) {
    return {
      assignedCount: 0,
      skippedDuplicates: 0,
      invalidOrInactiveIds,
      newlyAssignedUserIds: [],
    };
  }

  const allIds = Array.from(candidateMap.keys());
  const existing = await tx.examStudent.findMany({
    where: { examId, studentId: { in: allIds } },
    select: { studentId: true },
  });
  const existingSet = new Set(existing.map((e) => e.studentId));
  const toCreateIds = allIds.filter((id) => !existingSet.has(id));

  if (toCreateIds.length > 0) {
    await tx.examStudent.createMany({
      data: toCreateIds.map((studentId) => ({
        examId,
        studentId,
        accessCode: crypto.randomBytes(4).toString("hex").toUpperCase(),
      })),
      skipDuplicates: true,
    });
  }

  return {
    assignedCount: toCreateIds.length,
    skippedDuplicates: existingSet.size,
    invalidOrInactiveIds,
    newlyAssignedUserIds: toCreateIds.map((id) => candidateMap.get(id)!),
  };
}

/**
 * Post-commit side effects (realtime + notifications). Only dispatches for
 * published/active exams (SCHEDULED or LIVE), never for DRAFT/CANCELLED exams.
 */
export async function dispatchExamAssignmentSideEffects(params: {
  examId: string;
  examTitle: string;
  status: string;
  senderId?: string | null;
  userIds: string[];
  reason?: string;
}) {
  if (params.userIds.length === 0) return;
  if (params.status !== "SCHEDULED" && params.status !== "LIVE") return;

  await Promise.all(
    params.userIds.map(async (uid) => {
      await publishRealtimeEvent(`user:${uid}`, "student:exam_updated", {
        examId: params.examId,
        reason: params.reason || "EXAM_ASSIGNED",
      }).catch(() => {});
      await createNotificationForUser({
        userId: uid,
        examId: params.examId,
        senderId: params.senderId ?? null,
        title: params.status === "LIVE" ? "New Live Exam Assigned" : "New Scheduled Exam Assigned",
        type: "EXAM_SCHEDULED",
        message: `You have been assigned to "${params.examTitle}".`,
        link: `/student/exam/${params.examId}`,
        dedupeKey: `exam_assigned:${params.examId}:${uid}`,
      }).catch(() => {});
    })
  );
}

/**
 * Re-evaluates scheduled/live targeted exams for a student and creates missing
 * ExamStudent enrollments idempotently so newly enrolled students automatically
 * see applicable scheduled exams without re-scheduling.
 */
export async function syncStudentTargetedExams(studentId: string): Promise<number> {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      userId: true,
      department: true,
      yearOfStudy: true,
      section: true,
      user: { select: { isActive: true, deletedAt: true } },
    },
  });
  if (!student || !student.user.isActive || student.user.deletedAt) return 0;

  const candidateExams = await prisma.exam.findMany({
    where: {
      deletedAt: null,
      status: { in: ["SCHEDULED", "LIVE"] },
      OR: [
        { targetAllStudents: true },
        { targetDepartment: { not: null } },
        { targetYear: { not: null } },
        { targetSection: { not: null } },
      ],
    },
    select: {
      id: true,
      title: true,
      status: true,
      targetAllStudents: true,
      targetDepartment: true,
      targetYear: true,
      targetSection: true,
      examStudents: {
        where: { studentId },
        select: { id: true },
      },
    },
  });

  const toEnroll = candidateExams.filter((ex) => {
    if (ex.examStudents.length > 0) return false;
    if (ex.targetAllStudents) return true;
    if (
      ex.targetDepartment &&
      ex.targetDepartment.trim().toLowerCase() !== student.department.trim().toLowerCase()
    ) {
      return false;
    }
    if (ex.targetYear !== null && ex.targetYear !== student.yearOfStudy) {
      return false;
    }
    if (
      ex.targetSection &&
      (!student.section ||
        ex.targetSection.trim().toLowerCase() !== student.section.trim().toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  if (toEnroll.length === 0) return 0;

  await prisma.examStudent.createMany({
    data: toEnroll.map((ex) => ({
      examId: ex.id,
      studentId,
      accessCode: crypto.randomBytes(4).toString("hex").toUpperCase(),
    })),
    skipDuplicates: true,
  });

  await Promise.all([
    publishRealtimeEvent(`user:${student.userId}`, "student:exam_updated", {
      reason: "ELIGIBILITY_SYNC",
      examIds: toEnroll.map((e) => e.id),
    }).catch(() => {}),
    ...toEnroll.map((ex) =>
      createNotificationForUser({
        userId: student.userId,
        examId: ex.id,
        title: ex.status === "LIVE" ? "New Live Exam Available" : "New Scheduled Exam Assigned",
        type: "EXAM_SCHEDULED",
        message: `You have been enrolled in "${ex.title}".`,
        link: `/student/exam/${ex.id}`,
        dedupeKey: `exam_assigned:${ex.id}:${student.userId}`,
      }).catch(() => {})
    ),
  ]);

  return toEnroll.length;
}

/**
 * Enrolls all currently matching active students for a targeted exam (used on
 * schedule/publish/create). Skips DRAFT/CANCELLED/ENDED exams so drafts do not
 * leak or notify students before publishing.
 */
export async function enrollTargetedStudentsForExam(
  examId: string,
  senderId?: string | null
): Promise<number> {
  const exam = await prisma.exam.findFirst({
    where: { id: examId, deletedAt: null },
    select: {
      id: true,
      title: true,
      status: true,
      targetAllStudents: true,
      targetDepartment: true,
      targetYear: true,
      targetSection: true,
    },
  });
  if (!exam || (exam.status !== "SCHEDULED" && exam.status !== "LIVE")) return 0;
  if (!exam.targetAllStudents && !exam.targetDepartment && exam.targetYear === null && !exam.targetSection) {
    return 0;
  }

  const res = await prisma.$transaction((tx) =>
    assignStudentsToExamInTx(tx, exam.id, {
      targetAllStudents: exam.targetAllStudents,
      targetDepartment: exam.targetDepartment,
      targetYear: exam.targetYear,
      targetSection: exam.targetSection,
    })
  );

  await dispatchExamAssignmentSideEffects({
    examId: exam.id,
    examTitle: exam.title,
    status: exam.status,
    senderId,
    userIds: res.newlyAssignedUserIds,
    reason: "TARGETED_EXAM_SCHEDULED",
  });

  return res.assignedCount;
}
