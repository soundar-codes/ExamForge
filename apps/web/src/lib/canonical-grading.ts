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
    actualOutput?: string | null;
    runtimeMs?: number | null;
    testCase: {
      id?: string;
      position?: number;
      input?: string;
      expectedOutput?: string;
      isHidden: boolean;
      isSample: boolean;
    };
  }[];
}

export interface EvalJobForGrading {
  questionId: string;
  submissionId: string;
  status: string;
  hiddenEvaluations?: {
    testCaseId?: string;
    status: string;
    expectedOutput?: string;
    actualOrPredictedOutput?: string;
    marksAwarded?: number;
    maxMarks?: number;
    explanation?: string;
    testCase?: { position?: number; input?: string };
  }[];
}

export interface AnswerForGrading {
  questionId: string;
  score: number;
  overrideScore: number | null;
  isCorrect: boolean;
}

export interface HiddenTestEvidenceRow {
  caseNumber: number;
  testCaseId: string;
  input: string;
  expectedOutput: string;
  actualOutput: string;
  status: "PASS" | "FAIL";
  runtimeMs: number;
  marksAwarded: number;
  maxMarks: number;
  failureReason: string | null;
  source: "HIDDEN_EVAL" | "CASE_RESULTS";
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
  status: "Evaluated" | "Evaluation Pending" | "Evaluation Blocked" | "Not Submitted";
  source: "HIDDEN_EVAL" | "CASE_RESULTS" | "NONE";
  hiddenCases?: HiddenTestEvidenceRow[];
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

export interface ExamSnapshotLike {
  totalMarks: number;
  codingQuestionCount: number;
  maxCodingMarks: number;
  maxNonCodingMarks: number;
  questionsJson: unknown;
}

function examQuestionsFromSnapshot(
  snapshot: ExamSnapshotLike | null | undefined,
  liveExamQuestions: ExamQuestionMeta[]
): ExamQuestionMeta[] {
  if (!snapshot || !Array.isArray(snapshot.questionsJson) || snapshot.questionsJson.length === 0) {
    return liveExamQuestions;
  }
  return (snapshot.questionsJson as {
    questionId: string;
    title: string;
    type: string;
    maxMarks: number;
    requiredHiddenCount: number;
  }[]).map((sq) => ({
    questionId: sq.questionId,
    marks: sq.maxMarks,
    question: {
      id: sq.questionId,
      title: sq.title,
      type: sq.type,
      _count: { testCases: sq.requiredHiddenCount },
    },
  }));
}

/**
 * Single authoritative dynamic exam maximum marks calculator:
 * - Prefers immutable `ExamSnapshot` when frozen.
 * - Every CODING question carries EXACTLY 10 marks.
 * - Non-coding questions retain their configured marks.
 * - Never trusts stale `exam.totalMarks`.
 */
export function computeDynamicExamMaxMarks(
  examQuestions: ExamQuestionMeta[],
  snapshot?: ExamSnapshotLike | null
): {
  codingCount: number;
  maxCodingMarks: number;
  maxNonCodingMarks: number;
  dynamicTotalMarks: number;
} {
  const effectiveQuestions = examQuestionsFromSnapshot(snapshot, examQuestions);
  let codingCount = 0;
  let maxNonCodingMarks = 0;
  for (const eq of effectiveQuestions) {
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
 * - Prefers immutable `ExamSnapshot` when frozen so later edits/deletions cannot alter marks.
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
  snapshot?: ExamSnapshotLike | null;
}): AttemptCanonicalGrades {
  const { codeSubmissions, answers, evaluationJobs = [], snapshot } = params;
  const examQuestions = examQuestionsFromSnapshot(snapshot, params.examQuestions);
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
    } else {
      // STRICT INTEGRITY RULE: Never trust aggregate `latestSub.passedTests` without verified
      // per-case evidence (`HiddenTestEvaluation` or hidden `SubmissionCaseResult` rows).
      // Missing per-case evidence MUST stay Evaluation Blocked (NOT a finalized 0/10 Wrong Answer).
      anyPending = true;
      aggTotalHidden += dbHiddenTotal;
      breakdown.push({
        questionId: eq.questionId,
        title: eq.question.title,
        language: latestSub.language,
        verdict: "Evaluation Blocked",
        passedHidden: null,
        totalHidden: dbHiddenTotal,
        rawMarks: 0,
        marksAwarded: null,
        maxMarks: CODING_QUESTION_MAX_MARKS,
        runtimeMs: latestSub.runtimeMs ?? 0,
        status: "Evaluation Blocked",
        source: "NONE",
      });
      continue;
    }

