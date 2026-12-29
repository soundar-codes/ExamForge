import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { createQuestionSchema, normalizeTestCaseText } from "@exam/shared";
import { requireRole } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const search = req.nextUrl.searchParams.get("q")?.trim() || "";
  const type = req.nextUrl.searchParams.get("type") || "";
  const difficulty = req.nextUrl.searchParams.get("difficulty") || "";
  const subject = req.nextUrl.searchParams.get("subject")?.trim() || "";
  const topic = req.nextUrl.searchParams.get("topic")?.trim() || "";
  const language = req.nextUrl.searchParams.get("language")?.trim() || "";
  const tag = req.nextUrl.searchParams.get("tag")?.trim() || "";
  const includeArchived = req.nextUrl.searchParams.get("includeArchived") === "true";

  const isAdmin = auth.user!.role === Role.ADMIN;
  const teacherId = auth.user!.teacherId;

  const questions = await prisma.question.findMany({
    where: {
      deletedAt: null,
      ...(includeArchived ? {} : { archivedAt: null }),
      ...(isAdmin ? {} : { OR: [{ isPublic: true }, { createdByTeacherId: teacherId }] }),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { statement: { contains: search, mode: "insensitive" } },
              { topic: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(type ? { type: type as never } : {}),
      ...(difficulty ? { difficulty: difficulty as never } : {}),
      ...(subject ? { subject: { contains: subject, mode: "insensitive" } } : {}),
      ...(topic ? { topic: { contains: topic, mode: "insensitive" } } : {}),
      ...(language ? { allowedLanguages: { has: language } } : {}),
      ...(tag ? { tags: { has: tag } } : {}),
    },
    include: {
      mcqOptions: { orderBy: { position: "asc" } },
      testCases: { orderBy: { position: "asc" } },
      createdBy: { include: { user: { select: { fullName: true } } } },
      _count: { select: { examQuestions: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({
    questions: questions.map((q) => {
      const hiddenCount = q.testCases.filter((t) => t.isHidden).length;
      return {
        ...q,
        hiddenCount,
        needsMoreHiddenTests: q.type === "CODING" && hiddenCount < 5,
      };
    }),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let teacherId = auth.user!.teacherId;
  if (!teacherId && auth.user!.role === Role.ADMIN) {
    const firstTeacher = await prisma.teacher.findFirst();
    teacherId = firstTeacher?.id;
  }
  if (!teacherId) {
    return NextResponse.json({ error: "Teacher profile required" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;

  if (d.type === "CODING") {
    const cases = d.testCases ?? [];
    const sampleCount = cases.filter((c) => c.isSample).length;
    const hiddenCount = cases.filter((c) => c.isHidden).length;
    if (sampleCount < 1 || hiddenCount < 5) {
      return NextResponse.json(
        { error: "Coding questions require at least 1 sample and 5 hidden test cases." },
        { status: 400 }
      );
    }

    const seenInputs = new Set<string>();
    for (const tc of cases) {
      const normIn = normalizeTestCaseText(tc.input);
      if (seenInputs.has(normIn)) {
        return NextResponse.json(
          { error: "Duplicate test case inputs are not allowed." },
          { status: 400 }
        );
      }
      seenInputs.add(normIn);
    }
  } else if (d.type === "SQL") {
    const cases = d.testCases ?? [];
    if (cases.length < 1) {
      return NextResponse.json(
        { error: "SQL questions require at least 1 valid test case." },
        { status: 400 }
      );
    }
  }

  const question = await prisma.question.create({
    data: {
      type: d.type,
      title: d.title,
      statement: d.statement,
      constraints: d.constraints,
      ioFormat: d.ioFormat,
      difficulty: d.difficulty,
      subject: d.subject,
      topic: d.topic,
      tags: d.tags,
      marks: d.marks,
      negativeMarks: d.negativeMarks,
      partialScoring: d.partialScoring,
      timeLimitMs: d.timeLimitMs,
      memoryLimitMb: d.memoryLimitMb,
      allowedLanguages: d.allowedLanguages,
      checkerMode: d.checkerMode,
      floatTolerance: d.floatTolerance,
      customCheckerConfig: d.customCheckerConfig ?? undefined,
      shuffleOptions: d.shuffleOptions,
      referenceSolution: d.referenceSolution,
      referenceLanguage: d.referenceLanguage,
      functionName: d.functionName,
      expectedShortAnswer: d.expectedShortAnswer,
      sqlDialect: d.sqlDialect,
      sqlSchema: d.sqlSchema,
      sqlSeedData: d.sqlSeedData,
      sqlOrderSensitive: d.sqlOrderSensitive,
      isPublic: d.isPublic,
      createdByTeacherId: teacherId,
      ...(d.testCases && d.testCases.length > 0
        ? {
            testCases: {
              create: d.testCases.map((tc, idx) => ({
                input: normalizeTestCaseText(tc.input),
                expectedOutput: normalizeTestCaseText(tc.expectedOutput),
                isSample: tc.isSample,
                isHidden: tc.isHidden,
                groupName: tc.groupName,
                weight: tc.weight,
                explanation: tc.explanation,
                position: idx,
              })),
            },
          }
        : {}),
      ...(d.mcqOptions && d.mcqOptions.length > 0
        ? {
            mcqOptions: {
              create: d.mcqOptions.map((o, idx) => ({
                label: o.label,
                isCorrect: o.isCorrect,
                position: idx,
              })),
            },
          }
        : {}),
    },
    include: { testCases: true, mcqOptions: true },
  });

  return NextResponse.json({ question }, { status: 201 });
}
