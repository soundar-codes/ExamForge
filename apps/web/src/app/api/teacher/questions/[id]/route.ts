import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { normalizeTestCaseText, testCaseInputSchema } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const patchQuestionSchema = z.object({
  title: z.string().min(3).max(200).optional(),
  statement: z.string().min(5).optional(),
  subject: z.string().optional(),
  topic: z.string().optional(),
  difficulty: z.enum(["Easy", "Medium", "Hard"]).optional(),
  marks: z.number().positive().optional(),
  partialScoring: z.boolean().optional(),
  archived: z.boolean().optional(),
  restore: z.boolean().optional(),
  contentBlocks: z.unknown().optional(),
  diagramConfig: z.record(z.unknown()).optional(),
  hintConfig: z.record(z.unknown()).optional(),
  executionMode: z.enum(["FUNCTION", "STDIO"]).optional(),
  functionName: z.string().min(1).max(100).optional().nullable(),
  parametersJson: z.array(z.record(z.unknown())).optional(),
  returnType: z.string().min(1).max(40).optional(),
  dataStructures: z.array(z.string()).optional(),
  comparisonMode: z.string().min(1).max(40).optional(),
  testCases: z.array(testCaseInputSchema).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const q = await prisma.question.findUnique({
    where: { id },
    include: { examQuestions: { include: { exam: { select: { status: true } } } } },
  });
  if (!q) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (auth.user!.role !== Role.ADMIN && q.createdByTeacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;

  // Support restoring soft-deleted / archived questions
  if (d.restore === true) {
    const restored = await prisma.question.update({
      where: { id },
      data: { deletedAt: null, archivedAt: null },
      include: { testCases: { orderBy: { position: "asc" } }, mcqOptions: true },
    });
    await prisma.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "QUESTION_RESTORED",
        entityType: "Question",
        entityId: id,
        metadata: { title: q.title },
      },
    }).catch(() => {});
    return NextResponse.json({ question: restored, restored: true });
  }

  if (q.deletedAt) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const isOnlyArchiveToggle =
    d.archived !== undefined &&
    d.title === undefined &&
    d.statement === undefined &&
    d.testCases === undefined;

  if (!isOnlyArchiveToggle && q.examQuestions.some((eq) => eq.exam.status === "LIVE")) {
    return NextResponse.json({ error: "Cannot edit question used in a live exam" }, { status: 409 });
  }

  if (d.testCases) {
    if (q.type === "CODING") {
      const sampleCount = d.testCases.filter((t) => t.isSample).length;
      const hiddenCount = d.testCases.filter((t) => t.isHidden).length;
      if (sampleCount < 1 || hiddenCount < 5) {
        return NextResponse.json(
          { error: "Coding questions require at least 1 sample and 5 hidden test cases." },
          { status: 400 }
        );
      }
    } else if (q.type === "SQL" && d.testCases.length < 1) {
      return NextResponse.json(
        { error: "SQL questions require at least 1 valid test case." },
        { status: 400 }
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (d.testCases) {
      await tx.testCase.deleteMany({ where: { questionId: id } });
      await tx.testCase.createMany({
        data: d.testCases.map((tc, idx) => ({
          questionId: id,
          input: normalizeTestCaseText(tc.input),
          expectedOutput: normalizeTestCaseText(tc.expectedOutput),
          isSample: tc.isSample,
          isHidden: tc.isHidden,
          groupName: tc.groupName,
          weight: tc.weight,
          explanation: tc.explanation,
          position: idx,
        })),
      });
    }

    return tx.question.update({
      where: { id },
      data: {
        ...(d.title !== undefined ? { title: d.title } : {}),
        ...(d.statement !== undefined ? { statement: d.statement } : {}),
        ...(d.subject !== undefined ? { subject: d.subject } : {}),
        ...(d.topic !== undefined ? { topic: d.topic } : {}),
        ...(d.difficulty !== undefined ? { difficulty: d.difficulty } : {}),
        ...(d.marks !== undefined ? { marks: d.marks } : {}),
        ...(d.partialScoring !== undefined ? { partialScoring: d.partialScoring } : {}),
        ...(d.archived !== undefined ? { archivedAt: d.archived ? new Date() : null } : {}),
        ...(d.contentBlocks !== undefined ? { contentBlocks: d.contentBlocks as never } : {}),
        ...(d.diagramConfig !== undefined ? { diagramConfig: d.diagramConfig as never } : {}),
        ...(d.hintConfig !== undefined ? { hintConfig: d.hintConfig as never } : {}),
        ...(d.executionMode !== undefined ? { executionMode: d.executionMode } : {}),
        ...(d.functionName !== undefined ? { functionName: d.functionName } : {}),
        ...(d.parametersJson !== undefined ? { parametersJson: d.parametersJson as never } : {}),
        ...(d.returnType !== undefined ? { returnType: d.returnType } : {}),
        ...(d.dataStructures !== undefined ? { dataStructures: d.dataStructures } : {}),
        ...(d.comparisonMode !== undefined ? { comparisonMode: d.comparisonMode } : {}),
      },
      include: { testCases: { orderBy: { position: "asc" } }, mcqOptions: true },
    });
  });

  return NextResponse.json({ question: updated });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const orig = await prisma.question.findUnique({
    where: { id },
    include: { testCases: true, mcqOptions: true, codeTemplates: true },
  });

  if (!orig || orig.deletedAt) {
    return NextResponse.json({ error: "Question not found" }, { status: 404 });
  }
  if (
    auth.user!.role !== Role.ADMIN &&
    !orig.isPublic &&
    orig.createdByTeacherId !== auth.user!.teacherId
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let teacherId = auth.user!.teacherId;
  if (!teacherId) {
    const first = await prisma.teacher.findFirst();
    teacherId = first?.id;
  }
  if (!teacherId) return NextResponse.json({ error: "Teacher required" }, { status: 400 });

  const cloned = await prisma.question.create({
    data: {
      type: orig.type,
      title: `${orig.title} (Copy)`,
      statement: orig.statement,
      constraints: orig.constraints,
      ioFormat: orig.ioFormat,
      difficulty: orig.difficulty,
      topic: orig.topic,
      tags: orig.tags,
      marks: orig.marks,
      negativeMarks: orig.negativeMarks,
      timeLimitMs: orig.timeLimitMs,
      memoryLimitMb: orig.memoryLimitMb,
      allowedLanguages: orig.allowedLanguages,
      checkerMode: orig.checkerMode,
      floatTolerance: orig.floatTolerance,
      shuffleOptions: orig.shuffleOptions,
      referenceSolution: orig.referenceSolution,
      referenceLanguage: orig.referenceLanguage,
      functionName: orig.functionName,
      expectedShortAnswer: orig.expectedShortAnswer,
      isPublic: false,
      createdByTeacherId: teacherId,
      testCases: {
        create: orig.testCases.map((tc) => ({
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          isSample: tc.isSample,
          isHidden: tc.isHidden,
          weight: tc.weight,
          explanation: tc.explanation,
          position: tc.position,
        })),
      },
      mcqOptions: {
        create: orig.mcqOptions.map((o) => ({
          label: o.label,
          isCorrect: o.isCorrect,
          position: o.position,
        })),
      },
    },
  });

  return NextResponse.json({ question: cloned }, { status: 201 });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const q = await prisma.question.findUnique({
    where: { id },
    include: {
      examQuestions: { include: { exam: { select: { id: true, status: true } } } },
      _count: { select: { codeSubmissions: true, answers: true } },
    },
  });
  if (!q) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (auth.user!.role !== Role.ADMIN && q.createdByTeacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const inLiveExam = q.examQuestions.some((eq) => eq.exam.status === "LIVE");
  if (inLiveExam) {
    return NextResponse.json({ error: "Cannot delete question used in a live exam" }, { status: 409 });
  }

  const hasHistoricalRefs =
    q.examQuestions.length > 0 || q._count.codeSubmissions > 0 || q._count.answers > 0;

  if (hasHistoricalRefs) {
    // Archive / soft-delete to preserve snapshots, hidden tests, submissions, marks & reports
    await prisma.question.update({
      where: { id },
      data: { archivedAt: new Date(), deletedAt: new Date() },
    });
    await prisma.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "QUESTION_ARCHIVED",
        entityType: "Question",
        entityId: id,
        metadata: { title: q.title, examCount: q.examQuestions.length },
      },
    }).catch(() => {});
    return NextResponse.json({
      ok: true,
      mode: "archived",
      message: "Question is referenced by existing exams and was safely archived to preserve historical records.",
    });
  }

  // Unused question: soft-delete cleanly (restorable) and log audit entry
  await prisma.question.update({ where: { id }, data: { deletedAt: new Date() } });
  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: "QUESTION_DELETED",
      entityType: "Question",
      entityId: id,
      metadata: { title: q.title },
    },
  }).catch(() => {});
  return NextResponse.json({ ok: true, mode: "deleted", message: "Question deleted successfully." });
}
