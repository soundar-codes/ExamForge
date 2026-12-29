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
  const questions: ParsedQuestion[] = Array.isArray(body?.questions) ? body.questions : [];
  const examInput = body?.exam || {};
  const saveOnly = Boolean(body?.saveOnly);

  const approved = questions.filter((q) => q.approved !== false);
  if (approved.length === 0) {
    return NextResponse.json({ error: "Select and approve at least one question" }, { status: 400 });
  }

  let teacherId = auth.user!.teacherId;
  if (!teacherId) {
    const t = await prisma.teacher.findFirst({ select: { id: true } });
    if (!t) return NextResponse.json({ error: "No teacher profile found" }, { status: 400 });
    teacherId = t.id;
  }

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
    }
  }

  const startTime = examInput.startTime ? new Date(examInput.startTime) : new Date(Date.now() + 5 * 60_000);
  const durationMinutes = Math.max(5, Number(examInput.durationMinutes) || 90);
  const endTime = examInput.endTime
    ? new Date(examInput.endTime)
    : new Date(startTime.getTime() + durationMinutes * 60_000);

  if (endTime <= startTime) {
    return NextResponse.json({ error: "Exam end time must be after start time" }, { status: 400 });
  }

  const totalMarks = approved.reduce((acc, q) => acc + (Number(q.marks) || 10), 0);

  const result = await prisma.$transaction(async (tx) => {
    const qIds: string[] = [];
    for (const q of approved) {
      const created = await tx.question.create({
        data: {
          type: q.type || "CODING",
          title: q.title.trim(),
          statement: q.statement.trim(),
          constraints: q.constraints,
          ioFormat: q.ioFormat,
          difficulty: q.difficulty || "Medium",
          subject: q.subject || "Algorithms",
          topic: q.topic || "Problem Solving",
          marks: Number(q.marks) || 10,
          allowedLanguages: q.allowedLanguages?.length ? q.allowedLanguages : ["python", "java", "c", "cpp", "javascript"],
          createdByTeacherId: teacherId!,
          ...(q.testCases?.length
            ? {
                testCases: {
                  create: q.testCases.map((tc, idx) => ({
                    input: normalizeTestCaseText(tc.input || ""),
                    expectedOutput: normalizeTestCaseText(tc.expectedOutput || ""),
                    isSample: Boolean(tc.isSample),
                    isHidden: tc.isHidden !== undefined ? Boolean(tc.isHidden) : !tc.isSample,
                    source:
                      tc.groupName === "original_sample" || tc.groupName === "examforge_generated" || tc.groupName === "teacher_added"
                        ? tc.groupName
                        : tc.isSample
                        ? "original_sample"
                        : "teacher_added",
                    groupName: tc.groupName || (tc.isSample ? "sample" : "hidden"),
                    weight: Number(tc.weight) || 1,
                    explanation: tc.explanation,
                    position: idx,
                  })),
                },
              }
            : {}),
        },
        select: { id: true },
      });
      qIds.push(created.id);
    }

    if (saveOnly) {
      await tx.auditLog.create({
        data: {
          actorId: auth.user!.sub,
          action: "QUESTION_PLATFORM_IMPORTED",
          entityType: "question",
          entityId: qIds[0],
          metadata: { questionCount: qIds.length, questionIds: qIds },
        },
      });
      return { exam: null, questionCount: qIds.length, questionIds: qIds };
    }

    const exam = await tx.exam.create({
      data: {
        title: String(examInput.title || "Coding Platform Assessment").trim(),
        instructions: String(examInput.instructions || examInput.description || "Follow all exam rules.").trim(),
        examType: String(examInput.examType || "Placement Drill"),
        startTime,
        endTime,
        durationMinutes,
        status: examInput.status === "LIVE" || examInput.status === "DRAFT" ? examInput.status : "SCHEDULED",
        totalMarks,
        targetAllStudents: Boolean(examInput.targetAllStudents),
        targetDepartment: typeof examInput.targetDepartment === "string" && examInput.targetDepartment.trim() ? examInput.targetDepartment.trim() : null,
        targetYear: typeof examInput.targetYear === "number" && Number.isInteger(examInput.targetYear) ? examInput.targetYear : null,
        targetSection: typeof examInput.targetSection === "string" && examInput.targetSection.trim() ? examInput.targetSection.trim() : null,
        createdByTeacherId: teacherId!,
        examQuestions: {
          create: qIds.map((qid, idx) => ({
            questionId: qid,
            position: idx,
            marks: Number(approved[idx].marks) || 10,
          })),
        },
      },
      include: { _count: { select: { examQuestions: true } } },
    });

    await tx.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "EXAM_PLATFORM_IMPORTED",
        entityType: "exam",
        entityId: exam.id,
        metadata: { questionCount: qIds.length, examsCreated: 1 },
      },
    });

    const assignRes = await assignStudentsToExamInTx(tx, exam.id, {
      studentIds: Array.isArray(examInput.studentIds) ? examInput.studentIds : undefined,
      targetAllStudents: Boolean(examInput.targetAllStudents),
      targetDepartment: typeof examInput.targetDepartment === "string" ? examInput.targetDepartment : null,
      targetYear: typeof examInput.targetYear === "number" ? examInput.targetYear : null,
      targetSection: typeof examInput.targetSection === "string" ? examInput.targetSection : null,
    });

    return { exam, questionCount: qIds.length, questionIds: qIds, assignRes };
  });

  if (result.exam && result.assignRes) {
    await dispatchExamAssignmentSideEffects({
      examId: result.exam.id,
      examTitle: result.exam.title,
      status: result.exam.status,
      senderId: auth.user!.sub,
      userIds: result.assignRes.newlyAssignedUserIds,
      reason: "EXAM_PLATFORM_IMPORTED",
    });
  }

  return NextResponse.json({
    ok: true,
    questionsAdded: result.questionCount,
    questionIds: result.questionIds,
    examsCreated: result.exam ? 1 : 0,
    assignedCount: result.assignRes?.assignedCount ?? 0,
    exam: result.exam,
  });
}
