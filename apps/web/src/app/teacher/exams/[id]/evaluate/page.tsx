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
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

interface RubricBreakdownItem {
  name: string;
  awardedMarks: number;
  maximumMarks: number;
  reasoning: string;
}

interface AIEvalRecord {
  id: string;
  provider: string;
  modelName: string;
  totalMarks: number;
  maximumMarks: number;
  criterionScoresJson: RubricBreakdownItem[];
  overallFeedback: string;
  confidence: number;
  requiresHumanReview: boolean;
  overrides: {
    id: string;
    previousMarks: number;
    approvedMarks: number;
    reason: string;
    createdAt: string;
  }[];
}

interface EvaluationJobRow {
  id: string;
  attemptId: string;
  questionId: string;
  submissionId: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  provider: string;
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
  };
  submission: {
    id: string;
    language: string;
    code: string;
    submittedAt: string;
    submissionSeq: number;
  };
  evaluations: AIEvalRecord[];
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

  const [exam, setExam] = useState<{ id: string; title: string; totalMarks: number; resultsPublished: boolean } | null>(
    null
  );
  const [counts, setCounts] = useState<CountsSummary | null>(null);
  const [jobs, setJobs] = useState<EvaluationJobRow[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [provider, setProvider] = useState<string>("deterministic_rubric");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
    const defaultScore =
      latestOverride?.approvedMarks ??
      latestEval?.totalMarks ??
      0;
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
        setErrorMsg(data.error || `${action} failed`);
      } else {
        if (action === "ENQUEUE") {
          setBanner(`Enqueued ${data.enqueued ?? 0} submission(s) into the post-exam evaluation queue.`);
        } else if (action === "PROCESS_BATCH") {
          setBanner(
            `Processed ${data.processed ?? 0} job(s)${data.quotaPaused ? " — paused due to provider quota" : ""}.`
          );
        } else if (action === "APPROVE") {
          setBanner(`Approved final marks (${data.approvedMarks}) and recalculated student attempt total.`);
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
          <h1 className="text-xl font-bold">{exam?.title || "Post-Exam AI Evaluation"}</h1>
          <p className="text-xs text-muted-foreground">
            Durable Neon evaluation queue • No live-exam AI dependency • Faculty approval required before publishing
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

      {/* Queue Controls */}
      <Card>
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-muted-foreground">Evaluator:</label>
            <select
              className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            >
              <option value="deterministic_rubric">Deterministic Rubric (Offline / Zero Quota)</option>
              <option value="gemini_free">Gemini Free Tier (API Key)</option>
              <option value="groq_free">Groq Free Tier (API Key)</option>
              <option value="openai_compatible">OpenAI-Compatible Endpoint</option>
            </select>

            <Button
              size="sm"
              variant="outline"
              onClick={() => runAction("ENQUEUE")}
              disabled={busyAction !== null}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1" /> Enqueue Submissions
            </Button>
            <Button
              size="sm"
              onClick={() => runAction("PROCESS_BATCH", { batchSize: 5 })}
              disabled={busyAction !== null}
            >
              <Sparkles className="h-3.5 w-3.5 mr-1" /> Process Batch (5)
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => runAction("PAUSE")}
              disabled={busyAction !== null}
            >
              <Pause className="h-3.5 w-3.5 mr-1" /> Pause
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => runAction("RESUME")}
              disabled={busyAction !== null}
            >
              <Play className="h-3.5 w-3.5 mr-1" /> Resume
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => runAction("RETRY_FAILED")}
              disabled={busyAction !== null}
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1" /> Retry Failed
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left List */}
        <Card className="lg:col-span-5">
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
          <CardContent className="max-h-[600px] overflow-y-auto space-y-2">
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
                const maxMarks = latestEval?.maximumMarks ?? 10;
                return (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setSelectedJobId(job.id)}
                    className={`w-full text-left rounded-lg border p-3 transition-colors ${
                      isSelected
                        ? "border-primary bg-primary/5"
                        : "border-border hover:bg-muted/40"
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
                      <span className="truncate">{job.question.title} • {job.submission.language}</span>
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
        <Card className="lg:col-span-7">
          {!selectedJob ? (
            <CardContent className="p-8 text-center text-xs text-muted-foreground">
              Select a submission from the left queue to inspect code, AI rubric breakdown, and approve marks.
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
                      Reg: {selectedJob.attempt.student.rollNumber || "-"} •
                      Language: {selectedJob.submission.language} • Max Marks: {selectedJob.evaluations?.[0]?.maximumMarks ?? 10}
                    </CardDescription>
                  </div>
                  <Badge variant={STATUS_BADGE[selectedJob.status] || "secondary"}>
                    {selectedJob.status}
                  </Badge>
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
                  <div className="text-xs font-semibold mb-1.5">Submitted Source Code</div>
                  <pre className="max-h-64 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
                    {selectedJob.submission.code}
                  </pre>
                </div>

                {/* AI Rubric Breakdown */}
                {selectedJob.evaluations?.[0] ? (
                  (() => {
                    const ev = selectedJob.evaluations[0];
                    return (
                      <div className="rounded-lg border border-border p-3 space-y-2.5 bg-muted/20">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold">
                            AI Rubric Evaluation ({ev.provider} / {ev.modelName})
                          </div>
                          <div className="flex items-center gap-2 text-xs">
                            <Badge variant="outline">
                              Score: {ev.totalMarks} / {ev.maximumMarks}
                            </Badge>
                            <Badge variant="outline">
                              Confidence: {Math.round(ev.confidence * 100)}%
                            </Badge>
                            {ev.requiresHumanReview && (
                              <Badge variant="warning">Review Required</Badge>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {(ev.criterionScoresJson || []).map((item, idx) => (
                            <div key={idx} className="flex items-start justify-between gap-3 text-xs border-t border-border/60 pt-1.5">
                              <div>
                                <div className="font-medium">{item.name}</div>
                                <div className="text-[11px] text-muted-foreground">{item.reasoning}</div>
                              </div>
                              <div className="font-mono font-semibold shrink-0">
                                {item.awardedMarks} / {item.maximumMarks}
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="text-xs text-muted-foreground border-t border-border/60 pt-2">
                          <strong>Feedback:</strong> {ev.overallFeedback}
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                    Not yet AI-evaluated. Click &ldquo;Process Batch&rdquo; above to generate rubric evaluation.
                  </div>
                )}

                {/* Staff Override & Approval */}
                <div className="rounded-lg border border-border p-3 space-y-3">
                  <div className="text-xs font-semibold">Faculty Review & Final Approval</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="text-[11px] text-muted-foreground block mb-1">
                        Final Score (0 – {selectedJob.evaluations?.[0]?.maximumMarks ?? 10})
                      </label>
                      <Input
                        type="number"
                        step="0.5"
                        min={0}
                        max={selectedJob.evaluations?.[0]?.maximumMarks ?? 10}
                        value={finalScoreInput}
                        onChange={(e) => setFinalScoreInput(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] text-muted-foreground block mb-1">
                        Approval / Override Note
                      </label>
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
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve & Save Marks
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
