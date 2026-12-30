"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import {
  CheckCircle2,
  Play,
  Pause,
  RotateCcw,
  RefreshCw,
  FileSpreadsheet,
  FileText,
  Download,
  AlertTriangle,
  Sparkles,
  ArrowLeft,
  Terminal,
  ShieldCheck,
} from "lucide-react";
import { getBrowserRuntimeCapability, runBrowserSampleCases, preloadBrowserRuntimes } from "@/lib/browser-runner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

interface RubricCriterionResult {
  name: string;
  awardedMarks: number;
  maximumMarks: number;
  reason: string;
}

interface AIEvalRecord {
  id: string;
  provider: string;
  model: string;
  totalMarks: number;
  criteriaJson: RubricCriterionResult[];
  estimatedTimeComplexity: string | null;
  estimatedSpaceComplexity: string | null;
  identifiedIssues: string[];
  uncertainties: string[];
  requiresStaffReview: boolean;
  evaluationMethod: string;
  overrides: {
    id: string;
    previousMarks: number;
    approvedMarks: number;
    reason: string;
    createdAt: string;
  }[];
}

interface HiddenTestCaseMeta {
  id: string;
  category: string;
  input: string;
  expectedOutput: string;
  weight: number;
  staffApproved: boolean;
  position: number;
}

interface HiddenTestEvalRow {
  id: string;
  testCaseId: string;
  expectedOutput: string;
  actualOrPredictedOutput: string;
  evaluationMethod: string;
  status: string;
  marksAwarded: number;
  maxMarks: number;
  explanation: string;
  staffVerified: boolean;
  staffNote: string | null;
  testCase: {
    id: string;
    category: string;
    input: string;
    weight: number;
    staffApproved: boolean;
    position: number;
  };
}

interface EvaluationJobRow {
  id: string;
  attemptId: string;
  questionId: string;
  submissionId: string;
  status: string;
  attempts: number;
  provider?: string;
  lastError: string | null;
  updatedAt: string;
  attempt: {
    id: string;
    totalScore: number;
    status: string;
    student: {
      rollNumber: string | null;
      department: string;
      yearOfStudy: number | null;
      section: string | null;
      user: { fullName: string; email: string };
    };
  };
  question: {
    id: string;
    title: string;
    difficulty?: string;
    statement?: string;
    constraints?: string | null;
    executionMode?: string;
    functionName?: string | null;
    parametersJson?: unknown;
    returnType?: string | null;
    dataStructures?: string[];
    comparisonMode?: string | null;
    testCases: HiddenTestCaseMeta[];
  };
  submission: {
    id: string;
    language: string;
    code: string;
    submittedAt: string;
    submissionSeq: number;
  };
  evaluations: AIEvalRecord[];
  hiddenEvaluations: HiddenTestEvalRow[];
}

interface CountsSummary {
  total: number;
  PENDING: number;
  PROCESSING: number;
  COMPLETED: number;
  RETRY_PENDING: number;
  QUOTA_PAUSED: number;
  FAILED: number;
  REVIEW_REQUIRED: number;
  APPROVED: number;
}

const STATUS_BADGE: Record<string, "default" | "secondary" | "success" | "warning" | "destructive"> = {
  PENDING: "secondary",
  PROCESSING: "default",
  COMPLETED: "success",
  APPROVED: "success",
  REVIEW_REQUIRED: "warning",
  RETRY_PENDING: "warning",
  QUOTA_PAUSED: "warning",
  FAILED: "destructive",
};

