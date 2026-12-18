"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { TeacherLogsPanel } from "@/components/teacher-logs-panel";

interface StudentPerfRow {
  attemptId: string;
  examId: string;
  examTitle: string;
  studentName: string;
  email: string;
  examStatus: string;
  questionsAttempted: number;
  questionsSolved: number;
  totalScore: number;
  totalMarks: number;
  percentage: number;
  submissionStatus: string;
  violationCount: number;
  cameraStatus: string;
  startedAt: string;
  submittedAt: string | null;
  terminationReason: string | null;
  answers: { questionTitle: string; score: number; maxScore: number; isCorrect: boolean }[];
}

interface AnalyticsPayload {
  examOverview: Record<string, number>;
  questionAnalytics: Record<string, number>;
  proctoringAnalytics: Record<string, number>;
  studentPerformance: StudentPerfRow[];
}

export default function TeacherDashboardPage() {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sortBy, setSortBy] = useState<"score" | "violations" | "name">("score");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<StudentPerfRow | null>(null);
  const pageSize = 10;

  useEffect(() => {
    fetch("/api/teacher/analytics")
      .then((r) => r.json())
      .then((d) => setData(d))
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.studentPerformance
      .filter((r) => {
        const matchQ =
          !search ||
          r.studentName.toLowerCase().includes(search.toLowerCase()) ||
          r.email.toLowerCase().includes(search.toLowerCase()) ||
          r.examTitle.toLowerCase().includes(search.toLowerCase());
        const matchS = !statusFilter || r.submissionStatus === statusFilter;
        return matchQ && matchS;
      })
      .sort((a, b) => {
        if (sortBy === "score") return b.totalScore - a.totalScore;
        if (sortBy === "violations") return b.violationCount - a.violationCount;
        return a.studentName.localeCompare(b.studentName);
      });
  }, [data, search, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  if (!data) return <p className="text-sm text-muted-foreground">Loading teacher analytics...</p>;

  const eo = data.examOverview;
  const qa = data.questionAnalytics;
  const pa = data.proctoringAnalytics;

  return (
    <div className="space-y-6">
      {/* Quick Actions */}
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm"><Link href="/teacher/questions">Question Bank</Link></Button>
        <Button asChild size="sm" variant="outline"><Link href="/teacher/exams">Manage Exams</Link></Button>
        <Button asChild size="sm" variant="outline"><Link href="/teacher/templates">Code Templates</Link></Button>
      </div>

      {/* Exam Overview */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          ["Total Exams", eo.totalExams],
          ["Live / Upcoming", `${eo.liveExams} / ${eo.upcomingExams}`],
          ["Completed", eo.completedExams],
          ["Enrolled / Started", `${eo.enrolledStudents} / ${eo.started}`],
          ["Submitted / Terminated", `${eo.submitted} / ${eo.terminated}`],
        ].map(([label, val]) => (
          <Card key={String(label)}>
            <CardHeader className="pb-1"><CardTitle className="text-xs text-muted-foreground">{label}</CardTitle></CardHeader>
            <CardContent><div className="text-xl font-bold">{val}</div></CardContent>
          </Card>
        ))}
      </div>

      {/* Question & Proctoring Analytics */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Question Analytics</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 text-xs">
            <div>Total Questions: <strong>{qa.totalQuestions}</strong></div>
            <div>Attempted / Not: <strong>{qa.attempted} / {qa.notAttempted}</strong></div>
            <div>Solved Correctly: <strong>{qa.solvedCorrectly}</strong></div>
            <div>Incorrect: <strong>{qa.incorrect}</strong></div>
            <div>Coding Submissions: <strong>{qa.totalCodingSubmissions}</strong></div>
            <div>Total Code Runs: <strong>{qa.totalCodeRuns}</strong></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Proctoring Analytics</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 text-xs">
            <div>Confirmed Violations: <strong>{pa.confirmedViolations}</strong></div>
            <div>Technical Warnings: <strong>{pa.technicalWarnings}</strong></div>
            <div>Tab / Focus Loss: <strong>{pa.tabSwitches} / {pa.focusLoss}</strong></div>
            <div>Fullscreen Exits: <strong>{pa.fullscreenExits}</strong></div>
            <div>Copy/Paste: <strong>{pa.copyPaste}</strong></div>
            <div>Camera / Multi-Face / Phone: <strong>{pa.cameraDisconnections} / {pa.multipleFaces} / {pa.phoneDetection}</strong></div>
          </CardContent>
        </Card>
      </div>

      {/* Per-Student Performance Table */}
      <Card>
        <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <CardTitle>Per-Student Performance ({filtered.length})</CardTitle>
          <div className="flex flex-wrap gap-2">
            <Input placeholder="Search student or exam..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="w-52" />
            <select className="h-9 rounded-md border border-input bg-background px-2 text-xs" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
              <option value="">All Statuses</option>
              <option value="IN_PROGRESS">IN_PROGRESS</option>
              <option value="SUBMITTED">SUBMITTED</option>
              <option value="TERMINATED_VIOLATION">TERMINATED_VIOLATION</option>
            </select>
            <select className="h-9 rounded-md border border-input bg-background px-2 text-xs" value={sortBy} onChange={(e) => setSortBy(e.target.value as never)}>
              <option value="score">Sort: Score</option>
              <option value="violations">Sort: Violations</option>
              <option value="name">Sort: Name</option>
            </select>
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-3">Student</th>
                  <th className="py-2 pr-3">Exam</th>
                  <th className="py-2 pr-3">Solved/Att</th>
                  <th className="py-2 pr-3">Score</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Violations</th>
                  <th className="py-2">Camera</th>
                </tr>
              </thead>
              <tbody>
                {paged.map((r) => (
                  <tr key={r.attemptId} onClick={() => setSelected(r)} className="border-b border-border/60 hover:bg-muted/40 cursor-pointer">
                    <td className="py-2 pr-3">
                      <div className="font-medium">{r.studentName}</div>
                      <div className="text-muted-foreground">{r.email}</div>
                    </td>
                    <td className="py-2 pr-3">{r.examTitle}</td>
                    <td className="py-2 pr-3">{r.questionsSolved}/{r.questionsAttempted}</td>
                    <td className="py-2 pr-3 font-mono">{r.totalScore}/{r.totalMarks} ({r.percentage}%)</td>
                    <td className="py-2 pr-3">
                      <Badge variant={r.submissionStatus === "TERMINATED_VIOLATION" ? "destructive" : "outline"}>{r.submissionStatus}</Badge>
                    </td>
                    <td className="py-2 pr-3">{r.violationCount}</td>
                    <td className="py-2"><Badge variant="secondary">{r.cameraStatus}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between pt-3 text-xs text-muted-foreground">
            <span>Page {page} of {totalPages}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
              <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {selected && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-sm">{selected.studentName} — {selected.examTitle}</CardTitle>
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Close</Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div>Started: {new Date(selected.startedAt).toLocaleString()} • Submitted: {selected.submittedAt ? new Date(selected.submittedAt).toLocaleString() : "In Progress"}</div>
            {selected.terminationReason && <div className="text-destructive">Termination Reason: {selected.terminationReason}</div>}
            <div className="grid md:grid-cols-2 gap-2 pt-2">
              {selected.answers.map((a, i) => (
                <div key={i} className="border border-border rounded p-2 flex justify-between">
                  <span>{a.questionTitle}</span>
                  <span className="font-mono">{a.score}/{a.maxScore}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <TeacherLogsPanel />
    </div>
  );
}
