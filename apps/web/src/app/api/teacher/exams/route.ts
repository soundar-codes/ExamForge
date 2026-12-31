import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { createExamSchema } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { assignStudentsToExamInTx, dispatchExamAssignmentSideEffects } from "@/lib/exam-eligibility";

export async function GET() {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const isAdmin = auth.user!.role === Role.ADMIN;
  const exams = await prisma.exam.findMany({
    where: {
      deletedAt: null,
      ...(isAdmin ? {} : { createdByTeacherId: auth.user!.teacherId }),
    },
    include: {
      _count: { select: { examQuestions: true, examStudents: true, attempts: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ exams });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let teacherId = auth.user!.teacherId;
  if (!teacherId) {
    const first = await prisma.teacher.findFirst();
    teacherId = first?.id;
  }
  if (!teacherId) return NextResponse.json({ error: "Teacher profile required" }, { status: 400 });

  const body = await req.json().catch(() => null);
  const parsed = createExamSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const startTime = new Date(d.startTime);
  const endTime = new Date(d.endTime);
  if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime()) || endTime <= startTime) {
    return NextResponse.json({ error: "End time must be after start time." }, { status: 400 });
  }

  if (d.questions.length > 0) {
    const qIds = d.questions.map((q) => q.questionId);
    const uniqueQIds = new Set(qIds);
    if (uniqueQIds.size !== qIds.length) {
      return NextResponse.json(
        { error: "Duplicate questions are not allowed in the same exam." },
        { status: 400 }
      );
    }

    const dbQuestions = await prisma.question.findMany({
      where: { id: { in: qIds }, deletedAt: null },
      select: { id: true, type: true, title: true },
    });
    if (dbQuestions.length !== qIds.length) {
      const foundIds = new Set(dbQuestions.map((q) => q.id));
      const missingIds = qIds.filter((id) => !foundIds.has(id));
      return NextResponse.json(
        { error: `One or more selected questions do not exist or were deleted: ${missingIds.join(", ")}` },
        { status: 400 }
      );
    }

    if (d.examMode === "MCQ_ONLY") {
      const nonMcq = dbQuestions.filter((q) => q.type !== "MCQ_SINGLE" && q.type !== "MCQ_MULTI");
      if (nonMcq.length > 0) {
        return NextResponse.json(
          { error: `MCQ-only exam cannot include non-MCQ questions: ${nonMcq.map((q) => q.title).join(", ")}` },
          { status: 400 }
        );
      }
    } else if (d.examMode === "CODING_ONLY") {
      const nonCode = dbQuestions.filter((q) => q.type !== "CODING" && q.type !== "SQL");
      if (nonCode.length > 0) {
        return NextResponse.json(
          { error: `Coding-only exam cannot include MCQ/short-answer questions: ${nonCode.map((q) => q.title).join(", ")}` },
          { status: 400 }
        );
      }
    }
  }

  const totalMarks = d.questions.reduce((acc, q) => acc + q.marks, 0);
  // For scheduled (non-practice) exams, duration is strictly derived from [startTime, endTime]
  // so no conflicting duration vs schedule window can exist.
  const effectiveDurationMinutes = d.isPractice
    ? d.durationMinutes
    : Math.max(1, Math.round((endTime.getTime() - startTime.getTime()) / 60_000));
  const targetDepartment =
    typeof d.targetDepartment === "string" && d.targetDepartment.trim()
      ? d.targetDepartment.trim()
      : null;
  const targetYear =
    typeof d.targetYear === "number" && Number.isInteger(d.targetYear) ? d.targetYear : null;
  const targetSection =
    typeof d.targetSection === "string" && d.targetSection.trim() ? d.targetSection.trim() : null;
  const targetAllStudents = Boolean(d.targetAllStudents);
  const initialStatus = d.status ?? "LIVE";

  try {
    const result = await prisma.$transaction(async (tx) => {
      const createdExam = await tx.exam.create({
        data: {
          title: d.title,
          examType: d.examType,
          examMode: d.examMode,
          instructions: d.instructions,
          startTime,
          endTime,
          durationMinutes: effectiveDurationMinutes,
          status: initialStatus,
          isPractice: d.isPractice,
          shuffleQuestions: d.shuffleQuestions,
          shuffleOptions: d.shuffleOptions,
          negativeMarking: d.negativeMarking,
          allowedLanguages: d.allowedLanguages,
          maxViolations: d.maxViolations,
          proctoringConfig: d.proctoringConfig,
          resultVisibility: d.resultVisibility,
          passPercentage: d.passPercentage,
          totalMarks,
          targetDepartment,
          targetYear,
          targetSection,
          targetAllStudents,
          createdByTeacherId: teacherId!,
        },
      });

      const sectionIds: string[] = [];
      if (d.sections && d.sections.length > 0) {
        for (const sec of d.sections) {
          const createdSec = await tx.section.create({
            data: {
              examId: createdExam.id,
              title: sec.title,
              instructions: sec.instructions,
              durationMinutes: sec.durationMinutes ?? null,
              marks: sec.marks,
              negativeMarking: sec.negativeMarking ?? null,
              allowSkip: sec.allowSkip,
              allowRevisit: sec.allowRevisit,
              position: sec.position,
            },
          });
          sectionIds.push(createdSec.id);
        }
      }

      if (d.questions.length > 0) {
        await tx.examQuestion.createMany({
          data: d.questions.map((q) => ({
            examId: createdExam.id,
            sectionId:
              q.sectionIndex !== null && q.sectionIndex !== undefined
                ? sectionIds[q.sectionIndex] ?? null
                : null,
            questionId: q.questionId,
            position: q.position,
            marks: q.marks,
          })),
        });
      }

      const assignRes = await assignStudentsToExamInTx(tx, createdExam.id, {
        studentIds: d.studentIds,
        targetAllStudents,
        targetDepartment,
        targetYear,
        targetSection,
      });

      if (assignRes.invalidOrInactiveIds.length > 0) {
        throw new Error(
          `INVALID_STUDENT_IDS:${assignRes.invalidOrInactiveIds.join(",")}`
        );
      }

      const examWithRelations = await tx.exam.findUnique({
        where: { id: createdExam.id },
        include: {
          sections: { orderBy: { position: "asc" } },
          examQuestions: true,
          _count: { select: { examQuestions: true, examStudents: true, attempts: true } },
        },
      });

      return { exam: examWithRelations, assignRes };
    });

    if (result.exam) {
      await dispatchExamAssignmentSideEffects({
        examId: result.exam.id,
        examTitle: result.exam.title,
        status: result.exam.status,
        senderId: auth.user!.sub,
        userIds: result.assignRes.newlyAssignedUserIds,
        reason: "EXAM_CREATED",
      });
    }

    return NextResponse.json(
      {
        exam: result.exam,
        assignedCount: result.assignRes.assignedCount,
        skippedDuplicates: result.assignRes.skippedDuplicates,
      },
      { status: 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create exam";
    if (msg.startsWith("INVALID_STUDENT_IDS:")) {
      return NextResponse.json(
        { error: `Invalid or inactive student ID(s): ${msg.slice("INVALID_STUDENT_IDS:".length)}` },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
