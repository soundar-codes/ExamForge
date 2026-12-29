import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { normalizeTestCaseText, type GeneratedTestCase } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { assignStudentsToExamInTx, dispatchExamAssignmentSideEffects } from "@/lib/exam-eligibility";

export async function POST(req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { jobId } = await params;
  const job = await prisma.platformImportJob.findUnique({
    where: { id: jobId },
    include: { items: { orderBy: { position: "asc" } } },
  });
  if (!job) return NextResponse.json({ error: "Import job not found" }, { status: 404 });
  if (auth.user!.role === Role.TEACHER && job.teacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const saveOnly = Boolean(body?.saveOnly);
  const selectedIds: string[] | undefined = Array.isArray(body?.itemIds) ? body.itemIds : undefined;
  const edits: Record<string, { title?: string; statement?: string; testCases?: GeneratedTestCase[]; marks?: number }> =
    body?.itemEdits || {};
  const examInput = body?.exam || {};

  const candidates = job.items.filter((it) => (selectedIds ? selectedIds.includes(it.id) : it.approved));
  if (candidates.length === 0) {
    return NextResponse.json({ error: "Select at least one approved question" }, { status: 400 });
  }

  const savedQuestionIds: string[] = [];
  const skipped: { id: string; title: string; reason: string }[] = [];

  const result = await prisma.$transaction(async (tx) => {
    for (const item of candidates) {
      const ov = edits[item.id] || {};
      const title = (ov.title ?? item.title ?? "").trim();
      const statement = (ov.statement ?? item.statement ?? "").trim();
      const rawCases = Array.isArray(ov.testCases)
        ? ov.testCases
        : ((item.testCasesJson as unknown as GeneratedTestCase[]) || []);

      if (title.length < 3 || statement.length < 5) {
        skipped.push({ id: item.id, title: title || item.url, reason: "Missing valid title or statement" });
        continue;
      }

      const samples = rawCases.filter((t) => t.isSample).length;
      const hidden = rawCases.filter((t) => t.isHidden).length;
      if (samples < 1 || hidden < 5) {
        skipped.push({
          id: item.id,
          title,
          reason: `Requires >= 1 sample and >= 5 hidden test cases (has ${samples} sample, ${hidden} hidden)`,
        });
        continue;
      }

      // Reuse already-saved question from this item (idempotent, no duplicates)
      if (item.savedQuestionId) {
        savedQuestionIds.push(item.savedQuestionId);
        continue;
      }

      // Deduplicate by teacher + exact title
      const existingQ = await tx.question.findFirst({
        where: { createdByTeacherId: job.teacherId, title, deletedAt: null },
        select: { id: true },
      });
      if (existingQ) {
        await tx.platformImportItem.update({ where: { id: item.id }, data: { savedQuestionId: existingQ.id, approved: true } });
        savedQuestionIds.push(existingQ.id);
        continue;
      }

      const createdQ = await tx.question.create({
        data: {
          type: "CODING",
          title,
          statement,
          constraints: item.constraints,
          ioFormat: item.ioFormat,
          difficulty: item.difficulty === "Easy" || item.difficulty === "Hard" ? item.difficulty : "Medium",
          subject: item.subject || "Algorithms",
          topic: item.topic || "Problem Solving",
          marks: Number(ov.marks) || 10,
          allowedLanguages: ["python", "java", "c", "cpp", "javascript"],
          createdByTeacherId: job.teacherId,
          testCases: {
            create: rawCases.map((tc, idx) => ({
              input: normalizeTestCaseText(tc.input || ""),
              expectedOutput: normalizeTestCaseText(tc.expectedOutput || ""),
              isSample: Boolean(tc.isSample),
              isHidden: tc.isHidden !== undefined ? Boolean(tc.isHidden) : !tc.isSample,
              source:
                tc.source === "original_sample" || tc.source === "examforge_generated" || tc.source === "teacher_added"
                  ? tc.source
                  : tc.isSample
                  ? "original_sample"
                  : "teacher_added",
              groupName: tc.groupName || (tc.isSample ? "original_sample" : "teacher_added"),
              weight: Number(tc.weight) || 1,
              explanation: tc.explanation,
              position: idx,
            })),
          },
        },
        select: { id: true },
      });

      await tx.platformImportItem.update({
        where: { id: item.id },
        data: { savedQuestionId: createdQ.id, approved: true },
      });
      savedQuestionIds.push(createdQ.id);
    }

    if (savedQuestionIds.length === 0) {
      return { exam: null, savedCount: 0 };
    }

    if (saveOnly) {
      await tx.auditLog.create({
        data: {
          actorId: auth.user!.sub,
          action: "BULK_PLATFORM_QUESTIONS_SAVED",
          entityType: "platform_import_job",
          entityId: job.id,
          metadata: { savedCount: savedQuestionIds.length, skippedCount: skipped.length },
        },
      });
      return { exam: null, savedCount: savedQuestionIds.length };
    }

    // Create ONE Exam containing all saved questions in order
    if (job.createdExamId) {
      const existingExam = await tx.exam.findUnique({
        where: { id: job.createdExamId },
        include: { _count: { select: { examQuestions: true } } },
      });
      if (existingExam) {
        return { exam: existingExam, savedCount: savedQuestionIds.length, alreadyCreated: true };
      }
    }

    const startTime = examInput.startTime ? new Date(examInput.startTime) : new Date();
    const durationMinutes = Math.max(5, Number(examInput.durationMinutes) || 90);
    const endTime = examInput.endTime
      ? new Date(examInput.endTime)
      : new Date(startTime.getTime() + 7 * 24 * 3600_000);

    const totalMarks = savedQuestionIds.length * 10;
    const exam = await tx.exam.create({
      data: {
        title: String(examInput.title || "Bulk Coding Assessment").trim(),
        instructions: String(examInput.instructions || "Follow all exam rules.").trim(),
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
        createdByTeacherId: job.teacherId,
        examQuestions: {
          create: savedQuestionIds.map((qid, idx) => ({
            questionId: qid,
            position: idx,
            marks: 10,
          })),
        },
      },
      include: { _count: { select: { examQuestions: true } } },
    });

    await tx.platformImportJob.update({
      where: { id: job.id },
      data: { createdExamId: exam.id },
    });

    await tx.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "BULK_PLATFORM_EXAM_CREATED",
        entityType: "exam",
        entityId: exam.id,
        metadata: { jobId: job.id, questionCount: savedQuestionIds.length, examsCreated: 1 },
      },
    });

    const assignRes = await assignStudentsToExamInTx(tx, exam.id, {
      studentIds: Array.isArray(examInput.studentIds) ? examInput.studentIds : undefined,
      targetAllStudents: Boolean(examInput.targetAllStudents),
      targetDepartment: typeof examInput.targetDepartment === "string" ? examInput.targetDepartment : null,
      targetYear: typeof examInput.targetYear === "number" ? examInput.targetYear : null,
      targetSection: typeof examInput.targetSection === "string" ? examInput.targetSection : null,
    });

    return { exam, savedCount: savedQuestionIds.length, assignRes };
  });

  if (result.savedCount === 0) {
    return NextResponse.json(
      { error: "No selected questions met validation requirements.", skipped },
      { status: 400 }
    );
  }

  if (result.exam && result.assignRes) {
    await dispatchExamAssignmentSideEffects({
      examId: result.exam.id,
      examTitle: result.exam.title,
      status: result.exam.status,
      senderId: auth.user!.sub,
      userIds: result.assignRes.newlyAssignedUserIds,
      reason: "BULK_PLATFORM_EXAM_CREATED",
    });
  }

  return NextResponse.json({
    ok: true,
    savedCount: result.savedCount,
    skipped,
    examsCreated: result.exam ? 1 : 0,
    assignedCount: result.assignRes?.assignedCount ?? 0,
    exam: result.exam,
    questionIds: savedQuestionIds,
  });
}
