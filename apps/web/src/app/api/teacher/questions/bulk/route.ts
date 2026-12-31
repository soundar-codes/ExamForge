import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { createQuestionSchema, normalizeTestCaseText } from "@exam/shared";
import { requireRole } from "@/lib/auth";

export async function GET() {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const isAdmin = auth.user!.role === Role.ADMIN;
  const questions = await prisma.question.findMany({
    where: {
      deletedAt: null,
      ...(isAdmin ? {} : { OR: [{ isPublic: true }, { createdByTeacherId: auth.user!.teacherId }] }),
    },
    include: {
      testCases: { orderBy: { position: "asc" } },
      mcqOptions: { orderBy: { position: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ exportedAt: new Date().toISOString(), count: questions.length, questions });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let teacherId = auth.user!.teacherId;
  if (!teacherId && auth.user!.role === Role.ADMIN) {
    teacherId = (await prisma.teacher.findFirst())?.id;
  }
  if (!teacherId) return NextResponse.json({ error: "Teacher profile required" }, { status: 400 });

  const body = await req.json().catch(() => null);
  const list = Array.isArray(body?.questions) ? body.questions : Array.isArray(body) ? body : [];
  if (list.length === 0) {
    return NextResponse.json({ error: "No questions provided" }, { status: 400 });
  }

  const createdIds: string[] = [];
  for (const item of list) {
    const parsed = createQuestionSchema.safeParse(item);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }
    const d = parsed.data;
    const q = await prisma.question.create({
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
        isPublic: d.isPublic,
        createdByTeacherId: teacherId,
        ...(d.testCases?.length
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
        ...(d.mcqOptions?.length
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
    });
    createdIds.push(q.id);
  }

  return NextResponse.json({ imported: createdIds.length, ids: createdIds }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids)
    ? body.ids.filter((x: unknown): x is string => typeof x === "string" && x.length > 0)
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: "No question IDs provided" }, { status: 400 });
  }

  const questions = await prisma.question.findMany({
    where: { id: { in: ids } },
    include: {
      examQuestions: { include: { exam: { select: { id: true, status: true } } } },
      _count: { select: { codeSubmissions: true, answers: true } },
    },
  });

  const deletedIds: string[] = [];
  const archivedIds: string[] = [];
  const skippedLiveIds: string[] = [];
  const forbiddenIds: string[] = [];

  for (const q of questions) {
    if (auth.user!.role !== Role.ADMIN && q.createdByTeacherId !== auth.user!.teacherId) {
      forbiddenIds.push(q.id);
      continue;
    }
    if (q.examQuestions.some((eq) => eq.exam.status === "LIVE")) {
      skippedLiveIds.push(q.id);
      continue;
    }
    const hasRefs =
      q.examQuestions.length > 0 || q._count.codeSubmissions > 0 || q._count.answers > 0;
    if (hasRefs) {
      await prisma.question.update({
        where: { id: q.id },
        data: { archivedAt: new Date(), deletedAt: new Date() },
      });
      archivedIds.push(q.id);
    } else {
      await prisma.question.update({
        where: { id: q.id },
        data: { deletedAt: new Date() },
      });
      deletedIds.push(q.id);
    }
  }

  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: "QUESTION_BULK_DELETED",
      entityType: "Question",
      entityId: null,
      metadata: { deletedIds, archivedIds, skippedLiveIds, forbiddenIds },
    },
  }).catch(() => {});

  return NextResponse.json({
    ok: true,
    deleted: deletedIds.length,
    archived: archivedIds.length,
    skippedLive: skippedLiveIds.length,
    forbidden: forbiddenIds.length,
    deletedIds,
    archivedIds,
    skippedLiveIds,
    forbiddenIds,
  });
}
