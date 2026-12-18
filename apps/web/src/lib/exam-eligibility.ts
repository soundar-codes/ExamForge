import crypto from "crypto";
import { prisma } from "@exam/db";
import { publishRealtimeEvent } from "@/lib/queue";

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

  await publishRealtimeEvent(`user:${student.userId}`, "student:exam_updated", {
    reason: "ELIGIBILITY_SYNC",
    examIds: toEnroll.map((e) => e.id),
  }).catch(() => {});

  return toEnroll.length;
}

/**
 * Enrolls all currently matching active students for a targeted exam.
 */
export async function enrollTargetedStudentsForExam(examId: string): Promise<number> {
  const exam = await prisma.exam.findFirst({
    where: { id: examId, deletedAt: null },
    select: {
      id: true,
      status: true,
      targetAllStudents: true,
      targetDepartment: true,
      targetYear: true,
      targetSection: true,
    },
  });
  if (!exam || exam.status === "CANCELLED") return 0;
  if (!exam.targetAllStudents && !exam.targetDepartment && exam.targetYear === null && !exam.targetSection) return 0;

  const matchingStudents = await prisma.student.findMany({
    where: {
      ...(!exam.targetAllStudents && exam.targetDepartment
        ? { department: { equals: exam.targetDepartment.trim(), mode: "insensitive" } }
        : {}),
      ...(!exam.targetAllStudents && exam.targetYear !== null ? { yearOfStudy: exam.targetYear } : {}),
      ...(!exam.targetAllStudents && exam.targetSection
        ? { section: { equals: exam.targetSection.trim(), mode: "insensitive" } }
        : {}),
      user: { isActive: true, deletedAt: null },
    },
    select: { id: true, userId: true },
  });

  if (matchingStudents.length === 0) return 0;

  const existing = await prisma.examStudent.findMany({
    where: { examId, studentId: { in: matchingStudents.map((s) => s.id) } },
    select: { studentId: true },
  });
  const existingSet = new Set(existing.map((e) => e.studentId));
  const toCreate = matchingStudents.filter((s) => !existingSet.has(s.id));
  if (toCreate.length === 0) return 0;

  await prisma.examStudent.createMany({
    data: toCreate.map((s) => ({
      examId,
      studentId: s.id,
      accessCode: crypto.randomBytes(4).toString("hex").toUpperCase(),
    })),
    skipDuplicates: true,
  });

  await Promise.all(
    toCreate.map((s) =>
      publishRealtimeEvent(`user:${s.userId}`, "student:exam_updated", {
        examId,
        reason: "TARGETED_EXAM_SCHEDULED",
      }).catch(() => {})
    )
  );

  return toCreate.length;
}
