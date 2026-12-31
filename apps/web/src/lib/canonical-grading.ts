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
  submissionSeq?: number;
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
  selectedSubmissionId?: string | null;
  selectedSubmissionSeq?: number | null;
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
  gradingRulesJson?: unknown;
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
  gradingPolicy?: "BEST_SUBMISSION" | "LATEST_SUBMISSION";
}): AttemptCanonicalGrades {
  const { codeSubmissions, answers, evaluationJobs = [], snapshot } = params;
  const snapRules = (snapshot?.gradingRulesJson && typeof snapshot.gradingRulesJson === "object")
    ? (snapshot.gradingRulesJson as Record<string, unknown>)
    : {};
  const policy: "BEST_SUBMISSION" | "LATEST_SUBMISSION" =
    params.gradingPolicy ??
    (snapRules.gradingPolicy === "BEST_SUBMISSION" ? "BEST_SUBMISSION" : "LATEST_SUBMISSION");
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
    const qSubs = codeSubmissions.filter((s) => s.questionId === eq.questionId);
    const latestSub =
      qSubs.find((s) => s.isFinal) ??
      qSubs[0] ??
      null;

    // Evaluate a single submission independently (never combine passed tests across versions)
    function evaluateCandidate(sub: SubmissionForGrading) {
      const job = evaluationJobs.find((j) => j.submissionId === sub.id) ?? null;
      const hiddenEvals = job?.hiddenEvaluations ?? [];
      const hiddenCaseRows = (sub.caseResults ?? []).filter(
        (cr) => cr.testCase.isHidden && !cr.testCase.isSample
      );
      const pending =
        (job && ["PENDING", "PROCESSING", "RETRY_PENDING", "QUOTA_PAUSED"].includes(job.status)) ||
        (hiddenEvals.length === 0 &&
          hiddenCaseRows.length === 0 &&
          (sub.verdict === "Queued" || sub.verdict === "Pending Evaluation"));
      if (pending) return { sub, pending: true as const, source: "NONE" as const, passedH: 0, totalH: dbHiddenTotal, hiddenEvals, hiddenCaseRows };
      if (hiddenEvals.length > 0) {
        return {
          sub,
          pending: false as const,
          source: "HIDDEN_EVAL" as const,
          passedH: hiddenEvals.filter((h) => h.status === "PASS").length,
          totalH: dbHiddenTotal > 0 ? dbHiddenTotal : hiddenEvals.length,
          hiddenEvals,
          hiddenCaseRows,
        };
      }
      if (hiddenCaseRows.length > 0) {
        return {
          sub,
          pending: false as const,
          source: "CASE_RESULTS" as const,
          passedH: hiddenCaseRows.filter((cr) => cr.verdict === "Accepted").length,
          totalH: dbHiddenTotal > 0 ? dbHiddenTotal : hiddenCaseRows.length,
          hiddenEvals,
          hiddenCaseRows,
        };
      }
      return { sub, pending: false as const, source: "NONE" as const, passedH: 0, totalH: dbHiddenTotal, hiddenEvals, hiddenCaseRows };
    }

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

    let chosen = evaluateCandidate(latestSub);
    if (policy === "BEST_SUBMISSION" && qSubs.length > 1) {
      // Deduplicate identical (language, code) submissions just like ENQUEUE does
      const dedupedSubs: SubmissionForGrading[] = [];
      const seenCode = new Set<string>();
      for (const s of [...qSubs].sort((a, b) => (a.submissionSeq ?? 0) - (b.submissionSeq ?? 0))) {
        const key = `${s.language}:${(s as { code?: string }).code ?? s.id}`;
        if (seenCode.has(key)) continue;
        seenCode.add(key);
        dedupedSubs.push(s);
      }
      const evaluated = dedupedSubs.map(evaluateCandidate);
      const anySubPending = evaluated.some((e) => e.pending);
      const withEvidence = evaluated.filter((e) => !e.pending && e.source !== "NONE");
      if (withEvidence.length > 0) {
        withEvidence.sort((a, b) => {
          const sa = computeFixedTenMarkScore(a.passedH, a.totalH).rawMarks;
          const sb = computeFixedTenMarkScore(b.passedH, b.totalH).rawMarks;
          if (sb !== sa) return sb - sa;
          return (a.sub.submissionSeq ?? 0) - (b.sub.submissionSeq ?? 0);
        });
        chosen = withEvidence[0];
        if (anySubPending) {
          // Wait until every distinct submission finishes before finalizing Best Submission
          chosen = { ...chosen, pending: true as const, source: "NONE" as const };
        }
      }
    }

    const activeSub = chosen.sub;
    const isPending = chosen.pending;

    if (isPending) {
      anyPending = true;
      aggTotalHidden += dbHiddenTotal;
      breakdown.push({
        questionId: eq.questionId,
        title: eq.question.title,
        language: activeSub.language,
        verdict: activeSub.verdict,
        passedHidden: null,
        totalHidden: dbHiddenTotal,
        rawMarks: 0,
        marksAwarded: null,
        maxMarks: CODING_QUESTION_MAX_MARKS,
        runtimeMs: activeSub.runtimeMs ?? 0,
        status: "Evaluation Pending",
        source: "NONE",
        selectedSubmissionId: activeSub.id,
        selectedSubmissionSeq: activeSub.submissionSeq ?? null,
      });
      continue;
    }

    const { passedH, totalH, source, hiddenEvals, hiddenCaseRows } = chosen;

    if (source === "NONE") {
      anyPending = true;
      aggTotalHidden += dbHiddenTotal;
      breakdown.push({
        questionId: eq.questionId,
        title: eq.question.title,
        language: activeSub.language,
        verdict: "Evaluation Blocked",
        passedHidden: null,
        totalHidden: dbHiddenTotal,
        rawMarks: 0,
        marksAwarded: null,
        maxMarks: CODING_QUESTION_MAX_MARKS,
        runtimeMs: activeSub.runtimeMs ?? 0,
        status: "Evaluation Blocked",
        source: "NONE",
        selectedSubmissionId: activeSub.id,
        selectedSubmissionSeq: activeSub.submissionSeq ?? null,
      });
      continue;
    }

    anyEvaluated = true;
    const scored = computeFixedTenMarkScore(passedH, totalH);
    const perCaseMax = totalH > 0 ? roundMarks2(CODING_QUESTION_MAX_MARKS / totalH) : 0;

    let officialVerdict: string;
    if (totalH > 0 && scored.passedHidden === totalH) {
      officialVerdict = "Accepted";
    } else if (scored.passedHidden > 0) {
      officialVerdict = "Partially Correct";
    } else if (
      /compilation error/i.test(activeSub.verdict) ||
      /runtime error/i.test(activeSub.verdict) ||
      /time limit exceeded/i.test(activeSub.verdict) ||
      /evaluation blocked|execution unavailable/i.test(activeSub.verdict)
    ) {
      officialVerdict = activeSub.verdict;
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
      language: activeSub.language,
      verdict: officialVerdict,
      passedHidden: scored.passedHidden,
      totalHidden: totalH,
      rawMarks: scored.rawMarks,
      marksAwarded: scored.displayMarks,
      maxMarks: CODING_QUESTION_MAX_MARKS,
      runtimeMs: activeSub.runtimeMs ?? 0,
      status: "Evaluated",
      source,
      selectedSubmissionId: activeSub.id,
      selectedSubmissionSeq: activeSub.submissionSeq ?? null,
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
