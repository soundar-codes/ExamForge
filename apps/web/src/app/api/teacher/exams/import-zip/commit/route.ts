import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { normalizeTestCaseText } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { assignStudentsToExamInTx, dispatchExamAssignmentSideEffects } from "@/lib/exam-eligibility";
import type { ParsedQuestion } from "@/lib/question-parser";

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const batchId = typeof body?.batchId === "string" ? body.batchId : "";
  const questions: ParsedQuestion[] = Array.isArray(body?.questions) ? body.questions : [];
  const examInput = body?.exam || {};

  if (!batchId || questions.length === 0) {
    return NextResponse.json({ error: "batchId and questions are required" }, { status: 400 });
  }

  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) return NextResponse.json({ error: "Import batch not found" }, { status: 404 });
  if (auth.user!.role === Role.TEACHER && batch.teacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (batch.status === "COMMITTED") {
    return NextResponse.json(
      { error: "ZIP import batch already committed (duplicate exam creation prevented)." },
      { status: 409 }
    );
  }

  const approved = questions.filter((q) => q.approved !== false);
  if (approved.length === 0) {
    return NextResponse.json({ error: "At least one approved question is required" }, { status: 400 });
  }

  // Validate all approved questions up front before starting transaction
  for (let i = 0; i < approved.length; i++) {
    const q = approved[i];
    if (!q.title || q.title.trim().length < 3) {
      return NextResponse.json({ error: `Question ${i + 1}: title too short` }, { status: 400 });
    }
    if (!q.statement || q.statement.trim().length < 5) {
      return NextResponse.json({ error: `Question ${i + 1} (${q.title}): statement too short` }, { status: 400 });
    }
    if (q.type === "CODING") {
      const samples = (q.testCases || []).filter((t) => t.isSample).length;
      const hidden = (q.testCases || []).filter((t) => t.isHidden).length;
      if (samples < 1 || hidden < 5) {
        return NextResponse.json(
          {
            error: `Question ${i + 1} (${q.title}): Coding requires at least 1 sample and 5 hidden test cases (has ${samples} sample, ${hidden} hidden).`,
          },
          { status: 400 }
        );
      }
    } else if (q.type === "SQL") {
      if (!q.testCases || q.testCases.length < 1) {
        return NextResponse.json({ error: `Question ${i + 1} (${q.title}): SQL requires at least 1 test case.` }, { status: 400 });
      }
    } else if (q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI") {
      if (!q.mcqOptions || q.mcqOptions.length < 2) {
        return NextResponse.json({ error: `Question ${i + 1} (${q.title}): MCQ requires at least 2 options.` }, { status: 400 });
      }
    }
  }

  const startTime = examInput.startTime ? new Date(examInput.startTime) : new Date(Date.now() + 5 * 60_000);
  const durationMinutes = Math.max(5, Number(examInput.durationMinutes) || 60);
  const endTime = examInput.endTime
    ? new Date(examInput.endTime)
    : new Date(startTime.getTime() + durationMinutes * 60_000);

  if (endTime <= startTime) {
    return NextResponse.json({ error: "Exam end time must be after start time" }, { status: 400 });
  }

  const totalMarks = approved.reduce((acc, q) => acc + (Number(q.marks) || 10), 0);
  const status = examInput.status === "LIVE" || examInput.status === "DRAFT" || examInput.status === "SCHEDULED"
    ? examInput.status
    : "SCHEDULED";

  const result = await prisma.$transaction(async (tx) => {
    const createdQuestionIds: string[] = [];
    for (let i = 0; i < approved.length; i++) {
      const q = approved[i];
      const createdQ = await tx.question.create({
        data: {
          type: q.type,
          title: q.title.trim(),
          statement: q.statement.trim(),
          constraints: q.constraints,
          ioFormat: q.ioFormat,
          difficulty: q.difficulty || "Medium",
          subject: q.subject || examInput.subject || "Computer Science",
          topic: q.topic || "General",
          marks: Number(q.marks) || 10,
          allowedLanguages:
            q.type === "SQL"
              ? ["sql"]
              : q.allowedLanguages?.length
              ? q.allowedLanguages
              : ["python", "java", "c", "cpp", "javascript"],
          sqlDialect: q.sqlDialect,
          sqlSchema: q.sqlSchema,
          sqlSeedData: q.sqlSeedData,
          sqlOrderSensitive: Boolean(q.sqlOrderSensitive),
          createdByTeacherId: batch.teacherId,
          ...(q.testCases?.length
            ? {
                testCases: {
                  create: q.testCases.map((tc, idx) => ({
                    input: normalizeTestCaseText(tc.input || ""),
                    expectedOutput: normalizeTestCaseText(tc.expectedOutput || ""),
                    isSample: Boolean(tc.isSample),
                    isHidden: tc.isHidden !== undefined ? Boolean(tc.isHidden) : !tc.isSample,
                    groupName: tc.groupName || (tc.isSample ? "sample" : "hidden"),
                    weight: Number(tc.weight) || 1,
                    position: idx,
                  })),
                },
              }
            : {}),
          ...(q.mcqOptions?.length
            ? {
                mcqOptions: {
                  create: q.mcqOptions.map((o, idx) => ({
                    label: o.label,
                    isCorrect: Boolean(o.isCorrect),
                    position: idx,
                  })),
                },
              }
            : {}),
        },
        select: { id: true },
      });
      createdQuestionIds.push(createdQ.id);
    }

    // Create ONE Exam containing all approved questions in order
    const createdExam = await tx.exam.create({
      data: {
        title: String(examInput.title || "Imported ZIP Assessment").trim(),
        instructions: String(examInput.instructions || examInput.description || "Follow all exam rules.").trim(),
        examType: String(examInput.examType || "Weekly Quiz"),
        startTime,
        endTime,
        durationMinutes,
        status,
        passPercentage: Math.min(100, Math.max(0, Number(examInput.passPercentage) || 40)),
        maxViolations: Math.max(1, Number(examInput.maxViolations) || 5),
        totalMarks,
        targetAllStudents: Boolean(examInput.targetAllStudents),
        targetDepartment: typeof examInput.targetDepartment === "string" && examInput.targetDepartment.trim() ? examInput.targetDepartment.trim() : null,
        targetYear: typeof examInput.targetYear === "number" && Number.isInteger(examInput.targetYear) ? examInput.targetYear : null,
        targetSection: typeof examInput.targetSection === "string" && examInput.targetSection.trim() ? examInput.targetSection.trim() : null,
        proctoringConfig: {
          requireCamera: examInput.requireCamera !== false,
          requireFullscreen: true,
          disableCopyPaste: true,
        },
        createdByTeacherId: batch.teacherId,
        examQuestions: {
          create: createdQuestionIds.map((qid, idx) => ({
            questionId: qid,
            position: idx,
            marks: Number(approved[idx].marks) || 10,
          })),
        },
      },
      include: {
        _count: { select: { examQuestions: true } },
      },
    });

    await tx.importBatch.update({
      where: { id: batch.id },
      data: {
        status: "COMMITTED",
        createdCount: createdQuestionIds.length,
        failedCount: 0,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "EXAM_ZIP_IMPORTED",
        entityType: "exam",
        entityId: createdExam.id,
        metadata: {
          batchId: batch.id,
          questionsFound: batch.totalFound,
          questionsApproved: approved.length,
          questionsAdded: createdQuestionIds.length,
          examsCreated: 1,
        },
      },
    });

    const assignRes = await assignStudentsToExamInTx(tx, createdExam.id, {
      studentIds: Array.isArray(examInput.studentIds) ? examInput.studentIds : undefined,
      targetAllStudents: Boolean(examInput.targetAllStudents),
      targetDepartment: typeof examInput.targetDepartment === "string" ? examInput.targetDepartment : null,
      targetYear: typeof examInput.targetYear === "number" ? examInput.targetYear : null,
      targetSection: typeof examInput.targetSection === "string" ? examInput.targetSection : null,
    });

    return { createdExam, createdQuestionIds, assignRes };
  });

  await dispatchExamAssignmentSideEffects({
    examId: result.createdExam.id,
    examTitle: result.createdExam.title,
    status: result.createdExam.status,
    senderId: auth.user!.sub,
    userIds: result.assignRes.newlyAssignedUserIds,
    reason: "EXAM_ZIP_IMPORTED",
  });

  return NextResponse.json({
    ok: true,
    questionsFound: batch.totalFound,
    questionsApproved: approved.length,
    questionsAdded: result.createdQuestionIds.length,
    examsCreated: 1,
    assignedCount: result.assignRes.assignedCount,
    exam: result.createdExam,
  });
}
