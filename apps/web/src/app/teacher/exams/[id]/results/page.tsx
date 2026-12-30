"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

interface AttemptResult {
  id: string;
  status: string;
  totalScore: number;
  percentage: number;
  passed: boolean;
  violationCount: number;
  riskScore: number;
  riskBand: "Low" | "Medium" | "High";
  focusCorrelations?: { submissionId: string; focusEventType: string; secondsBeforeSubmit: number }[];
  timeTakenSec: number;
  student: { user: { fullName: string; email: string } };
  proctorEvents: { id: string; eventType: string; severity: string; occurredAt: string }[];
  answers: { questionId: string; score: number; overrideScore: number | null; overrideReason: string | null }[];
}

interface ItemAnalysisRow {
  questionId: string;
  title: string;
  type: string;
  marks: number;
  passRate: number;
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

  async function load() {
    const res = await fetch(`/api/admin/exams/${examId}/results`);
    if (res.ok) {
      const d = await res.json();
      setExam(d.exam);
      setAttempts(d.attempts ?? []);
      setItems(d.itemAnalysis ?? []);
      setPlagiarism(d.plagiarismMatches ?? []);
    }
  }

  useEffect(() => {
    load();
  }, [examId]);

  async function togglePublish() {
    await fetch(`/api/admin/exams/${examId}/results`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "PUBLISH", published: !exam?.resultsPublished }),
    });
    load();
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
          <Button size="sm" variant={exam?.resultsPublished ? "outline" : "default"} onClick={togglePublish}>
            {exam?.resultsPublished ? "Unpublish Results" : "Publish Results"}
          </Button>
          <Button size="sm" variant="outline" onClick={runPlagiarism}>
            Run Plagiarism Check
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/teacher/exams/${examId}/evaluate`}>Evaluate Submissions</a>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=csv`}>Export CSV</a>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=xlsx`}>Export Excel (.xlsx)</a>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/admin/exams/${examId}/reports?format=pdf`} target="_blank" rel="noreferrer">
              PDF Class Report
            </a>
          </Button>
        </div>
      </div>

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
                  <th className="py-2 pr-3">Score</th>
                  <th className="py-2 pr-3">Result</th>
                  <th className="py-2 pr-3">Violations</th>
                  <th className="py-2 pr-3">Risk Priority</th>
                  <th className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((a, idx) => (
                  <tr key={a.id} className="border-b border-border/60">
                    <td className="py-2 pr-3 font-mono">#{idx + 1}</td>
                    <td className="py-2 pr-3">
                      <div className="font-medium">{a.student.user.fullName}</div>
                      <div className="text-xs text-muted-foreground">{a.student.user.email}</div>
                    </td>
                    <td className="py-2 pr-3 font-semibold">
                      {a.totalScore} / {exam?.totalMarks} ({a.percentage}%)
                    </td>
                    <td className="py-2 pr-3">
                      <Badge variant={a.passed ? "success" : "destructive"}>{a.passed ? "PASS" : "FAIL"}</Badge>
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
                ))}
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
            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <h4 className="text-sm font-semibold">Answers & Mark Override</h4>
                {selectedAttempt.answers.map((ans) => (
                  <div key={ans.questionId} className="border border-border rounded p-2 text-xs space-y-2">
                    <div className="flex justify-between">
                      <span>Question: {ans.questionId.slice(0, 8)}...</span>
                      <span>Score: {ans.overrideScore ?? ans.score} {ans.overrideReason ? `(Overridden: ${ans.overrideReason})` : ""}</span>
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
                  <div>Pass Rate: <strong>{it.passRate}%</strong></div>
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