export default function TeacherExamEvaluatePage() {
  const params = useParams<{ id: string }>();
  const examId = params.id;

  const [exam, setExam] = useState<{
    id: string;
    title: string;
    totalMarks: number;
    resultsPublished: boolean;
    hiddenTestWeightPct?: number;
    aiLogicWeightPct?: number;
    revealHiddenTestsToStudents?: boolean;
  } | null>(null);
  const [counts, setCounts] = useState<CountsSummary | null>(null);
  const [jobs, setJobs] = useState<EvaluationJobRow[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [provider, setProvider] = useState<string>("deterministic_rubric");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [hiddenWeightPct, setHiddenWeightPct] = useState<number>(90);
  const [aiLogicWeightPct, setAiLogicWeightPct] = useState<number>(10);
  const [revealHidden, setRevealHidden] = useState<boolean>(false);

  const [finalScoreInput, setFinalScoreInput] = useState<string>("");
  const [overrideReason, setOverrideReason] = useState<string>("");

  const loadData = useCallback(async () => {
    try {
      const res = await fetch(`/api/teacher/exams/${examId}/evaluate`, { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setErrorMsg(err.error || "Failed to load evaluation queue");
        return;
      }
      const data = await res.json();
      setExam(data.exam);
      if (typeof data.exam?.hiddenTestWeightPct === "number") {
        setHiddenWeightPct(data.exam.hiddenTestWeightPct);
      }
      if (typeof data.exam?.aiLogicWeightPct === "number") {
        setAiLogicWeightPct(data.exam.aiLogicWeightPct);
      }
      if (typeof data.exam?.revealHiddenTestsToStudents === "boolean") {
        setRevealHidden(data.exam.revealHiddenTestsToStudents);
      }
      setCounts(data.counts);
      setJobs(data.jobs ?? []);
      setErrorMsg(null);
      if (!selectedJobId && data.jobs?.length > 0) {
        setSelectedJobId(data.jobs[0].id);
      }
    } catch {
      setErrorMsg("Network error loading evaluation queue");
    }
  }, [examId, selectedJobId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) || null,
    [jobs, selectedJobId]
  );

  useEffect(() => {
    if (!selectedJob) return;
    const latestEval = selectedJob.evaluations?.[0];
    const latestOverride = latestEval?.overrides?.[0];
    const defaultScore = latestOverride?.approvedMarks ?? latestEval?.totalMarks ?? 0;
    setFinalScoreInput(String(defaultScore));
    setOverrideReason(latestOverride?.reason || "Reviewed and verified by faculty");
  }, [selectedJob]);

  async function runAction(action: string, extra?: Record<string, unknown>) {
    setBusyAction(action);
    setBanner(null);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/teacher/exams/${examId}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, provider, ...extra }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(typeof data.error === "string" ? data.error : `${action} failed`);
      } else {
        if (action === "ENQUEUE") {
          setBanner(`Enqueued ${data.enqueued ?? 0} submission(s) into the post-exam evaluation queue.`);
        } else if (action === "PROCESS_BATCH") {
          const count = Array.isArray(data.processed) ? data.processed.length : 0;
          setBanner(`Processed ${count} job(s).`);
        } else if (action === "APPROVE") {
          setBanner(`Approved final marks (${data.approvedMarks}) and recalculated student attempt total.`);
        } else if (action === "UPDATE_POLICY") {
          setBanner(`Updated grading policy (${hiddenWeightPct}% Hidden Tests / ${aiLogicWeightPct}% AI Logic).`);
        } else if (action === "SAVE_STAFF_BROWSER_RESULTS") {
          setBanner(`Saved isolated staff-browser execution results (Total: ${data.totalMarks}).`);
        } else if (action === "VERIFY_HIDDEN_CASE") {
          setBanner("Hidden test case verification saved and total recalculated.");
        } else {
          setBanner(`Action ${action} completed.`);
        }
        await loadData();
      }
    } catch {
      setErrorMsg(`Failed to execute ${action}`);
    } finally {
      setBusyAction(null);
    }
  }

  async function runHiddenTestsInStaffBrowser(job: EvaluationJobRow) {
    const cap = getBrowserRuntimeCapability(job.submission.language);
    if (!cap.supported) {
      setErrorMsg(
        `Isolated staff-browser execution supports Python 3, C, C++17, Java 17, and JavaScript. "${job.submission.language}" is unsupported.`
      );
      return;
    }
    const hidden = job.question.testCases || [];
    if (hidden.length === 0) {
      setErrorMsg("This question has no hidden test cases configured.");
      return;
    }
    setBusyAction("STAFF_BROWSER_EXEC");
    setBanner(null);
    setErrorMsg(null);
    try {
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

      let runRes: Awaited<ReturnType<typeof runBrowserSampleCases>> | null = null;
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (attempt > 1) {
          setBanner(`Retrying ${job.submission.language} runtime initialization (attempt ${attempt}/${maxAttempts})…`);
          await preloadBrowserRuntimes([job.submission.language]);
        }
        const candidate = await runBrowserSampleCases({
          language: job.submission.language,
          code: job.submission.code,
          cases: hidden.map((tc) => ({
            id: tc.id,
            input: tc.input,
            expectedOutput: tc.expectedOutput,
          })),
          timeLimitMs: 4000,
          questionSpec: qSpec,
        });
        // Never save an infrastructure / runtime initialization failure as a student 0/10 mark
        if (candidate.verdict === "Runtime Unavailable" || (candidate.supported && candidate.results.length === 0)) {
          if (attempt === maxAttempts) {
            setErrorMsg(
              `Evaluation blocked due to ${job.submission.language} runtime/infrastructure failure (${candidate.error || "unavailable"}). Student submission was NOT penalized — retry once runtime is ready.`
            );
            return;
          }
          continue;
        }
        runRes = candidate;
        break;
      }
      if (!runRes) return;

      if (!runRes.supported) {
        setErrorMsg(runRes.error || "Browser execution unsupported for this language.");
        return;
      }

      await runAction("SAVE_STAFF_BROWSER_RESULTS", {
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
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Staff-browser execution failed");
    } finally {
      setBusyAction(null);
    }
  }

  async function togglePublishResults() {
    if (!exam) return;
    setBusyAction("PUBLISH");
    try {
      const res = await fetch(`/api/admin/exams/${examId}/results`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "PUBLISH", published: !exam.resultsPublished }),
      });
      if (res.ok) {
        setBanner(exam.resultsPublished ? "Results unpublished." : "Results published to students.");
        await loadData();
      } else {
        const errData = await res.json().catch(() => null);
        setErrorMsg(errData?.error || "Cannot publish results yet.");
      }
    } finally {
      setBusyAction(null);
    }
  }

  const filteredJobs = useMemo(() => {
    return jobs.filter((j) => {
      if (statusFilter !== "ALL" && j.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const name = j.attempt.student.user.fullName.toLowerCase();
        const reg = (j.attempt.student.rollNumber || "").toLowerCase();
        const qTitle = j.question.title.toLowerCase();
        return name.includes(q) || reg.includes(q) || qTitle.includes(q);
      }
      return true;
    });
  }, [jobs, statusFilter, search]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Button size="sm" variant="ghost" asChild>
              <a href="/teacher/exams">
                <ArrowLeft className="h-4 w-4 mr-1" /> Back to Exams
              </a>
            </Button>
            <Badge variant={exam?.resultsPublished ? "success" : "secondary"}>
              {exam?.resultsPublished ? "Results Published" : "Draft / Unpublished"}
            </Badge>
          </div>
          <h1 className="text-xl font-bold">{exam?.title || "Post-Exam Hidden Test & AI Evaluation"}</h1>
          <p className="text-xs text-muted-foreground">
            Hidden test cases never run during live exams • Staff-browser isolated execution &amp; single-request AI evaluation • Faculty approval required
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=pdf`} target="_blank" rel="noreferrer">
              <FileText className="h-4 w-4 mr-1" /> PDF Class Report
            </a>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=xlsx`}>
              <FileSpreadsheet className="h-4 w-4 mr-1" /> Excel (.xlsx)
            </a>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=csv`}>
              <Download className="h-4 w-4 mr-1" /> CSV
            </a>
          </Button>
          <Button
            size="sm"
            variant={exam?.resultsPublished ? "outline" : "default"}
            onClick={togglePublishResults}
            disabled={busyAction === "PUBLISH"}
          >
            {exam?.resultsPublished ? "Unpublish Results" : "Publish Results"}
          </Button>
        </div>
      </div>

      {banner && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {banner}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {errorMsg}
        </div>
      )}

      {/* Status Counters */}
      {counts && (
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
          {[
            ["Total", counts.total],
            ["Pending", counts.PENDING],
            ["Processing", counts.PROCESSING],
            ["Evaluated", counts.COMPLETED],
            ["Review Req", counts.REVIEW_REQUIRED],
            ["Approved", counts.APPROVED],
            ["Retry", counts.RETRY_PENDING],
            ["Quota Paused", counts.QUOTA_PAUSED],
            ["Failed", counts.FAILED],
          ].map(([label, val]) => (
            <Card key={String(label)}>
              <CardContent className="p-3 text-center">
                <div className="text-lg font-bold">{val}</div>
                <div className="text-[11px] text-muted-foreground">{label}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Grading Policy + Queue Controls */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-medium text-muted-foreground">Batch Evaluator:</label>
              <select
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
              >
                <option value="deterministic_rubric">Offline Safe Guard (Marks Unexecuted Cases Uncertain)</option>
                <option value="gemini_free">Gemini Free Tier (1 Req / 6 Hidden Cases)</option>
                <option value="groq_free">Groq Free Tier (1 Req / 6 Hidden Cases)</option>
                <option value="openai_compatible">OpenAI-Compatible Endpoint</option>
              </select>

              <Button size="sm" variant="outline" onClick={() => runAction("ENQUEUE")} disabled={busyAction !== null}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" /> Enqueue Submissions
              </Button>
              <Button
                size="sm"
                onClick={() => runAction("PROCESS_BATCH", { batchSize: 5 })}
                disabled={busyAction !== null}
              >
                <Sparkles className="h-3.5 w-3.5 mr-1" /> Process Batch (5)
              </Button>
              <Button size="sm" variant="outline" onClick={() => runAction("PAUSE")} disabled={busyAction !== null}>
                <Pause className="h-3.5 w-3.5 mr-1" /> Pause
              </Button>
              <Button size="sm" variant="outline" onClick={() => runAction("RESUME")} disabled={busyAction !== null}>
                <Play className="h-3.5 w-3.5 mr-1" /> Resume
              </Button>
              <Button size="sm" variant="outline" onClick={() => runAction("RETRY_FAILED")} disabled={busyAction !== null}>
                <RotateCcw className="h-3.5 w-3.5 mr-1" /> Retry Failed
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs">
            <span className="font-semibold">Grading Split:</span>
            <label className="flex items-center gap-1.5">
              Hidden Tests %
              <Input
                type="number"
                min={0}
                max={100}
                value={hiddenWeightPct}
                onChange={(e) => {
                  const v = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                  setHiddenWeightPct(v);
                  setAiLogicWeightPct(100 - v);
                }}
                className="w-16 h-7 text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5">
              AI Logic %
              <Input
                type="number"
                min={0}
                max={100}
                value={aiLogicWeightPct}
                onChange={(e) => {
                  const v = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                  setAiLogicWeightPct(v);
                  setHiddenWeightPct(100 - v);
                }}
                className="w-16 h-7 text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={revealHidden}
                onChange={(e) => setRevealHidden(e.target.checked)}
              />
              Allow students to view hidden test summary after publish
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() =>
                runAction("UPDATE_POLICY", {
                  hiddenTestWeightPct: hiddenWeightPct,
                  aiLogicWeightPct,
                  revealHiddenTestsToStudents: revealHidden,
                })
              }
            >
              Save Policy
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left List */}
        <Card className="lg:col-span-4">
          <CardHeader className="pb-3 space-y-2">
            <CardTitle className="text-sm">Submission Queue ({filteredJobs.length})</CardTitle>
            <div className="flex gap-2">
              <Input
                placeholder="Search student, reg no, question..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 text-xs"
              />
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="COMPLETED">Evaluated</option>
                <option value="REVIEW_REQUIRED">Review Required</option>
                <option value="APPROVED">Approved</option>
                <option value="QUOTA_PAUSED">Quota Paused</option>
                <option value="FAILED">Failed</option>
              </select>
            </div>
          </CardHeader>
          <CardContent className="max-h-[680px] overflow-y-auto space-y-2">
            {filteredJobs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">
                No evaluation jobs found. Click &ldquo;Enqueue Submissions&rdquo; after students submit code.
              </p>
            ) : (
              filteredJobs.map((job) => {
                const isSelected = job.id === selectedJobId;
                const reg = job.attempt.student.rollNumber || "-";
                const latestEval = job.evaluations?.[0];
                const displayScore =
                  latestEval?.overrides?.[0]?.approvedMarks ?? latestEval?.totalMarks ?? null;
                const maxMarks = latestEval?.criteriaJson?.reduce((s, c) => s + c.maximumMarks, 0) ?? 10;
                return (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setSelectedJobId(job.id)}
                    className={`w-full text-left rounded-lg border p-3 transition-colors ${
                      isSelected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-medium text-xs truncate">
                        {job.attempt.student.user.fullName}{" "}
                        <span className="text-muted-foreground font-mono">({reg})</span>
                      </div>
                      <Badge variant={STATUS_BADGE[job.status] || "secondary"} className="text-[10px]">
                        {job.status}
                      </Badge>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="truncate">
                        {job.question.title} • {job.submission.language}
                      </span>
                      <span className="font-semibold text-foreground shrink-0">
                        {displayScore !== null ? `${displayScore}/${maxMarks}` : `-/${maxMarks}`}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Right Detail Panel */}
        <Card className="lg:col-span-8">
          {!selectedJob ? (
            <CardContent className="p-8 text-center text-xs text-muted-foreground">
              Select a submission from the left queue to inspect code, run hidden tests, review AI predictions, and approve marks.
            </CardContent>
          ) : (
            <>
              <CardHeader className="pb-3 border-b border-border">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      {selectedJob.attempt.student.user.fullName} — {selectedJob.question.title}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Reg: {selectedJob.attempt.student.rollNumber || "-"} • Language: {selectedJob.submission.language} •
                      Hidden Cases: {selectedJob.question.testCases?.length || 0}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => runHiddenTestsInStaffBrowser(selectedJob)}
                    >
                      <Terminal className="h-3.5 w-3.5 mr-1" /> Run Hidden Tests in Staff Browser
                    </Button>
                    <Badge variant={STATUS_BADGE[selectedJob.status] || "secondary"}>
                      {selectedJob.status}
                    </Badge>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 pt-4">
                {selectedJob.lastError && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>{selectedJob.lastError}</span>
                  </div>
                )}

                {/* Submitted Code */}
                <div>
                  <div className="text-xs font-semibold mb-1.5">Immutable Student Source Code</div>
                  <pre className="max-h-56 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
                    {selectedJob.submission.code}
                  </pre>
                </div>

                {/* Per-Hidden-Test-Case Evaluation Table */}
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold">
                      Individual Hidden Test Case Evaluations ({selectedJob.hiddenEvaluations?.length || 0})
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      Uncertain AI predictions award 0 marks until staff verifies
                    </span>
                  </div>

                  {(!selectedJob.hiddenEvaluations || selectedJob.hiddenEvaluations.length === 0) ? (
                    <p className="text-xs text-muted-foreground py-3">
                      Not yet evaluated against hidden test cases. Click &ldquo;Run Hidden Tests in Staff Browser&rdquo; (JS/Python) or &ldquo;Process Batch&rdquo; above.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border text-left text-muted-foreground">
                            <th className="py-1.5 pr-2">Case</th>
                            <th className="py-1.5 pr-2">Method</th>
                            <th className="py-1.5 pr-2">Status</th>
                            <th className="py-1.5 pr-2">Expected</th>
                            <th className="py-1.5 pr-2">Actual / Predicted</th>
                            <th className="py-1.5 pr-2">Marks</th>
                            <th className="py-1.5">Verify</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedJob.hiddenEvaluations.map((hc, idx) => (
                            <tr key={hc.id} className="border-b border-border/60 align-top">
                              <td className="py-2 pr-2 font-mono">
                                #{idx + 1}
                                <div className="text-[10px] text-muted-foreground">{hc.testCase.category}</div>
                              </td>
                              <td className="py-2 pr-2">
                                <Badge
                                  variant={
                                    hc.evaluationMethod === "ACTUAL_EXECUTION"
                                      ? "success"
                                      : hc.evaluationMethod === "STAFF_VERIFIED"
                                      ? "default"
                                      : "warning"
                                  }
                                  className="text-[10px]"
                                >
                                  {hc.evaluationMethod === "ACTUAL_EXECUTION"
                                    ? "Compiler Executed"
                                    : hc.evaluationMethod === "STAFF_VERIFIED"
                                    ? "Staff Verified"
                                    : "AI Predicted (Unverified)"}
                                </Badge>
                              </td>
                              <td className="py-2 pr-2">
                                <Badge
                                  variant={
                                    hc.status === "PASS"
                                      ? "success"
                                      : hc.status === "FAIL"
                                      ? "destructive"
                                      : "warning"
                                  }
                                  className="text-[10px]"
                                >
                                  {hc.status}
                                </Badge>
                              </td>
                              <td className="py-2 pr-2 font-mono max-w-[140px] truncate" title={hc.expectedOutput}>
                                {hc.expectedOutput}
                              </td>
                              <td
                                className="py-2 pr-2 font-mono max-w-[160px] truncate"
                                title={hc.actualOrPredictedOutput}
                              >
                                {hc.actualOrPredictedOutput || "-"}
                                <div className="text-[10px] font-sans text-muted-foreground whitespace-normal mt-0.5">
                                  {hc.explanation}
                                </div>
                              </td>
                              <td className="py-2 pr-2 font-mono font-semibold">
                                {hc.marksAwarded}/{hc.maxMarks}
                              </td>
                              <td className="py-2">
                                <div className="flex gap-1">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[10px]"
                                    disabled={busyAction !== null}
                                    onClick={() =>
                                      runAction("VERIFY_HIDDEN_CASE", {
                                        hiddenEvalId: hc.id,
                                        status: "PASS",
                                        marksAwarded: hc.maxMarks,
                                        staffNote: "Verified PASS by faculty",
                                      })
                                    }
                                  >
                                    Pass
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[10px]"
                                    disabled={busyAction !== null}
                                    onClick={() =>
                                      runAction("VERIFY_HIDDEN_CASE", {
                                        hiddenEvalId: hc.id,
                                        status: "FAIL",
                                        marksAwarded: 0,
                                        staffNote: "Verified FAIL by faculty",
                                      })
                                    }
                                  >
                                    Fail
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Rubric & Logic Summary */}
                {selectedJob.evaluations?.[0] && (
                  <div className="rounded-lg border border-border p-3 space-y-2 bg-muted/20">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <ShieldCheck className="h-4 w-4 text-primary" />
                        Evaluation Summary ({selectedJob.evaluations[0].provider} / {selectedJob.evaluations[0].model})
                      </div>
                      <Badge variant="outline">
                        Computed Total: {selectedJob.evaluations[0].totalMarks}
                      </Badge>
                    </div>
                    <div className="space-y-1">
                      {(selectedJob.evaluations[0].criteriaJson || []).map((c, idx) => (
                        <div key={idx} className="flex items-start justify-between gap-3 text-xs border-t border-border/60 pt-1">
                          <div>
                            <div className="font-medium">{c.name}</div>
                            <div className="text-[11px] text-muted-foreground">{c.reason}</div>
                          </div>
                          <div className="font-mono font-semibold shrink-0">
                            {c.awardedMarks} / {c.maximumMarks}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Staff Override & Approval */}
                <div className="rounded-lg border border-border p-3 space-y-3">
                  <div className="text-xs font-semibold">Faculty Final Grade Approval</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="text-[11px] text-muted-foreground block mb-1">Final Approved Marks</label>
                      <Input
                        type="number"
                        step="0.5"
                        min={0}
                        value={finalScoreInput}
                        onChange={(e) => setFinalScoreInput(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] text-muted-foreground block mb-1">Approval / Override Note</label>
                      <Input
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Reason for grade approval or override"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      disabled={busyAction !== null || !selectedJob.evaluations?.[0]}
                      onClick={() =>
                        runAction("APPROVE", {
                          evaluationId: selectedJob.evaluations[0].id,
                          approvedMarks: Number(finalScoreInput),
                          reason: overrideReason,
                        })
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve &amp; Save Marks
                    </Button>
                  </div>
                </div>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
