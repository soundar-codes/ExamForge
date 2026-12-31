"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { GradientProgressBar, LoadingSpinner, TableSkeleton } from "@/components/ui/loading";
import { getBrowserRuntimeCapability, preloadBrowserRuntimes, runBrowserSampleCases } from "@/lib/browser-runner";

interface HiddenTestEvidenceItem {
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
}

interface CodingBreakdownItem {
  questionId: string;
  title: string;
  language: string | null;
  verdict: string;
  passedHidden: number | null;
  totalHidden: number;
  marksAwarded: number | null;
  maxMarks: number;
  runtimeMs: number;
  status: string;
  hiddenCases?: HiddenTestEvidenceItem[];
}

interface CodingSummary {
  questionCount: number;
  passedHidden: number | null;
  totalHidden: number;
  totalCodingMarks: number | null;
  maxCodingMarks: number;
  evaluationStatus: string;
  breakdown: CodingBreakdownItem[];
}

interface McqBreakdownItem {
  questionId: string;
  title: string;
  statement: string;
  type: "MCQ_SINGLE" | "MCQ_MULTI";
  status: "Correct" | "Incorrect" | "Unanswered";
  options: { id: string; label: string; isCorrect: boolean; selected: boolean }[];
  selectedLabels: string[];
  correctLabels: string[];
  marksAwarded: number;
  maxMarks: number;
  overrideScore: number | null;
  overrideReason: string | null;
}

interface McqSummary {
  totalMcqs: number;
  attempted: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  marksEarned: number;
  maxMarks: number;
  breakdown: McqBreakdownItem[];
}

interface AttemptResult {
  id: string;
  status: string;
  totalScore: number;
  percentage: number;
  evaluationStatus?: string;
  questionsSubmitted?: number;
  questionsFullySolved?: number;
  violationCount: number;
  riskScore: number;
  riskBand: "Low" | "Medium" | "High";
  focusCorrelations?: { submissionId: string; focusEventType: string; secondsBeforeSubmit: number }[];
  timeTakenSec: number;
  student: { rollNumber?: string | null; user: { fullName: string; email: string } };
  proctorEvents: { id: string; eventType: string; severity: string; occurredAt: string }[];
  answers: { questionId: string; questionTitle?: string; score: number; overrideScore: number | null; overrideReason: string | null }[];
  codingSummary?: CodingSummary;
  mcqSummary?: McqSummary;
}

interface ItemAnalysisRow {
  questionId: string;
  title: string;
  type: string;
  marks: number;
  solveRate: number;
  discriminationIndex: number;
}

interface PlagiarismRow {
  id: string;
  similarity: number;
  submissionAId: string;
  submissionBId: string;
  question: { title: string };
}

