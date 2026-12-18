import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { createExamSchema } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { enrollTargetedStudentsForExam } from "@/lib/exam-eligibility";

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
  if (d.questions.length > 0) {
    const qIds = d.questions.map((q) => q.questionId);
    const dbQuestions = await prisma.question.findMany({
      where: { id: { in: qIds }, deletedAt: null },
      select: { id: true, type: true, title: true },
    });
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

  const exam = await prisma.$transaction(async (tx) => {
    const targetDepartment = typeof body?.targetDepartment === "string" && body.targetDepartment.trim() ? body.targetDepartment.trim() : null;
    const targetYear = typeof body?.targetYear === "number" && Number.isInteger(body.targetYear) ? body.targetYear : null;
    const targetSection = typeof body?.targetSection === "string" && body.targetSection.trim() ? body.targetSection.trim() : null;
    const targetAllStudents = Boolean(body?.targetAllStudents);

    const createdExam = await tx.exam.create({
      data: {
        title: d.title,
        examType: d.examType,
        examMode: d.examMode,
        instructions: d.instructions,
        startTime: new Date(d.startTime),
        endTime: new Date(d.endTime),
        durationMinutes: d.durationMinutes,
        status:
          body?.status === "SCHEDULED" || body?.status === "DRAFT" || body?.status === "LIVE"
            ? body.status
            : "LIVE",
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
        createdByTeacherId: teacherId,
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

    return tx.exam.findUnique({
      where: { id: createdExam.id },
      include: { sections: { orderBy: { position: "asc" } }, examQuestions: true },
    });
  });

  if (exam) {
    await enrollTargetedStudentsForExam(exam.id).catch(() => 0);
  }

  return NextResponse.json({ exam }, { status: 201 });
}
