import { CODING_QUESTION_MAX_MARKS, computeFixedTenMarkScore, roundMarks2 } from "@exam/shared";

export interface ExamQuestionMeta {
  questionId: string;
  marks: number;
  question: {
    id: string;
    title: string;
    type: string;
    _count?: { testCases?: number };
  };
}

export interface SubmissionForGrading {
  id: string;
  questionId: string;
  language: string;
  verdict: string;
  passedTests: number;
  totalTests: number;
  score: number;
  runtimeMs: number;
  isFinal: boolean;
  caseResults?: {
    verdict: string;
    testCase: { isHidden: boolean; isSample: boolean };
  }[];
}

export interface EvalJobForGrading {
  questionId: string;
  submissionId: string;
  status: string;
  hiddenEvaluations?: { status: string }[];
}

export interface AnswerForGrading {
  questionId: string;
  score: number;
  overrideScore: number | null;
  isCorrect: boolean;
}

export interface QuestionGradeResult {
  questionId: string;
  title: string;
  language: string | null;
  verdict: string;
  passedHidden: number | null;
  totalHidden: number;
  rawMarks: number;
  marksAwarded: number | null;
  maxMarks: number;
  runtimeMs: number;
  status: "Evaluated" | "Evaluation Pending" | "Not Submitted";
  source: "HIDDEN_EVAL" | "CASE_RESULTS" | "SUBMISSION_HIDDEN_ONLY" | "NONE";
}

export interface AttemptCanonicalGrades {
  dynamicTotalMarks: number;
  maxCodingMarks: number;
  maxNonCodingMarks: number;
  codingQuestionCount: number;
  passedHiddenTotal: number | null;
  requiredHiddenTotal: number;
  totalCodingMarks: number;
  nonCodingMarksEarned: number;
  finalScore: number;
  percentage: number;
  evaluationStatus: "Evaluated" | "Evaluation Pending" | "Not Submitted" | "N/A";
  breakdown: QuestionGradeResult[];
}

/**
 * Single authoritative dynamic exam maximum marks calculator:
 * - Every CODING question carries EXACTLY 10 marks.
 * - Non-coding questions retain their configured marks.
 * - Never trusts stale `exam.totalMarks`.
 */
export function computeDynamicExamMaxMarks(examQuestions: ExamQuestionMeta[]): {
  codingCount: number;
  maxCodingMarks: number;
  maxNonCodingMarks: number;
  dynamicTotalMarks: number;
} {
  let codingCount = 0;
  let maxNonCodingMarks = 0;
  for (const eq of examQuestions) {
    if (eq.question.type === "CODING") {
      codingCount++;
    } else {
      maxNonCodingMarks += Math.max(0, Number(eq.marks) || 0);
    }
  }
  const maxCodingMarks = codingCount * CODING_QUESTION_MAX_MARKS;
  return {
    codingCount,
    maxCodingMarks,
    maxNonCodingMarks: roundMarks2(maxNonCodingMarks),
    dynamicTotalMarks: roundMarks2(maxCodingMarks + maxNonCodingMarks),
  };
}

/**
 * Single authoritative attempt grading calculator.
 * - Grades CODING questions exclusively using hidden test cases (`isHidden === true && isSample === false`).
 * - Equal weight per hidden test case: `raw = (passedHidden / totalHidden) * 10`.
 * - Ignores sample tests, custom input runs, AI logic weights, proctoring violations, and risk scores.
 * - For coding-only exams: `finalScore === totalCodingMarks`.
 */
