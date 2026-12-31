import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { notifyEnrolledStudents } from "@/lib/notifications";
import { computeCheatingRiskScore, correlateFocusWithSubmissions } from "@/lib/risk";
import { computeCanonicalAttemptGrades, computeDynamicExamMaxMarks } from "@/lib/canonical-grading";
import { z } from "zod";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      snapshot: true,
      examQuestions: {
        orderBy: { position: "asc" },
        include: {
          question: {
            select: {
              id: true,
              title: true,
              statement: true,
              type: true,
              topic: true,
              difficulty: true,
              mcqOptions: { orderBy: { position: "asc" }, select: { id: true, label: true, isCorrect: true } },
              _count: { select: { testCases: { where: { isHidden: true } } } },
            },
          },
        },
      },
    },
  });
  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });
  if (auth.user!.role === Role.TEACHER && exam.createdByTeacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const attempts = await prisma.attempt.findMany({
    where: { examId },
    include: {
      student: { include: { user: { select: { fullName: true, email: true } } } },
      answers: true,
      proctorEvents: { orderBy: { occurredAt: "asc" } },
      proctorSnapshots: { orderBy: { capturedAt: "desc" }, take: 5 },
      codeSubmissions: {
        orderBy: { submittedAt: "desc" },
        include: {
          caseResults: {
            select: {
              verdict: true,
              actualOutput: true,
              runtimeMs: true,
              testCase: {
                select: {
                  id: true,
                  position: true,
                  input: true,
                  expectedOutput: true,
                  isHidden: true,
                  isSample: true,
                },
              },
            },
          },
        },
      },
      evaluationJobs: {
        select: {
          questionId: true,
          submissionId: true,
          status: true,
          hiddenEvaluations: {
            select: {
              testCaseId: true,
              status: true,
              expectedOutput: true,
              actualOrPredictedOutput: true,
              marksAwarded: true,
              maxMarks: true,
              explanation: true,
              testCase: { select: { position: true, input: true } },
            },
          },
        },
      },
    },
    orderBy: [{ totalScore: "desc" }, { submittedAt: "asc" }],
  });

  const { dynamicTotalMarks } = computeDynamicExamMaxMarks(exam.examQuestions, exam.snapshot);

  // Compute live risk scores (kept strictly separate from academic marks)
  const enrichedAttempts = attempts.map((a) => {
    const canonical = computeCanonicalAttemptGrades({
      examQuestions: exam.examQuestions,
      codeSubmissions: a.codeSubmissions,
      answers: a.answers,
      evaluationJobs: a.evaluationJobs,
      snapshot: exam.snapshot,
    });

    const timeTakenSec = a.submittedAt
      ? Math.max(1, Math.floor((a.submittedAt.getTime() - a.startedAt.getTime()) / 1000))
      : exam.durationMinutes * 60;
    const { riskScore, riskBand } = computeCheatingRiskScore({
      events: a.proctorEvents,
      totalScore: canonical.finalScore,
      totalMarks: dynamicTotalMarks,
      timeTakenSec,
      durationSec: exam.durationMinutes * 60,
    });
    const focusCorrelations = correlateFocusWithSubmissions(a.proctorEvents, a.codeSubmissions, 60);

    const codingSummary = {
      questionCount: canonical.codingQuestionCount,
      passedHidden: canonical.passedHiddenTotal,
      totalHidden: canonical.requiredHiddenTotal,
      totalCodingMarks: canonical.totalCodingMarks,
      maxCodingMarks: canonical.maxCodingMarks,
      evaluationStatus: canonical.evaluationStatus,
      breakdown: canonical.breakdown,
    };

    const questionsSubmitted = exam.examQuestions.filter((eq) => {
      if (eq.question.type === "CODING" || eq.question.type === "SQL") {
        return a.codeSubmissions.some((s) => s.questionId === eq.questionId);
      }
      const ans = a.answers.find((x) => x.questionId === eq.questionId);
      return Boolean(ans && (ans.answered || (ans.textAnswer && ans.textAnswer.trim()) || ans.selectedOptionIds.length > 0));
    }).length;
    const questionsFullySolved = exam.examQuestions.filter((eq) => {
      if (eq.question.type === "CODING") {
        const cb = canonical.breakdown.find((b) => b.questionId === eq.questionId);
        return Boolean(cb && cb.totalHidden > 0 && cb.passedHidden === cb.totalHidden);
      }
      return Boolean(a.answers.find((x) => x.questionId === eq.questionId)?.isCorrect);
    }).length;
    const hasBlocked =
      canonical.breakdown.some((b) => b.status === "Evaluation Blocked") ||
      a.evaluationJobs.some((j) => j.status === "FAILED" || j.status === "QUOTA_PAUSED");
    const normalizedEvalStatus = hasBlocked
      ? "Evaluation Blocked"
      : canonical.evaluationStatus === "Evaluation Pending"
      ? a.evaluationJobs.some((j) => j.status === "PROCESSING")
        ? "Evaluating"
        : "Pending"
      : "Evaluated";

    return {
      ...a,
      answers: a.answers.map((ans) => {
        const qMeta = exam.examQuestions.find((eq) => eq.questionId === ans.questionId)?.question;
        const mcqGrade = canonical.mcqSummary.breakdown.find((m) => m.questionId === ans.questionId);
        return {
          ...ans,
          questionTitle: qMeta?.title || ans.questionId.slice(0, 8),
          ...(mcqGrade ? { score: mcqGrade.marksAwarded, isCorrect: mcqGrade.status === "Correct" } : {}),
        };
      }),
      totalScore: canonical.finalScore,
      maxMarks: dynamicTotalMarks,
      riskScore,
      riskBand,
      focusCorrelations,
      percentage: canonical.percentage,
      evaluationStatus: normalizedEvalStatus,
      questionsSubmitted,
      questionsFullySolved,
      timeTakenSec,
      codingSummary: { ...codingSummary, evaluationStatus: normalizedEvalStatus },
      mcqSummary: canonical.mcqSummary,
    };
  });

  // Sort strictly by canonical finalScore desc, then submittedAt asc
  enrichedAttempts.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    const ta = a.submittedAt ? a.submittedAt.getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.submittedAt ? b.submittedAt.getTime() : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });

  // Per-question item analysis (pass rate + discrimination index)
  const itemAnalysis = exam.examQuestions.map((eq) => {
    const qAnswers = enrichedAttempts
      .map((a) => {
        const ans = a.answers.find((x) => x.questionId === eq.questionId);
        const qScore = ans ? ans.overrideScore ?? ans.score : 0;
        const otherScore = a.totalScore - qScore;
        return {
          qScore,
          otherScore,
          isCorrect: ans?.isCorrect ?? false,
          timeSpentSec: ans?.timeSpentSec ?? 0,
          runCount: ans?.runCount ?? 0,
        };
      });

    const n = qAnswers.length || 1;
    const solveRate = Math.round((qAnswers.filter((x) => x.isCorrect).length / n) * 1000) / 10;
    const avgScore = Math.round((qAnswers.reduce((s, x) => s + x.qScore, 0) / n) * 100) / 100;
    const avgTimeSec = Math.round(qAnswers.reduce((s, x) => s + x.timeSpentSec, 0) / n);
    const avgRuns = Math.round((qAnswers.reduce((s, x) => s + x.runCount, 0) / n) * 10) / 10;

    // Pearson correlation between qScore and otherScore
    const meanQ = qAnswers.reduce((s, x) => s + x.qScore, 0) / n;
    const meanO = qAnswers.reduce((s, x) => s + x.otherScore, 0) / n;
    let num = 0;
    let denQ = 0;
    let denO = 0;
    for (const x of qAnswers) {
      const dq = x.qScore - meanQ;
      const doVal = x.otherScore - meanO;
      num += dq * doVal;
      denQ += dq * dq;
      denO += doVal * doVal;
    }
    const denom = Math.sqrt(denQ * denO);
    const discriminationIndex = denom > 0 ? Math.round((num / denom) * 1000) / 1000 : 0;

    return {
      questionId: eq.questionId,
      title: eq.question.title,
      type: eq.question.type,
      marks: eq.marks,
      solveRate,
      avgScore,
      avgTimeSec,
      avgRuns,
      discriminationIndex,
    };
  });

  const plagiarismMatches = await prisma.plagiarismMatch.findMany({
    where: { examId },
    include: { question: { select: { title: true } } },
    orderBy: { similarity: "desc" },
  });

  return NextResponse.json({
    exam: { ...exam, totalMarks: dynamicTotalMarks },
    attempts: enrichedAttempts,
    itemAnalysis,
    plagiarismMatches,
  });
}

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PUBLISH"), published: z.boolean() }),
  z.object({
    action: z.literal("OVERRIDE_MARK"),
    attemptId: z.string(),
    questionId: z.string(),
    overrideScore: z.number(),
    reason: z.string().min(3),
  }),
]);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  if (d.action === "PUBLISH") {
    if (d.published) {
      const activeAttempts = await prisma.attempt.count({ where: { examId, isLocked: false } });
      if (activeAttempts) return NextResponse.json({ error: "Finish active attempts before publishing results." }, { status: 409 });
      const incompleteJobs = await prisma.evaluationJob.count({
        where: {
          attempt: { examId },
          status: { in: ["PENDING", "PROCESSING", "RETRY_PENDING", "QUOTA_PAUSED", "FAILED"] },
        },
      });
      if (incompleteJobs > 0) {
        return NextResponse.json(
          { error: `${incompleteJobs} evaluation job(s) are still pending or incomplete. Complete all evaluations before publishing results.` },
          { status: 409 }
        );
      }
      const pendingSubs = await prisma.codeSubmission.count({
        where: {
          attempt: { examId },
          isFinal: true,
          verdict: { in: ["Queued", "Pending Evaluation", "Execution unavailable"] },
        },
      });
      if (pendingSubs > 0) {
        return NextResponse.json(
          { error: `${pendingSubs} final code submission(s) have not finished grading yet.` },
          { status: 409 }
        );
      }
    }
    const exam = await prisma.exam.update({
      where: { id: examId },
      data: { resultsPublished: d.published, status: d.published ? "EVALUATED" : "ENDED" },
    });
    await prisma.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: d.published ? "PUBLISH_RESULTS" : "UNPUBLISH_RESULTS",
        entityType: "Exam",
        entityId: examId,
        metadata: { published: d.published },
      },
    });
    if (d.published) {
      await notifyEnrolledStudents({
        examId,
        senderId: auth.user!.sub,
        title: "Results Published",
        type: "RESULTS_PUBLISHED",
        message: `Results for "${exam.title}" are now available.`,
        link: `/student/exam/${examId}/result`,
        dedupePrefix: "results_published",
      }).catch(() => {});
    }
    return NextResponse.json({ exam });
  }

  if (d.action === "OVERRIDE_MARK") {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${d.attemptId} FOR UPDATE`;
      const attempt = await tx.attempt.findUnique({ where: { id: d.attemptId }, select: { examId: true } });
      if (attempt?.examId !== examId) return null;
      const ans = await tx.answer.update({
        where: { attemptId_questionId: { attemptId: d.attemptId, questionId: d.questionId } },
        data: { overrideScore: d.overrideScore, overrideReason: d.reason },
      });
      const all = await tx.answer.findMany({ where: { attemptId: d.attemptId } });
      const totalScore = all.reduce((s, a) => s + (a.overrideScore ?? a.score), 0);
      await tx.attempt.update({ where: { id: d.attemptId }, data: { totalScore } });
      await tx.auditLog.create({
        data: {
          actorId: auth.user!.sub,
          action: "OVERRIDE_MARK",
          entityType: "Answer",
          entityId: ans.id,
          metadata: { overrideScore: d.overrideScore, reason: d.reason },
        },
      });
      return { ans, totalScore };
    });
    if (!updated) return NextResponse.json({ error: "Attempt not found in this exam." }, { status: 404 });
    return NextResponse.json(updated);
  }

  return NextResponse.json({ ok: true });
}