export default function ExamResultsPage() {
  const params = useParams<{ id: string }>();
  const examId = params.id;

  const [exam, setExam] = useState<{ title: string; totalMarks: number; resultsPublished: boolean } | null>(null);
  const [attempts, setAttempts] = useState<AttemptResult[]>([]);
  const [items, setItems] = useState<ItemAnalysisRow[]>([]);
  const [plagiarism, setPlagiarism] = useState<PlagiarismRow[]>([]);
  const [selectedAttempt, setSelectedAttempt] = useState<AttemptResult | null>(null);
  const [overrideScore, setOverrideScore] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [autoEval, setAutoEval] = useState<{
    running: boolean;
    completed: number;
    total: number;
    remaining: number;
    currentLabel: string;
    elapsedSec: number;
    error: string | null;
  }>({ running: false, completed: 0, total: 0, remaining: 0, currentLabel: "", elapsedSec: 0, error: null });
  const autoEvalStartedRef = useRef(false);

  async function load(silent = false) {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`/api/admin/exams/${examId}/results`);
      if (res.ok) {
        const d = await res.json();
        setExam(d.exam);
        setAttempts(d.attempts ?? []);
        setItems(d.itemAnalysis ?? []);
        setPlagiarism(d.plagiarismMatches ?? []);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  async function runAutoEvaluation() {
    if (autoEvalStartedRef.current) return;
    autoEvalStartedRef.current = true;
    const t0 = Date.now();
    const tick = window.setInterval(() => {
      setAutoEval((prev) => ({ ...prev, elapsedSec: Math.floor((Date.now() - t0) / 1000) }));
    }, 1000);

    try {
      await fetch(`/api/teacher/exams/${examId}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ENQUEUE" }),
      }).catch(() => {});

      const evalRes = await fetch(`/api/teacher/exams/${examId}/evaluate`);
      if (!evalRes.ok) return;
      const evalData = await evalRes.json();
      const allJobs = (evalData.jobs ?? []) as {
        id: string;
        status: string;
        attempt: { student: { user: { fullName: string } } };
        question: {
          id: string;
          title: string;
          difficulty: string;
          statement: string;
          constraints: string | null;
          executionMode: string;
          functionName: string | null;
          parametersJson: unknown;
          returnType: string;
          dataStructures: string[];
          comparisonMode: string;
          testCases: { id: string; input: string; expectedOutput: string }[];
        };
        submission: { id: string; language: string; code: string };
      }[];

      const pending = allJobs.filter((j) => j.status === "PENDING" || j.status === "RETRY_PENDING");
      if (pending.length === 0) return;

      const langs = Array.from(new Set(pending.map((j) => j.submission.language)));
      setAutoEval({
        running: true,
        completed: allJobs.length - pending.length,
        total: allJobs.length,
        remaining: pending.length,
        currentLabel: `Initializing compiler runtime(s): ${langs.join(", ")}…`,
        elapsedSec: 0,
        error: null,
      });

      await preloadBrowserRuntimes(langs).catch(() => {});

      let doneCount = allJobs.length - pending.length;
      let remCount = pending.length;

      for (const job of pending) {
        const cap = getBrowserRuntimeCapability(job.submission.language);
        const hidden = job.question.testCases || [];
        if (!cap.supported || hidden.length === 0) {
          remCount--;
          continue;
        }
        // Atomic lease claim so multiple open teacher tabs never execute the same job concurrently
        const claimRes = await fetch(`/api/teacher/exams/${examId}/evaluate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "CLAIM", jobId: job.id }),
        }).catch(() => null);
        if (!claimRes || claimRes.status === 409) {
          remCount--;
          continue;
        }
        setAutoEval((prev) => ({
          ...prev,
          running: true,
          completed: doneCount,
          remaining: remCount,
          currentLabel: `Evaluating ${job.attempt.student.user.fullName} — ${job.question.title} (${job.submission.language})…`,
        }));

        const qSpec =
          job.question.executionMode === "FUNCTION" && job.question.functionName
            ? {
                id: job.question.id,
                schemaVersion: 1,
                harnessVersion: "1.0",
                diagramConfig: { type: "ARRAY_TRANSFORMATION" as any },
                title: job.question.title,
                difficulty: (job.question.difficulty as "Easy" | "Medium" | "Hard") || "Medium",
                category: "Algorithms",
                description: job.question.statement || "",
                constraints: job.question.constraints || "",
                executionMode: "FUNCTION" as const,
                functionName: job.question.functionName,
                parameters: Array.isArray(job.question.parametersJson)
                  ? (job.question.parametersJson as { name: string; type: any }[])
                  : [],
                returnType: (job.question.returnType as any) || "int",
                dataStructures: (job.question.dataStructures as any[]) || [],
                comparisonMode: (job.question.comparisonMode as any) || "EXACT",
              }
            : null;

        let runRes = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          const candidate = await runBrowserSampleCases({
            language: job.submission.language,
            code: job.submission.code,
            cases: hidden.map((tc) => ({ id: tc.id, input: tc.input, expectedOutput: tc.expectedOutput })),
            timeLimitMs: 4000,
            questionSpec: qSpec,
          });
          if (candidate.verdict !== "Runtime Unavailable" && (!candidate.supported || candidate.results.length > 0)) {
            runRes = candidate;
            break;
          }
          if (attempt === 1) await preloadBrowserRuntimes([job.submission.language]).catch(() => {});
        }

        if (!runRes) {
          setAutoEval((prev) => ({
            ...prev,
            error: `Runtime unavailable for ${job.submission.language} on ${job.question.title}. Job kept Pending (not penalized).`,
          }));
          continue;
        }

        await fetch(`/api/teacher/exams/${examId}/evaluate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "SAVE_STAFF_BROWSER_RESULTS",
            jobId: job.id,
            caseResults: runRes.results.map((r, idx) => {
              const isPass = r.verdict === "Sample Passed";
              const caseVerdict = isPass
                ? "PASS"
                : r.verdict === "Time Limit Exceeded"
                ? "TIME_LIMIT_EXCEEDED"
                : r.verdict === "Runtime Error"
                ? "RUNTIME_ERROR"
                : "WRONG_ANSWER";
              return {
                testCaseId: hidden[idx]?.id || "",
                actualOutput: r.actualOutput,
                status: isPass ? "PASS" : "FAIL",
                caseVerdict,
                stderr: (r.stderr || "").slice(0, 4000),
                runtimeMs: r.runtimeMs,
                explanation: r.stderr ? `stderr: ${r.stderr.slice(0, 200)}` : r.verdict,
              };
            }),
          }),
        });

        doneCount++;
        remCount--;
        setAutoEval((prev) => ({
          ...prev,
          completed: doneCount,
          remaining: remCount,
        }));
        await load(true);
      }
    } finally {
      window.clearInterval(tick);
      setAutoEval((prev) => ({ ...prev, running: false, currentLabel: "" }));
    }
  }

  useEffect(() => {
    load().then(() => {
      void runAutoEvaluation();
    });
  }, [examId]);

  async function togglePublish() {
    setActionError(null);
    const res = await fetch(`/api/admin/exams/${examId}/results`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "PUBLISH", published: !exam?.resultsPublished }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      setActionError(err?.error || "Cannot publish results until all required evaluations finish.");
    }
    load(true);
  }

  async function runPlagiarism() {
    await fetch(`/api/admin/exams/${examId}/plagiarism`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threshold: 0.75 }),
    });
    load();
  }

  async function submitOverride(attemptId: string, questionId: string) {
    if (!overrideReason.trim()) return;
    await fetch(`/api/admin/exams/${examId}/results`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "OVERRIDE_MARK",
        attemptId,
        questionId,
        overrideScore: Number(overrideScore),
        reason: overrideReason,
      }),
    });
    setOverrideScore("");
    setOverrideReason("");
    load();
  }

  const filtered = attempts.filter(
    (a) =>
      a.student.user.fullName.toLowerCase().includes(search.toLowerCase()) ||
      a.student.user.email.toLowerCase().includes(search.toLowerCase())
  );

  const hasPendingEvaluations =
    autoEval.running ||
    attempts.some(
      (a) =>
        a.codingSummary?.evaluationStatus === "Evaluation Pending" ||
        a.codingSummary?.evaluationStatus === "Evaluation Blocked"
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{exam?.title || "Exam Results"}</h2>
          <p className="text-xs text-muted-foreground">
            {attempts.length} attempts • Total Marks: {exam?.totalMarks ?? 0}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={exam?.resultsPublished ? "outline" : "default"}
            onClick={togglePublish}
            disabled={!exam?.resultsPublished && hasPendingEvaluations}
            title={!exam?.resultsPublished && hasPendingEvaluations ? "Complete all pending evaluations before publishing" : undefined}
          >
            {exam?.resultsPublished
              ? "Unpublish Results"
              : hasPendingEvaluations
              ? "Evaluating… (Publish Locked)"
              : "Publish Results"}
          </Button>
          <Button size="sm" variant="outline" onClick={runPlagiarism}>
            Run Plagiarism Check
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=csv`}>Export CSV</a>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=pdf`} target="_blank" rel="noreferrer">
              PDF / Print Report
            </a>
          </Button>
        </div>
      </div>

      {(autoEval.running || autoEval.error) && (
        <Card className="border-primary/40 bg-primary/5">
          <CardContent className="py-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="font-semibold flex items-center gap-2">
                {autoEval.running ? <LoadingSpinner label="Automatic Hidden-Test Evaluation Running" /> : "Evaluation Status"}
              </div>
              <div className="font-mono text-xs text-muted-foreground">
                Completed: {autoEval.completed}/{autoEval.total} • Remaining: {autoEval.remaining} • Elapsed: {autoEval.elapsedSec}s
              </div>
            </div>
            {autoEval.total > 0 && (
              <GradientProgressBar
                value={autoEval.completed}
                max={autoEval.total}
                label={autoEval.currentLabel || `${autoEval.completed}/${autoEval.total} evaluated`}
              />
            )}
            <p className="text-[11px] text-muted-foreground">
              Staff-browser evaluation runs in this authorized tab (keep open until complete; progress is saved after every job and resumes safely on refresh).
            </p>
            {autoEval.error && <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">{autoEval.error}</p>}
          </CardContent>
        </Card>
      )}
      {actionError && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="py-3 text-xs text-destructive font-medium">{actionError}</CardContent>
        </Card>
      )}

      {/* Leaderboard */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Leaderboard & Risk Signals</CardTitle>
          <Input placeholder="Filter student..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-3">Rank</th>
                  <th className="py-2 pr-3">Student</th>
                  <th className="py-2 pr-3">Reg No</th>
                  <th className="py-2 pr-3">Hidden Tests Passed</th>
                  <th className="py-2 pr-3">Coding Marks</th>
                  <th className="py-2 pr-3">MCQ (C/I/U)</th>
                  <th className="py-2 pr-3">MCQ Marks</th>
                  <th className="py-2 pr-3">Evaluation Status</th>
                  <th className="py-2 pr-3">Final Score</th>
                  <th className="py-2 pr-3">Violations</th>
                  <th className="py-2 pr-3">Risk Priority</th>
                  <th className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={12} className="py-4">
                      <TableSkeleton rows={4} cols={6} />
                    </td>
                  </tr>
                ) : filtered.map((a, idx) => {
                  const evalStatus =
                    a.evaluationStatus || a.codingSummary?.evaluationStatus || "Evaluated";
                  const isPending =
                    evalStatus === "Pending" ||
                    evalStatus === "Evaluating" ||
                    evalStatus === "Evaluation Pending" ||
                    evalStatus === "Evaluation Blocked";
                  return (
                  <tr key={a.id} className="border-b border-border/60">
                    <td className="py-2 pr-3 font-mono">{isPending ? "—" : `#${idx + 1}`}</td>
                    <td className="py-2 pr-3">
                      <div className="font-medium">{a.student.user.fullName}</div>
                      <div className="text-xs text-muted-foreground">{a.student.user.email}</div>
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs">{a.student.rollNumber || "—"}</td>
                    <td className="py-2 pr-3 font-mono text-xs">
                      {a.codingSummary && a.codingSummary.questionCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => setSelectedAttempt(a)}
                          className="text-primary hover:underline font-semibold cursor-pointer"
                          title="Inspect question-wise hidden tests"
                        >
                          {a.codingSummary.passedHidden === null
                            ? "Pending"
                            : `${a.codingSummary.passedHidden}/${a.codingSummary.totalHidden}`}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-xs">
                      {a.codingSummary && a.codingSummary.questionCount > 0
                        ? isPending || a.codingSummary.totalCodingMarks === null
                          ? "Pending"
                          : `${a.codingSummary.totalCodingMarks}/${a.codingSummary.maxCodingMarks}`
                        : "—"}
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs whitespace-nowrap">
                      {a.mcqSummary && a.mcqSummary.totalMcqs > 0 ? (
                        <span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{a.mcqSummary.correct}</span>
                          {" / "}
                          <span className="text-destructive font-semibold">{a.mcqSummary.incorrect}</span>
                          {" / "}
                          <span className="text-muted-foreground">{a.mcqSummary.unanswered}</span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-xs">
                      {a.mcqSummary && a.mcqSummary.totalMcqs > 0
                        ? `${a.mcqSummary.marksEarned}/${a.mcqSummary.maxMarks}`
                        : "—"}
                    </td>
                    <td className="py-2 pr-3">
                      {isPending ? (
                        <Badge variant="warning">
                          <LoadingSpinner label={evalStatus === "Evaluation Pending" ? "Pending" : evalStatus} />
                        </Badge>
                      ) : (
                        <Badge variant="secondary">{evalStatus}</Badge>
                      )}
                    </td>
                    <td className="py-2 pr-3 font-semibold">
                      {isPending ? "Pending" : `${a.totalScore} / ${exam?.totalMarks} (${a.percentage}%)`}
                    </td>
                    <td className="py-2 pr-3">{a.violationCount}</td>
                    <td className="py-2 pr-3">
                      <Badge variant={a.riskBand === "High" ? "destructive" : a.riskBand === "Medium" ? "warning" : "secondary"}>
                        {a.riskBand} ({a.riskScore})
                      </Badge>
                    </td>
                    <td className="py-2">
                      <Button size="sm" variant="ghost" onClick={() => setSelectedAttempt(a)}>
                        Inspect
                      </Button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {selectedAttempt && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Student Detail: {selectedAttempt.student.user.fullName}</CardTitle>
            <Button size="sm" variant="ghost" onClick={() => setSelectedAttempt(null)}>Close</Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {selectedAttempt.codingSummary && selectedAttempt.codingSummary.breakdown.length > 0 && (
              <div className="space-y-2.5 border-b border-border pb-4">
                <div className="flex items-center justify-between text-sm">
                  <h4 className="font-semibold">Coding Evaluation &amp; Hidden Test Breakdown</h4>
                  <span className="font-mono text-xs text-muted-foreground">
                    Total Coding: {selectedAttempt.codingSummary.totalCodingMarks ?? "Pending"}/{selectedAttempt.codingSummary.maxCodingMarks} • Aggregate Hidden: {selectedAttempt.codingSummary.passedHidden ?? "Pending"}/{selectedAttempt.codingSummary.totalHidden}
                  </span>
                </div>
                <div className="grid md:grid-cols-2 gap-3">
                  {selectedAttempt.codingSummary.breakdown.map((b) => (
                    <div key={b.questionId} className="rounded-lg border border-border bg-muted/20 p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{b.title}</span>
                        <Badge variant={b.status === "Evaluated" ? "secondary" : "warning"}>{b.status}</Badge>
                      </div>
                      <div className="text-muted-foreground">
                        Language: <strong>{b.language || "—"}</strong> • Verdict: <strong>{b.verdict}</strong> • Runtime: {b.runtimeMs}ms
                      </div>
                      {b.passedHidden !== null && b.totalHidden > 0 ? (
                        <GradientProgressBar
                          value={b.passedHidden}
                          max={b.totalHidden}
                          label={`Hidden Tests: ${b.passedHidden}/${b.totalHidden} → ${b.marksAwarded}/${b.maxMarks} marks`}
                        />
                      ) : (
                        <div className="text-amber-600 dark:text-amber-400">
                          {b.status === "Evaluation Pending" ? "Background evaluation pending…" : "No evaluated hidden test cases yet."}
                        </div>
                      )}
                      {b.hiddenCases && b.hiddenCases.length > 0 && (
                        <details className="mt-2 rounded border border-border bg-background/60 p-2">
                          <summary className="cursor-pointer font-semibold text-primary select-none">
                            Inspect Hidden Test Evidence ({b.hiddenCases.length} cases)
                          </summary>
                          <div className="mt-2 overflow-x-auto">
                            <table className="w-full text-[11px] font-mono">
                              <thead>
                                <tr className="border-b border-border text-left text-muted-foreground">
                                  <th className="py-1 pr-2">#</th>
                                  <th className="py-1 pr-2">Input</th>
                                  <th className="py-1 pr-2">Expected</th>
                                  <th className="py-1 pr-2">Actual</th>
                                  <th className="py-1 pr-2">Verdict</th>
                                  <th className="py-1 pr-2">Marks</th>
                                  <th className="py-1 pr-2">Time</th>
                                  <th className="py-1">Reason</th>
                                </tr>
                              </thead>
                              <tbody>
                                {b.hiddenCases.map((hc) => (
                                  <tr key={`${b.questionId}-${hc.caseNumber}`} className="border-b border-border/40 align-top">
                                    <td className="py-1 pr-2">{hc.caseNumber}</td>
                                    <td className="py-1 pr-2 whitespace-pre-wrap max-w-[140px]">{hc.input || "—"}</td>
                                    <td className="py-1 pr-2 whitespace-pre-wrap max-w-[140px]">{hc.expectedOutput || "—"}</td>
                                    <td className="py-1 pr-2 whitespace-pre-wrap max-w-[140px]">{hc.actualOutput || "—"}</td>
                                    <td className="py-1 pr-2">
                                      <Badge variant={hc.status === "PASS" ? "success" : "destructive"}>{hc.status}</Badge>
                                    </td>
                                    <td className="py-1 pr-2">{hc.marksAwarded}/{hc.maxMarks}</td>
                                    <td className="py-1 pr-2">{hc.runtimeMs}ms</td>
                                    <td className="py-1 text-muted-foreground">{hc.failureReason || "—"}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {selectedAttempt.mcqSummary && selectedAttempt.mcqSummary.breakdown.length > 0 && (
              <div className="space-y-3 border-b border-border pb-4" data-testid="mcq-breakdown-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <h4 className="font-semibold">MCQ Evaluation Breakdown</h4>
                  <span className="font-mono text-xs text-muted-foreground">
                    Marks: <strong>{selectedAttempt.mcqSummary.marksEarned}/{selectedAttempt.mcqSummary.maxMarks}</strong>
                    {" • "}Attempted: {selectedAttempt.mcqSummary.attempted}/{selectedAttempt.mcqSummary.totalMcqs}
                    {" • "}<span className="text-emerald-600 dark:text-emerald-400 font-semibold">Correct: {selectedAttempt.mcqSummary.correct}</span>
                    {" • "}<span className="text-destructive font-semibold">Incorrect: {selectedAttempt.mcqSummary.incorrect}</span>
                    {" • "}Unanswered: {selectedAttempt.mcqSummary.unanswered}
                  </span>
                </div>
                <div className="grid md:grid-cols-2 gap-3">
                  {selectedAttempt.mcqSummary.breakdown.map((m, idx) => (
                    <div
                      key={m.questionId}
                      className={`rounded-lg border p-3 text-xs space-y-2 ${
                        m.status === "Correct"
                          ? "border-emerald-500/40 bg-emerald-500/5"
                          : m.status === "Incorrect"
                          ? "border-destructive/40 bg-destructive/5"
                          : "border-border bg-muted/20"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold leading-snug">{idx + 1}. {m.statement || m.title}</span>
                        <Badge
                          variant={m.status === "Correct" ? "success" : m.status === "Incorrect" ? "destructive" : "secondary"}
                        >
                          {m.status}
                        </Badge>
                      </div>
                      <div className="space-y-1">
                        {m.options.map((opt) => (
                          <div
                            key={opt.id}
                            className={`flex items-center justify-between rounded px-2 py-1 border ${
                              opt.isCorrect
                                ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-medium"
                                : opt.selected
                                ? "border-destructive/50 bg-destructive/10 text-destructive"
                                : "border-border/50 text-muted-foreground"
                            }`}
                          >
                            <span>{opt.label}</span>
                            <span className="text-[10px] font-semibold">
                              {opt.selected && opt.isCorrect
                                ? "Selected ✓"
                                : opt.isCorrect
                                ? "Correct Key"
                                : opt.selected
                                ? "Selected ✗"
                                : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1 border-t border-border/50">
                        <span>Marks: <strong className="text-foreground">{m.marksAwarded} / {m.maxMarks}</strong></span>
                        <span>Student: {m.selectedLabels.length ? m.selectedLabels.join(", ") : "Unanswered"}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <h4 className="text-sm font-semibold">Answers &amp; Mark Override</h4>
                {selectedAttempt.answers.map((ans) => (
                  <div key={ans.questionId} className="border border-border rounded p-2 text-xs space-y-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium truncate">{ans.questionTitle || ans.questionId.slice(0, 8)}</span>
                      <span className="whitespace-nowrap">Score: {ans.overrideScore ?? ans.score} {ans.overrideReason ? `(Overridden: ${ans.overrideReason})` : ""}</span>
                    </div>
                    <div className="flex gap-2">
                      <Input placeholder="New score" className="h-7 text-xs w-24" value={overrideScore} onChange={(e) => setOverrideScore(e.target.value)} />
                      <Input placeholder="Mandatory reason" className="h-7 text-xs" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
                      <Button size="sm" variant="outline" onClick={() => submitOverride(selectedAttempt.id, ans.questionId)}>
                        Override
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <h4 className="text-sm font-semibold">Violation Timeline ({selectedAttempt.proctorEvents.length})</h4>
                {selectedAttempt.focusCorrelations && selectedAttempt.focusCorrelations.length > 0 && (
                  <div className="border border-amber-500/50 bg-amber-500/10 rounded p-2 text-xs">
                    <strong>Focus-Return Before Submission (Review Signal Only):</strong>{" "}
                    {selectedAttempt.focusCorrelations.length} submission(s) occurred within 60s of returning from focus loss.
                  </div>
                )}
                {selectedAttempt.proctorEvents.map((ev) => (
                  <div key={ev.id} className="border border-border rounded p-2 text-xs flex justify-between">
                    <span>{ev.eventType} ({ev.severity})</span>
                    <span className="text-muted-foreground">{new Date(ev.occurredAt).toLocaleTimeString()}</span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle>Per-Question Item Analysis</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {items.map((it) => (
              <div key={it.questionId} className="flex items-center justify-between border border-border rounded p-2.5 text-xs">
                <div>
                  <div className="font-medium">{it.title}</div>
                  <div className="text-muted-foreground">{it.type} • {it.marks} pts</div>
                </div>
                <div className="text-right">
                  <div>Full Solve Rate: <strong>{it.solveRate}%</strong></div>
                  <div className="text-muted-foreground">Discrimination: {it.discriminationIndex}</div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Code Plagiarism Matches ({plagiarism.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {plagiarism.length === 0 && <p className="text-xs text-muted-foreground">No matches above threshold (0.75).</p>}
            {plagiarism.map((p) => (
              <div key={p.id} className="flex items-center justify-between border border-border rounded p-2.5 text-xs">
                <div>
                  <div className="font-medium">{p.question.title}</div>
                  <div className="text-muted-foreground">{p.submissionAId.slice(0, 8)} vs {p.submissionBId.slice(0, 8)}</div>
                </div>
                <Badge variant="destructive">{Math.round(p.similarity * 100)}% similar</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