export function computeCanonicalAttemptGrades(params: {
  examQuestions: ExamQuestionMeta[];
  codeSubmissions: SubmissionForGrading[];
  answers: AnswerForGrading[];
  evaluationJobs?: EvalJobForGrading[];
}): AttemptCanonicalGrades {
  const { examQuestions, codeSubmissions, answers, evaluationJobs = [] } = params;
  const { codingCount, maxCodingMarks, maxNonCodingMarks, dynamicTotalMarks } =
    computeDynamicExamMaxMarks(examQuestions);

  let aggPassedHidden = 0;
  let aggTotalHidden = 0;
  let totalCodingRaw = 0;
  let nonCodingRaw = 0;
  let anyPending = false;
  let anyEvaluated = false;

  const breakdown: QuestionGradeResult[] = [];

  for (const eq of examQuestions) {
    if (eq.question.type !== "CODING") {
      const ans = answers.find((a) => a.questionId === eq.questionId);
      const maxQ = Math.max(0, Number(eq.marks) || 0);
      const earned = ans ? Math.min(maxQ, Math.max(0, ans.overrideScore ?? ans.score ?? 0)) : 0;
      nonCodingRaw += earned;
      continue;
    }

    const dbHiddenTotal = eq.question._count?.testCases ?? 0;
    const latestSub =
      codeSubmissions.find((s) => s.questionId === eq.questionId && s.isFinal) ??
      codeSubmissions.find((s) => s.questionId === eq.questionId) ??
      null;

    const job =
      (latestSub
        ? evaluationJobs.find((j) => j.submissionId === latestSub.id)
        : null) ??
      evaluationJobs.find((j) => j.questionId === eq.questionId) ??
      null;

    const hiddenEvals = job?.hiddenEvaluations ?? [];
    const hiddenCaseRows = (latestSub?.caseResults ?? []).filter(
      (cr) => cr.testCase.isHidden && !cr.testCase.isSample
    );

    const isPending =
      (job && ["PENDING", "PROCESSING", "RETRY_PENDING", "QUOTA_PAUSED"].includes(job.status)) ||
      (latestSub &&
        hiddenEvals.length === 0 &&
        hiddenCaseRows.length === 0 &&
        (latestSub.verdict === "Queued" || latestSub.verdict === "Pending Evaluation"));

    if (!latestSub) {
      aggTotalHidden += dbHiddenTotal;
      breakdown.push({
        questionId: eq.questionId,
        title: eq.question.title,
        language: null,
        verdict: "Not Submitted",
        passedHidden: 0,
        totalHidden: dbHiddenTotal,
        rawMarks: 0,
        marksAwarded: 0,
        maxMarks: CODING_QUESTION_MAX_MARKS,
        runtimeMs: 0,
        status: "Not Submitted",
        source: "NONE",
      });
      continue;
    }

    if (isPending) {
      anyPending = true;
      aggTotalHidden += dbHiddenTotal;
      breakdown.push({
        questionId: eq.questionId,
        title: eq.question.title,
        language: latestSub.language,
        verdict: latestSub.verdict,
        passedHidden: null,
        totalHidden: dbHiddenTotal,
        rawMarks: 0,
        marksAwarded: null,
        maxMarks: CODING_QUESTION_MAX_MARKS,
        runtimeMs: latestSub.runtimeMs ?? 0,
        status: "Evaluation Pending",
        source: "NONE",
      });
      continue;
    }

    let passedH = 0;
    let totalH = dbHiddenTotal;
    let source: QuestionGradeResult["source"] = "NONE";

    if (hiddenEvals.length > 0) {
      // Priority 1: Authoritative staff-browser hidden test evaluation rows
      totalH = dbHiddenTotal > 0 ? dbHiddenTotal : hiddenEvals.length;
      passedH = hiddenEvals.filter((h) => h.status === "PASS").length;
      source = "HIDDEN_EVAL";
    } else if (hiddenCaseRows.length > 0) {
      // Priority 2: Per-case execution records filtered strictly to HIDDEN, non-SAMPLE tests
      totalH = dbHiddenTotal > 0 ? dbHiddenTotal : hiddenCaseRows.length;
      passedH = hiddenCaseRows.filter((cr) => cr.verdict === "Accepted").length;
      source = "CASE_RESULTS";
    } else if (dbHiddenTotal > 0 && latestSub.totalTests === dbHiddenTotal) {
      // Priority 3: Submission aggregate ONLY when denominator matches exact hidden count (no sample mixing)
      totalH = dbHiddenTotal;
      passedH = Math.min(dbHiddenTotal, Math.max(0, latestSub.passedTests));
      source = "SUBMISSION_HIDDEN_ONLY";
    } else {
      // Legacy mixed sample+hidden aggregate without per-case breakdown: do NOT award inflated sample-counted marks
      totalH = dbHiddenTotal;
      passedH = 0;
      source = "NONE";
    }

    anyEvaluated = true;
    const scored = computeFixedTenMarkScore(passedH, totalH);
    aggPassedHidden += scored.passedHidden;
    aggTotalHidden += totalH;
    totalCodingRaw += scored.rawMarks;

    breakdown.push({
      questionId: eq.questionId,
      title: eq.question.title,
      language: latestSub.language,
      verdict: latestSub.verdict,
      passedHidden: scored.passedHidden,
      totalHidden: totalH,
      rawMarks: scored.rawMarks,
      marksAwarded: scored.displayMarks,
      maxMarks: CODING_QUESTION_MAX_MARKS,
      runtimeMs: latestSub.runtimeMs ?? 0,
      status: "Evaluated",
      source,
    });
  }

  const totalCodingMarks = roundMarks2(totalCodingRaw);
  const nonCodingMarksEarned = roundMarks2(nonCodingRaw);
  const finalScore = codingCount === examQuestions.length
    ? totalCodingMarks
    : roundMarks2(totalCodingRaw + nonCodingRaw);
  const percentage =
    dynamicTotalMarks > 0
      ? Math.round((finalScore / dynamicTotalMarks) * 10000) / 100
      : 0;

  return {
    dynamicTotalMarks,
    maxCodingMarks,
    maxNonCodingMarks,
    codingQuestionCount: codingCount,
    passedHiddenTotal: anyPending && !anyEvaluated ? null : aggPassedHidden,
    requiredHiddenTotal: aggTotalHidden,
    totalCodingMarks,
    nonCodingMarksEarned,
    finalScore,
    percentage,
    evaluationStatus: anyPending
      ? "Evaluation Pending"
      : anyEvaluated
      ? "Evaluated"
      : codingCount > 0
      ? "Not Submitted"
      : "N/A",
    breakdown,
  };
}