    anyEvaluated = true;
    const scored = computeFixedTenMarkScore(passedH, totalH);
    const perCaseMax = totalH > 0 ? roundMarks2(CODING_QUESTION_MAX_MARKS / totalH) : 0;

    // Derive official verdict strictly from actual hidden-test execution counts
    let officialVerdict: string;
    if (totalH > 0 && scored.passedHidden === totalH) {
      officialVerdict = "Accepted";
    } else if (scored.passedHidden > 0) {
      officialVerdict = "Partially Correct";
    } else if (
      /compilation error/i.test(latestSub.verdict) ||
      /runtime error/i.test(latestSub.verdict) ||
      /time limit exceeded/i.test(latestSub.verdict) ||
      /evaluation blocked|execution unavailable/i.test(latestSub.verdict)
    ) {
      officialVerdict = latestSub.verdict;
    } else {
      officialVerdict = "Wrong Answer";
    }

    let hiddenCases: HiddenTestEvidenceRow[] | undefined;
    if (source === "HIDDEN_EVAL") {
      hiddenCases = [...hiddenEvals]
        .sort((a, b) => (a.testCase?.position ?? 0) - (b.testCase?.position ?? 0))
        .map((h, i) => {
          const isPass = h.status === "PASS";
          return {
            caseNumber: i + 1,
            testCaseId: h.testCaseId ?? "",
            input: h.testCase?.input ?? "",
            expectedOutput: h.expectedOutput ?? "",
            actualOutput: h.actualOrPredictedOutput ?? "",
            status: isPass ? "PASS" : "FAIL",
            runtimeMs: 0,
            marksAwarded: isPass ? perCaseMax : 0,
            maxMarks: perCaseMax,
            failureReason: isPass ? null : (h.explanation || "Output mismatch"),
            source: "HIDDEN_EVAL",
          };
        });
    } else if (source === "CASE_RESULTS") {
      hiddenCases = [...hiddenCaseRows]
        .sort((a, b) => (a.testCase.position ?? 0) - (b.testCase.position ?? 0))
        .map((cr, i) => {
          const isPass = cr.verdict === "Accepted";
          return {
            caseNumber: i + 1,
            testCaseId: cr.testCase.id ?? "",
            input: cr.testCase.input ?? "",
            expectedOutput: cr.testCase.expectedOutput ?? "",
            actualOutput: cr.actualOutput ?? "",
            status: isPass ? "PASS" : "FAIL",
            runtimeMs: cr.runtimeMs ?? 0,
            marksAwarded: isPass ? perCaseMax : 0,
            maxMarks: perCaseMax,
            failureReason: isPass ? null : cr.verdict,
            source: "CASE_RESULTS",
          };
        });
    }

    aggPassedHidden += scored.passedHidden;
    aggTotalHidden += totalH;
    totalCodingRaw += scored.rawMarks;

    breakdown.push({
      questionId: eq.questionId,
      title: eq.question.title,
      language: latestSub.language,
      verdict: officialVerdict,
      passedHidden: scored.passedHidden,
      totalHidden: totalH,
      rawMarks: scored.rawMarks,
      marksAwarded: scored.displayMarks,
      maxMarks: CODING_QUESTION_MAX_MARKS,
      runtimeMs: latestSub.runtimeMs ?? 0,
      status: "Evaluated",
      source,
      ...(hiddenCases ? { hiddenCases } : {}),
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
