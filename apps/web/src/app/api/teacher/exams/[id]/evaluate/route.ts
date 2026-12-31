import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, EvaluationJobStatus } from "@exam/db";
import { CODING_QUESTION_MAX_MARKS, computeFixedTenMarkScore, normalizeLineEndings, roundMarks2 } from "@exam/shared";
import { requireRole, assertExamAccess } from "@/lib/auth";

const BLOCKED_CORRUPTED_QUESTION_IDS = new Set([
  "cmxu5v07700dpjs0800q3iuv1",
  "cmxu5v11k00dxjs08om9bpkby",
  "cmxu5v1vy00e5js08o68w0d8y",
]);

function isCompilerErrorText(stderr: string, language: string): boolean {
  const s = (stderr || "").toLowerCase();
  if (!s) return false;
  if (language === "python") {
    return /syntaxerror|indentationerror|taberror/.test(s);
  }
  if (/wasm runtime error|runtime error:|segmentation fault|unreachable|aborted/.test(s)) {
    return false;
  }
  return /\berror:|use of undeclared|undeclared identifier|expected '|expected ;|syntax error|cannot find symbol|class .* is public|compilation failed|javac|clang|fatal error:|undefined reference/.test(s);
}

function isRuntimeErrorText(actualOutput: string, stderr: string, language: string): boolean {
  const combined = `${stderr || ""}\n${actualOutput || ""}`.toLowerCase();
  if (language === "java") {
    return /exception in thread|java\.lang\.\w*(exception|error)|nullpointerexception|arithmeticexception|arrayindexoutofboundsexception|stackoverflowerror|numberformatexception|runtimeexception/.test(combined);
  }
  if (language === "python") {
    return /traceback \(most recent call last\)|zerodivisionerror|indexerror|keyerror|valueerror|typeerror|nameerror|recursionerror|attributeerror/.test(combined);
  }
  return /segmentation fault|sigsegv|sigabrt|sigfpe|aborted|core dumped|floating point exception|runtime error|trap|unreachable/.test(combined);
}
import {
  buildDefaultRubric,
  evaluateSubmissionWithRubric,
  evaluateSubmissionWithHiddenCases,
  scoreExecutedHiddenCases,
  QuotaExhaustedError,
  type EvalProviderKind,
  type RubricCriterion,
} from "@/lib/ai-evaluator";
import { z } from "zod";

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ENQUEUE") }),
  z.object({ action: z.literal("CLAIM"), jobId: z.string().min(1) }),
  z.object({
    action: z.literal("PROCESS_BATCH"),
    batchSize: z.number().int().min(1).max(5).default(3),
    provider: z.enum(["deterministic_rubric", "gemini_free", "groq_free", "openai_compatible"]).default("deterministic_rubric"),
    apiKey: z.string().optional(),
    model: z.string().optional(),
  }),
  z.object({ action: z.literal("PAUSE") }),
  z.object({ action: z.literal("RESUME") }),
  z.object({ action: z.literal("RETRY_FAILED") }),
  z.object({
    action: z.literal("APPROVE"),
    evaluationId: z.string().min(1),
    approvedMarks: z.number().min(0).optional(),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal("SAVE_RUBRIC"),
    questionId: z.string().min(1),
    maximumMarks: z.number().positive(),
    criteria: z.array(
      z.object({
        name: z.string().min(1),
        maximumMarks: z.number().min(0),
        description: z.string().optional(),
      })
    ).min(1),
  }),
  z.object({
    action: z.literal("UPDATE_POLICY"),
    hiddenTestWeightPct: z.number().int().min(0).max(100),
    aiLogicWeightPct: z.number().int().min(0).max(100),
    revealHiddenTestsToStudents: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("SAVE_STAFF_BROWSER_RESULTS"),
    jobId: z.string().min(1),
    caseResults: z.array(
      z.object({
        testCaseId: z.string().min(1),
        actualOutput: z.string(),
        status: z.enum(["PASS", "FAIL"]),
        caseVerdict: z.enum(["PASS", "WRONG_ANSWER", "TIME_LIMIT_EXCEEDED", "RUNTIME_ERROR", "COMPILATION_ERROR"]).optional(),
        stderr: z.string().max(4000).optional(),
        runtimeMs: z.number().int().min(0).optional(),
        explanation: z.string().optional(),
      })
    ).min(1),
  }),
  z.object({
    action: z.literal("VERIFY_HIDDEN_CASE"),
    hiddenEvalId: z.string().min(1),
    status: z.enum(["PASS", "FAIL"]),
    marksAwarded: z.number().min(0),
    staffNote: z.string().optional(),
  }),
]);

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });

  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      examQuestions: {
        orderBy: { position: "asc" },
        include: {
          question: {
            include: { gradingRubrics: { orderBy: { rubricVersion: "desc" }, take: 1 } },
          },
        },
      },
      _count: { select: { examStudents: true, attempts: true } },
    },
  });
  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });

  const jobs = await prisma.evaluationJob.findMany({
    where: { attempt: { examId } },
    include: {
      attempt: {
        include: {
          student: {
            include: { user: { select: { fullName: true, email: true } } },
          },
        },
      },
      question: {
        select: {
          id: true,
          title: true,
          difficulty: true,
          statement: true,
          constraints: true,
          executionMode: true,
          functionName: true,
          parametersJson: true,
          returnType: true,
          dataStructures: true,
          comparisonMode: true,
          testCases: {
            where: { isHidden: true },
            orderBy: { position: "asc" },
            select: { id: true, category: true, input: true, expectedOutput: true, weight: true, staffApproved: true, position: true },
          },
        },
      },
      submission: { select: { id: true, language: true, code: true, submittedAt: true, submissionSeq: true } },
      evaluations: {
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { overrides: { orderBy: { createdAt: "desc" } } },
      },
      hiddenEvaluations: {
        orderBy: { testCase: { position: "asc" } },
        include: {
          testCase: { select: { id: true, category: true, input: true, weight: true, staffApproved: true, position: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const counts = {
    total: jobs.length,
    PENDING: jobs.filter((j) => j.status === "PENDING").length,
    PROCESSING: jobs.filter((j) => j.status === "PROCESSING").length,
    COMPLETED: jobs.filter((j) => j.status === "COMPLETED").length,
    RETRY_PENDING: jobs.filter((j) => j.status === "RETRY_PENDING").length,
    QUOTA_PAUSED: jobs.filter((j) => j.status === "QUOTA_PAUSED").length,
    FAILED: jobs.filter((j) => j.status === "FAILED").length,
    REVIEW_REQUIRED: jobs.filter((j) => j.status === "REVIEW_REQUIRED").length,
    APPROVED: jobs.filter((j) => j.status === "APPROVED").length,
  };

  return NextResponse.json({ exam, counts, jobs });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });

  const body = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;

  if (d.action === "SAVE_RUBRIC") {
    const latest = await prisma.gradingRubric.findFirst({
      where: { questionId: d.questionId },
      orderBy: { rubricVersion: "desc" },
      select: { rubricVersion: true },
    });
    const rubric = await prisma.gradingRubric.create({
      data: {
        questionId: d.questionId,
        rubricVersion: (latest?.rubricVersion ?? 0) + 1,
        maximumMarks: d.maximumMarks,
        criteriaJson: d.criteria as never,
      },
    });
    return NextResponse.json({ ok: true, rubric });
  }

  if (d.action === "CLAIM") {
    const now = new Date();
    const leaseUntil = new Date(Date.now() + 90_000);
    const claimed = await prisma.evaluationJob.updateMany({
      where: {
        id: d.jobId,
        attempt: { examId },
        OR: [
          { status: { in: [EvaluationJobStatus.PENDING, EvaluationJobStatus.RETRY_PENDING] } },
          { status: EvaluationJobStatus.PROCESSING, leasedUntil: { lt: now } },
        ],
      },
      data: {
        status: EvaluationJobStatus.PROCESSING,
        leasedUntil: leaseUntil,
        attempts: { increment: 1 },
      },
    });
    if (claimed.count === 0) {
      return NextResponse.json({ ok: false, claimed: false, error: "Job is already claimed or completed by another tab." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, claimed: true, leasedUntil: leaseUntil.toISOString() });
  }

  if (d.action === "ENQUEUE") {
    const examPolicy = await prisma.exam.findUnique({
      where: { id: examId },
      select: { proctoringConfig: true, snapshot: { select: { gradingRulesJson: true } } },
    });
    const snapRules = (examPolicy?.snapshot?.gradingRulesJson && typeof examPolicy.snapshot.gradingRulesJson === "object")
      ? (examPolicy.snapshot.gradingRulesJson as Record<string, unknown>)
      : {};
    const liveCfg = (examPolicy?.proctoringConfig && typeof examPolicy.proctoringConfig === "object")
      ? (examPolicy.proctoringConfig as Record<string, unknown>)
      : {};
    const isBest = (snapRules.gradingPolicy ?? liveCfg.gradingPolicy) === "BEST_SUBMISSION";

    let toEnqueue: { id: string; attemptId: string; questionId: string }[] = [];
    if (isBest) {
      const allSubs = await prisma.codeSubmission.findMany({
        where: { attempt: { examId } },
        orderBy: [{ attemptId: "asc" }, { questionId: "asc" }, { submissionSeq: "asc" }],
        select: { id: true, attemptId: true, questionId: true, language: true, code: true },
      });
      const seen = new Set<string>();
      for (const s of allSubs) {
        const key = `${s.attemptId}:${s.questionId}:${s.language}:${s.code}`;
        if (seen.has(key)) continue; // Deduplicate identical code executions
        seen.add(key);
        toEnqueue.push({ id: s.id, attemptId: s.attemptId, questionId: s.questionId });
      }
    } else {
      toEnqueue = await prisma.codeSubmission.findMany({
        where: { attempt: { examId }, isFinal: true },
        select: { id: true, attemptId: true, questionId: true },
      });
    }

    if (toEnqueue.length === 0) {
      return NextResponse.json({ ok: true, enqueued: 0, message: "No eligible code submissions found for this exam." });
    }
    const created = await prisma.evaluationJob.createMany({
      data: toEnqueue.map((s) => ({
        attemptId: s.attemptId,
        questionId: s.questionId,
        submissionId: s.id,
        status: EvaluationJobStatus.PENDING,
        idempotencyKey: `eval:${s.attemptId}:${s.questionId}:${s.id}`,
      })),
      skipDuplicates: true,
    });
    return NextResponse.json({ ok: true, enqueued: created.count, gradingPolicy: isBest ? "BEST_SUBMISSION" : "LATEST_SUBMISSION" });
  }

  if (d.action === "PAUSE") {
    const res = await prisma.evaluationJob.updateMany({
      where: { attempt: { examId }, status: { in: ["PENDING", "RETRY_PENDING"] } },
      data: { status: EvaluationJobStatus.QUOTA_PAUSED },
    });
    return NextResponse.json({ ok: true, paused: res.count });
  }

  if (d.action === "RESUME") {
    const res = await prisma.evaluationJob.updateMany({
      where: { attempt: { examId }, status: EvaluationJobStatus.QUOTA_PAUSED },
      data: { status: EvaluationJobStatus.PENDING, nextRetryAt: null },
    });
    return NextResponse.json({ ok: true, resumed: res.count });
  }

  if (d.action === "RETRY_FAILED") {
    const res = await prisma.evaluationJob.updateMany({
      where: { attempt: { examId }, status: { in: ["FAILED", "RETRY_PENDING"] } },
      data: { status: EvaluationJobStatus.PENDING, nextRetryAt: null, lastError: null },
    });
    return NextResponse.json({ ok: true, retried: res.count });
  }

  if (d.action === "APPROVE") {
    const evalRow = await prisma.aIEvaluation.findUnique({
      where: { id: d.evaluationId },
      include: { job: { include: { attempt: { select: { examId: true } } } } },
    });
    if (!evalRow || evalRow.job.attempt.examId !== examId) {
      return NextResponse.json({ error: "Evaluation not found" }, { status: 404 });
    }
    if (BLOCKED_CORRUPTED_QUESTION_IDS.has(evalRow.job.questionId)) {
      return NextResponse.json(
        { error: "This question is blocked from official grading because its hidden test cases are quarantined pending source verification." },
        { status: 409 }
      );
    }

    const maxMarks = CODING_QUESTION_MAX_MARKS;
    const finalMarks =
      d.approvedMarks !== undefined
        ? roundMarks2(Math.min(maxMarks, Math.max(0, d.approvedMarks)))
        : roundMarks2(Math.min(maxMarks, Math.max(0, evalRow.totalMarks)));

    const hiddenStats = await prisma.hiddenTestEvaluation.findMany({
      where: { evaluationJobId: evalRow.evaluationJobId },
      select: { status: true },
    });
    const totalHidden = hiddenStats.length;
    const passedHidden = hiddenStats.filter((h) => h.status === "PASS").length;

    await prisma.$transaction(async (tx) => {
      if (d.approvedMarks !== undefined && Math.abs(finalMarks - evalRow.totalMarks) > 0.001) {
        await tx.staffGradeOverride.create({
          data: {
            evaluationId: evalRow.id,
            staffUserId: auth.user!.sub,
            previousMarks: evalRow.totalMarks,
            approvedMarks: finalMarks,
            reason: d.reason?.trim() || "Staff review adjustment",
          },
        });
      }
      await tx.aIEvaluation.update({
        where: { id: evalRow.id },
        data: {
          approvedByStaffId: auth.user!.sub,
          approvedAt: new Date(),
        },
      });
      await tx.evaluationJob.update({
        where: { id: evalRow.evaluationJobId },
        data: { status: EvaluationJobStatus.APPROVED },
      });
      await tx.answer.upsert({
        where: {
          attemptId_questionId: { attemptId: evalRow.job.attemptId, questionId: evalRow.job.questionId },
        },
        update: {
          score: roundMarks2(Math.min(maxMarks, Math.max(0, evalRow.totalMarks))),
          isCorrect: totalHidden > 0 ? passedHidden === totalHidden : finalMarks >= maxMarks,
          ...(d.approvedMarks !== undefined ? { overrideScore: finalMarks, overrideReason: d.reason || "Staff approved" } : {}),
        },
        create: {
          attemptId: evalRow.job.attemptId,
          questionId: evalRow.job.questionId,
          score: roundMarks2(Math.min(maxMarks, Math.max(0, evalRow.totalMarks))),
          isCorrect: totalHidden > 0 ? passedHidden === totalHidden : finalMarks >= maxMarks,
          ...(d.approvedMarks !== undefined ? { overrideScore: finalMarks, overrideReason: d.reason || "Staff approved" } : {}),
        },
      });
      await tx.codeSubmission.update({
        where: { id: evalRow.submissionId },
        data: {
          verdict: finalMarks >= maxMarks ? "Accepted" : finalMarks > 0 ? "Partially Correct" : "Wrong Answer",
          score: finalMarks,
          ...(totalHidden > 0 ? { passedTests: passedHidden, totalTests: totalHidden } : {}),
        },
      });
      const allAnswers = await tx.answer.findMany({
        where: { attemptId: evalRow.job.attemptId },
        select: { score: true, overrideScore: true },
      });
      const totalAttemptScore = roundMarks2(allAnswers.reduce((acc, a) => acc + (a.overrideScore ?? a.score ?? 0), 0));
      await tx.attempt.update({
        where: { id: evalRow.job.attemptId },
        data: { totalScore: totalAttemptScore },
      });
    });

    return NextResponse.json({ ok: true, approvedMarks: finalMarks, maxMarks });
  }

  if (d.action === "UPDATE_POLICY") {
    if (d.hiddenTestWeightPct + d.aiLogicWeightPct !== 100) {
      return NextResponse.json({ error: "Hidden test % and AI logic % must sum to 100." }, { status: 400 });
    }
    const updated = await prisma.exam.update({
      where: { id: examId },
      data: {
        hiddenTestWeightPct: d.hiddenTestWeightPct,
        aiLogicWeightPct: d.aiLogicWeightPct,
        ...(d.revealHiddenTestsToStudents !== undefined
          ? { revealHiddenTestsToStudents: d.revealHiddenTestsToStudents }
          : {}),
      },
      select: { hiddenTestWeightPct: true, aiLogicWeightPct: true, revealHiddenTestsToStudents: true },
    });
    return NextResponse.json({ ok: true, policy: updated });
  }

  if (d.action === "SAVE_STAFF_BROWSER_RESULTS") {
    const job = await prisma.evaluationJob.findUnique({
      where: { id: d.jobId },
      include: {
        attempt: { select: { examId: true } },
        submission: true,
        question: {
          include: {
            testCases: { where: { isHidden: true }, orderBy: { position: "asc" } },
          },
        },
      },
    });
    if (!job || job.attempt.examId !== examId) {
      return NextResponse.json({ error: "Evaluation job not found" }, { status: 404 });
    }
    if (
      job.status === EvaluationJobStatus.COMPLETED ||
      job.status === EvaluationJobStatus.APPROVED ||
      job.status === EvaluationJobStatus.REVIEW_REQUIRED
    ) {
      return NextResponse.json(
        { error: "This evaluation job has already been finalized by another tab or evaluator.", alreadyCompleted: true },
        { status: 409 }
      );
    }
    if (BLOCKED_CORRUPTED_QUESTION_IDS.has(job.questionId)) {
      return NextResponse.json(
        { error: "This question is blocked from official grading because its hidden test cases are quarantined pending source verification." },
        { status: 409 }
      );
    }

    // Strict server-side integrity checks against DB hidden test cases
    const dbHiddenMap = new Map(job.question.testCases.map((tc) => [tc.id, tc]));
    const seenIds = new Set<string>();
    for (const cr of d.caseResults) {
      if (!dbHiddenMap.has(cr.testCaseId)) {
        return NextResponse.json(
          { error: `Invalid or foreign testCaseId rejected: ${cr.testCaseId}` },
          { status: 400 }
        );
      }
      if (seenIds.has(cr.testCaseId)) {
        return NextResponse.json(
          { error: `Duplicate testCaseId rejected: ${cr.testCaseId}` },
          { status: 400 }
        );
      }
      seenIds.add(cr.testCaseId);
    }
    if (seenIds.size !== dbHiddenMap.size) {
      return NextResponse.json(
        { error: `Incomplete hidden test submission: expected ${dbHiddenMap.size} cases, received ${seenIds.size}.` },
        { status: 400 }
      );
    }

    // Recompute PASS/FAIL server-side from actualOutput vs DB expectedOutput (never trust client-claimed status)
    const verifiedCaseResults = d.caseResults.map((cr) => {
      const tc = dbHiddenMap.get(cr.testCaseId)!;
      const expectedNorm = normalizeLineEndings(tc.expectedOutput).trimEnd();
      const actualNorm = normalizeLineEndings(cr.actualOutput).trimEnd();
      const isInfraFail =
        cr.caseVerdict === "TIME_LIMIT_EXCEEDED" ||
        cr.caseVerdict === "RUNTIME_ERROR" ||
        cr.caseVerdict === "COMPILATION_ERROR";
      const serverPass = !isInfraFail && actualNorm === expectedNorm;
      const stderrText = cr.stderr || (cr.explanation?.startsWith("stderr:") ? cr.explanation.slice(7).trim() : "");
      let derivedVerdict: "PASS" | "WRONG_ANSWER" | "TIME_LIMIT_EXCEEDED" | "RUNTIME_ERROR" | "COMPILATION_ERROR" =
        serverPass ? "PASS" : "WRONG_ANSWER";
      if (!serverPass) {
        if (cr.caseVerdict === "TIME_LIMIT_EXCEEDED" || /time limit exceeded/i.test(cr.explanation || "")) {
          derivedVerdict = "TIME_LIMIT_EXCEEDED";
        } else if (
          cr.caseVerdict === "COMPILATION_ERROR" ||
          isCompilerErrorText(stderrText, job.submission.language) ||
          isCompilerErrorText(cr.actualOutput, job.submission.language)
        ) {
          derivedVerdict = "COMPILATION_ERROR";
        } else if (
          cr.caseVerdict === "RUNTIME_ERROR" ||
          (stderrText && stderrText.length > 0) ||
          isRuntimeErrorText(cr.actualOutput, stderrText, job.submission.language)
        ) {
          derivedVerdict = "RUNTIME_ERROR";
        }
      }
      return {
        ...cr,
        status: (serverPass ? "PASS" : "FAIL") as "PASS" | "FAIL",
        derivedVerdict,
      };
    });

    // Mandatory fixed 10-mark proportional coding grading:
    // Every coding question carries EXACTLY 10 marks equally split across its hidden test cases.
    // No AI-predicted logic weight is applied to authoritative compiler-executed hidden test marks.
    const maxMarks = CODING_QUESTION_MAX_MARKS;
    const totalHidden = job.question.testCases.length;
    const perCaseMax = totalHidden > 0 ? roundMarks2(maxMarks / totalHidden) : 0;

    const scored = scoreExecutedHiddenCases({
      hiddenCases: job.question.testCases.map((tc) => ({
        id: tc.id,
        category: tc.category,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        weight: 1,
      })),
      executedResults: verifiedCaseResults.map((cr) => ({
        testCaseId: cr.testCaseId,
        actualOutput: cr.actualOutput,
        status: cr.status,
        runtimeMs: cr.runtimeMs,
        explanation: cr.explanation,
      })),
      code: job.submission.code,
      language: job.submission.language,
      maximumMarks: maxMarks,
      hiddenTestWeightPct: 100,
      aiLogicWeightPct: 0,
    });

    const passedHidden = verifiedCaseResults.filter((hc) => hc.status === "PASS").length;
    const scoreBreakdown = computeFixedTenMarkScore(passedHidden, totalHidden);
    const questionScore = scoreBreakdown.rawMarks;
    const displayScore = scoreBreakdown.displayMarks;

    const hasCE = verifiedCaseResults.some((c) => c.derivedVerdict === "COMPILATION_ERROR");
    const hasTLE = verifiedCaseResults.some((c) => c.derivedVerdict === "TIME_LIMIT_EXCEEDED");
    const hasRE = verifiedCaseResults.some((c) => c.derivedVerdict === "RUNTIME_ERROR");
    const verdict =
      totalHidden > 0 && passedHidden === totalHidden
        ? "Accepted"
        : passedHidden > 0
        ? "Partially Correct"
        : hasTLE
        ? "Time Limit Exceeded"
        : hasCE
        ? "Compilation Error"
        : hasRE
        ? "Runtime Error"
        : "Wrong Answer";

    const nextStatus = scored.requiresStaffReview
      ? EvaluationJobStatus.REVIEW_REQUIRED
      : EvaluationJobStatus.COMPLETED;

    const fixedCriteria = [
      {
        name: `Hidden Test Cases (${passedHidden}/${totalHidden} passed — Fixed ${maxMarks} Marks)`,
        maximumMarks: maxMarks,
        awardedMarks: displayScore,
        reason: `Staff-browser compiler execution (${verdict}): ${passedHidden}/${totalHidden} hidden test cases passed (${displayScore}/${maxMarks} marks).`,
      },
    ];

    const maxRuntimeMs = Math.max(0, ...verifiedCaseResults.map((c) => c.runtimeMs ?? 0));

    // Atomic guard: prevent concurrent tabs from finalizing the same job simultaneously
    const claimCheck = await prisma.$transaction(async (tx) => {
      const fresh = await tx.evaluationJob.findUnique({ where: { id: job.id }, select: { status: true } });
      if (
        !fresh ||
        fresh.status === EvaluationJobStatus.COMPLETED ||
        fresh.status === EvaluationJobStatus.APPROVED ||
        fresh.status === EvaluationJobStatus.REVIEW_REQUIRED
      ) {
        return false;
      }
      for (const hc of scored.hiddenCaseResults) {
        const verified = verifiedCaseResults.find((v) => v.testCaseId === hc.testCaseId);
        const awarded = verified?.status === "PASS" ? perCaseMax : 0;
        await tx.hiddenTestEvaluation.upsert({
          where: { evaluationJobId_testCaseId: { evaluationJobId: job.id, testCaseId: hc.testCaseId } },
          update: {
            expectedOutput: hc.expectedOutput,
            actualOrPredictedOutput: hc.actualOrPredictedOutput,
            evaluationMethod: hc.evaluationMethod,
            status: verified?.status ?? hc.status,
            marksAwarded: awarded,
            maxMarks: perCaseMax,
            explanation: hc.explanation,
            staffVerified: hc.staffVerified,
          },
          create: {
            evaluationJobId: job.id,
            submissionId: job.submissionId,
            testCaseId: hc.testCaseId,
            expectedOutput: hc.expectedOutput,
            actualOrPredictedOutput: hc.actualOrPredictedOutput,
            evaluationMethod: hc.evaluationMethod,
            status: verified?.status ?? hc.status,
            marksAwarded: awarded,
            maxMarks: perCaseMax,
            explanation: hc.explanation,
            staffVerified: hc.staffVerified,
          },
        });
      }
      await tx.aIEvaluation.create({
        data: {
          evaluationJobId: job.id,
          submissionId: job.submissionId,
          rubricVersion: 1,
          provider: scored.provider,
          model: scored.model,
          criteriaJson: fixedCriteria as never,
          totalMarks: questionScore,
          estimatedTimeComplexity: scored.estimatedTimeComplexity,
          estimatedSpaceComplexity: scored.estimatedSpaceComplexity,
          identifiedIssues: scored.identifiedIssues as never,
          uncertainties: scored.uncertainties as never,
          requiresStaffReview: scored.requiresStaffReview,
          evaluationMethod: scored.evaluationMethod,
        },
      });
      await tx.codeSubmission.update({
        where: { id: job.submissionId },
        data: {
          passedTests: passedHidden,
          totalTests: totalHidden,
          score: questionScore,
          runtimeMs: maxRuntimeMs,
          verdict,
        },
      });
      await tx.answer.upsert({
        where: {
          attemptId_questionId: { attemptId: job.attemptId, questionId: job.questionId },
        },
        update: {
          score: questionScore,
          isCorrect: totalHidden > 0 && passedHidden === totalHidden,
        },
        create: {
          attemptId: job.attemptId,
          questionId: job.questionId,
          score: questionScore,
          isCorrect: totalHidden > 0 && passedHidden === totalHidden,
        },
      });
      const allAnswers = await tx.answer.findMany({
        where: { attemptId: job.attemptId },
        select: { score: true, overrideScore: true },
      });
      const totalAttemptScore = roundMarks2(allAnswers.reduce((acc, a) => acc + (a.overrideScore ?? a.score ?? 0), 0));
      await tx.attempt.update({
        where: { id: job.attemptId },
        data: { totalScore: totalAttemptScore },
      });
      await tx.evaluationJob.update({
        where: { id: job.id },
        data: { status: nextStatus, leasedUntil: null, lastError: null },
      });
      return true;
    });

    if (!claimCheck) {
      return NextResponse.json(
        { error: "This evaluation job was already finalized by another tab.", alreadyCompleted: true },
        { status: 409 }
      );
    }

    return NextResponse.json({
      ok: true,
      status: nextStatus,
      totalMarks: displayScore,
      rawMarks: questionScore,
      maxMarks,
      passedHidden,
      totalHidden,
      verdict,
    });
  }

  if (d.action === "VERIFY_HIDDEN_CASE") {
    const row = await prisma.hiddenTestEvaluation.findUnique({
      where: { id: d.hiddenEvalId },
      include: { job: { include: { attempt: { select: { examId: true } }, evaluations: { orderBy: { createdAt: "desc" }, take: 1 } } } },
    });
    if (!row || row.job.attempt.examId !== examId) {
      return NextResponse.json({ error: "Hidden test evaluation not found" }, { status: 404 });
    }
    const clamped = Math.min(row.maxMarks, Math.max(0, d.marksAwarded));
    await prisma.$transaction(async (tx) => {
      await tx.hiddenTestEvaluation.update({
        where: { id: row.id },
        data: {
          status: d.status,
          marksAwarded: clamped,
          evaluationMethod: "STAFF_VERIFIED",
          staffVerified: true,
          staffNote: d.staffNote?.trim() || "Verified by faculty",
        },
      });
      const allCases = await tx.hiddenTestEvaluation.findMany({
        where: { evaluationJobId: row.evaluationJobId },
      });
      const hiddenSum = Math.round(allCases.reduce((s, c) => s + c.marksAwarded, 0) * 100) / 100;
      const latestEval = row.job.evaluations[0];
      if (latestEval) {
        const criteria = Array.isArray(latestEval.criteriaJson) ? (latestEval.criteriaJson as { name: string; maximumMarks: number; awardedMarks: number; reason: string }[]) : [];
        const logicCriterion = criteria.find((c) => c.name.toLowerCase().includes("logic"));
        const logicMarks = logicCriterion?.awardedMarks ?? 0;
        const newTotal = Math.round((hiddenSum + logicMarks) * 100) / 100;
        await tx.aIEvaluation.update({
          where: { id: latestEval.id },
          data: { totalMarks: newTotal },
        });
      }
    });
    return NextResponse.json({ ok: true });
  }

  // PROCESS_BATCH: Claim up to batchSize eligible jobs atomically with lease expiration
  const examPolicy = await prisma.exam.findUnique({
    where: { id: examId },
    select: { hiddenTestWeightPct: true, aiLogicWeightPct: true },
  });
  const hiddenWeightPct = examPolicy?.hiddenTestWeightPct ?? 90;
  const aiLogicWeightPct = examPolicy?.aiLogicWeightPct ?? 10;

  const now = new Date();
  const eligible = await prisma.evaluationJob.findMany({
    where: {
      attempt: { examId },
      OR: [
        { status: EvaluationJobStatus.PENDING },
        { status: EvaluationJobStatus.RETRY_PENDING, nextRetryAt: { lte: now } },
        { status: EvaluationJobStatus.PROCESSING, leasedUntil: { lt: now } },
      ],
    },
    take: d.batchSize,
    orderBy: { createdAt: "asc" },
    include: {
      question: {
        include: {
          gradingRubrics: { orderBy: { rubricVersion: "desc" }, take: 1 },
          testCases: { where: { isHidden: true }, orderBy: { position: "asc" } },
        },
      },
      submission: true,
    },
  });

  const processed: { jobId: string; status: string }[] = [];
  for (const job of eligible) {
    const leaseUntil = new Date(Date.now() + 60_000);
    const claimed = await prisma.evaluationJob.updateMany({
      where: { id: job.id, status: job.status },
      data: {
        status: EvaluationJobStatus.PROCESSING,
        leasedUntil: leaseUntil,
        attempts: { increment: 1 },
      },
    });
    if (claimed.count === 0) continue;

    try {
      const eq = await prisma.examQuestion.findUnique({
        where: { examId_questionId: { examId, questionId: job.questionId } },
        select: { marks: true },
      });
      const maxMarks = eq?.marks ?? job.question.marks ?? 10;
      const latestRubric = job.question.gradingRubrics[0];
      const rubricVersion = latestRubric?.rubricVersion ?? 1;
      const hiddenCases = job.question.testCases;

      if (hiddenCases.length > 0) {
        const evalOut = await evaluateSubmissionWithHiddenCases({
          submissionId: job.submissionId,
          language: job.submission.language,
          code: job.submission.code,
          questionTitle: job.question.title,
          questionStatement: job.question.statement,
          inputFormat: job.question.ioFormat,
          outputFormat: null,
          constraints: job.question.constraints,
          referenceSolution: job.question.referenceSolution,
          hiddenCases: hiddenCases.map((tc) => ({
            id: tc.id,
            category: tc.category,
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            weight: tc.weight,
          })),
          maximumMarks: maxMarks,
          hiddenTestWeightPct: hiddenWeightPct,
          aiLogicWeightPct,
          provider: d.provider as EvalProviderKind,
          apiKey: d.apiKey,
          model: d.model,
        });

        const nextStatus = evalOut.requiresStaffReview
          ? EvaluationJobStatus.REVIEW_REQUIRED
          : EvaluationJobStatus.COMPLETED;

        await prisma.$transaction(async (tx) => {
          for (const hc of evalOut.hiddenCaseResults) {
            await tx.hiddenTestEvaluation.upsert({
              where: { evaluationJobId_testCaseId: { evaluationJobId: job.id, testCaseId: hc.testCaseId } },
              update: {
                expectedOutput: hc.expectedOutput,
                actualOrPredictedOutput: hc.actualOrPredictedOutput,
                evaluationMethod: hc.evaluationMethod,
                status: hc.status,
                marksAwarded: hc.marksAwarded,
                maxMarks: hc.maxMarks,
                explanation: hc.explanation,
                staffVerified: hc.staffVerified,
              },
              create: {
                evaluationJobId: job.id,
                submissionId: job.submissionId,
                testCaseId: hc.testCaseId,
                expectedOutput: hc.expectedOutput,
                actualOrPredictedOutput: hc.actualOrPredictedOutput,
                evaluationMethod: hc.evaluationMethod,
                status: hc.status,
                marksAwarded: hc.marksAwarded,
                maxMarks: hc.maxMarks,
                explanation: hc.explanation,
                staffVerified: hc.staffVerified,
              },
            });
          }
          await tx.aIEvaluation.create({
            data: {
              evaluationJobId: job.id,
              submissionId: job.submissionId,
              rubricVersion,
              provider: evalOut.provider,
              model: evalOut.model,
              criteriaJson: evalOut.criteria as never,
              totalMarks: evalOut.totalMarks,
              estimatedTimeComplexity: evalOut.estimatedTimeComplexity,
              estimatedSpaceComplexity: evalOut.estimatedSpaceComplexity,
              identifiedIssues: evalOut.identifiedIssues as never,
              uncertainties: evalOut.uncertainties as never,
              requiresStaffReview: evalOut.requiresStaffReview,
              evaluationMethod: evalOut.evaluationMethod,
            },
          });
          await tx.evaluationJob.update({
            where: { id: job.id },
            data: { status: nextStatus, leasedUntil: null, lastError: null },
          });
        });

        processed.push({ jobId: job.id, status: nextStatus });
      } else {
        const criteria = latestRubric
          ? (latestRubric.criteriaJson as unknown as RubricCriterion[])
          : buildDefaultRubric(maxMarks);

        const evalOut = await evaluateSubmissionWithRubric({
          submissionId: job.submissionId,
          language: job.submission.language,
          code: job.submission.code,
          questionTitle: job.question.title,
          questionStatement: job.question.statement,
          inputFormat: job.question.ioFormat,
          outputFormat: null,
          constraints: job.question.constraints,
          referenceSolution: job.question.referenceSolution,
          rubricVersion,
          maximumMarks: maxMarks,
          criteria,
          provider: d.provider as EvalProviderKind,
          apiKey: d.apiKey,
          model: d.model,
        });

        const nextStatus = evalOut.result.requiresStaffReview
          ? EvaluationJobStatus.REVIEW_REQUIRED
          : EvaluationJobStatus.COMPLETED;

        await prisma.$transaction(async (tx) => {
          await tx.aIEvaluation.create({
            data: {
              evaluationJobId: job.id,
              submissionId: job.submissionId,
              rubricVersion,
              provider: evalOut.provider,
              model: evalOut.model,
              criteriaJson: evalOut.result.criteria as never,
              totalMarks: evalOut.result.totalMarks,
              estimatedTimeComplexity: evalOut.result.estimatedTimeComplexity,
              estimatedSpaceComplexity: evalOut.result.estimatedSpaceComplexity,
              identifiedIssues: evalOut.result.identifiedIssues as never,
              uncertainties: evalOut.result.uncertainties as never,
              requiresStaffReview: evalOut.result.requiresStaffReview,
              evaluationMethod: evalOut.result.evaluationMethod,
            },
          });
          await tx.evaluationJob.update({
            where: { id: job.id },
            data: { status: nextStatus, leasedUntil: null, lastError: null },
          });
        });

        processed.push({ jobId: job.id, status: nextStatus });
      }
    } catch (err) {
      if (err instanceof QuotaExhaustedError) {
        await prisma.evaluationJob.update({
          where: { id: job.id },
          data: { status: EvaluationJobStatus.QUOTA_PAUSED, leasedUntil: null, lastError: err.message },
        });
        processed.push({ jobId: job.id, status: "QUOTA_PAUSED" });
        break;
      }
      const attemptsDone = job.attempts + 1;
      const failStatus = attemptsDone >= 3 ? EvaluationJobStatus.FAILED : EvaluationJobStatus.RETRY_PENDING;
      await prisma.evaluationJob.update({
        where: { id: job.id },
        data: {
          status: failStatus,
          leasedUntil: null,
          nextRetryAt: failStatus === EvaluationJobStatus.RETRY_PENDING ? new Date(Date.now() + 30_000) : null,
          lastError: err instanceof Error ? err.message : "Evaluation failed",
        },
      });
      processed.push({ jobId: job.id, status: failStatus });
    }
  }

  return NextResponse.json({ ok: true, processed });
}
