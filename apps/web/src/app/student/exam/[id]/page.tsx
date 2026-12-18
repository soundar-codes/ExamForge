"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Calendar, Clock, Shield, Camera, Code2, FileText, Layers } from "lucide-react";

interface ExamDetailEnrollment {
  accessCode: string;
  isReassigned: boolean;
  availableFrom: string;
  availableUntil: string;
  maxAttempts: number;
  reassignmentNote?: string | null;
  bucket: "LIVE" | "UPCOMING" | "PAST";
  canStart: boolean;
  hasOpenAttempt: boolean;
  exam: {
    id: string;
    title: string;
    description: string;
    instructions: string;
    examType: string;
    startTime: string;
    endTime: string;
    durationMinutes: number;
    status: string;
    isPractice: boolean;
    resultsPublished: boolean;
    totalMarks: number;
    negativeMarking: boolean;
    allowedLanguages: string[];
    maxViolations: number;
    requireCamera: boolean;
    teacherName: string;
    sections: { id: string; title: string; durationMinutes: number | null; marks: number }[];
    _count: { examQuestions: number };
    attempts: {
      id: string;
      attemptNumber: number;
      status: string;
      isLocked: boolean;
      startedAt: string;
      submittedAt: string | null;
      violationCount: number;
      totalScore: number | null;
    }[];
  };
}

export default function StudentExamDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const [item, setItem] = useState<ExamDetailEnrollment | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/student/exams")
      .then((r) => r.json())
      .then((d) => {
        const found = (d.enrollments || []).find((e: ExamDetailEnrollment) => e.exam.id === id) || null;
        setItem(found);
      })
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) return <p className="text-sm text-muted-foreground">Loading exam details...</p>;
  if (!item) {
    return (
      <Card>
        <CardContent className="py-8 text-center space-y-3">
          <p className="text-sm text-muted-foreground">Exam not found or you are not enrolled.</p>
          <Button asChild variant="outline" size="sm">
            <Link href="/student">Back to Dashboard</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { exam } = item;
  const remainingAttempts = Math.max(0, item.maxAttempts - exam.attempts.filter((a) => a.isLocked).length);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href="/student">
            <ArrowLeft className="h-4 w-4 mr-1" /> Back to Student Portal
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          {item.isReassigned && <Badge variant="secondary">Reassigned</Badge>}
          {exam.isPractice && <Badge variant="secondary">Practice</Badge>}
          <Badge variant={item.bucket === "LIVE" ? "success" : "outline"}>{item.bucket}</Badge>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">{exam.title}</CardTitle>
          <CardDescription>
            {exam.examType} • Instructor: {exam.teacherName} • Access Code:{" "}
            <span className="font-mono">{item.accessCode}</span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {exam.description && (
            <div>
              <h3 className="text-sm font-semibold mb-1">Description</h3>
              <p className="text-sm text-muted-foreground whitespace-pre-wrap">{exam.description}</p>
            </div>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div className="rounded-lg border border-border p-3 bg-muted/30">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
                <Calendar className="h-3.5 w-3.5" /> Scheduled Window
              </div>
              <div className="font-medium text-xs">
                {new Date(item.availableFrom).toLocaleString()} — {new Date(item.availableUntil).toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-border p-3 bg-muted/30">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
                <Clock className="h-3.5 w-3.5" /> Duration & Marks
              </div>
              <div className="font-medium">
                {exam.durationMinutes} mins • {exam.totalMarks} marks ({exam._count.examQuestions} Qs)
              </div>
            </div>
            <div className="rounded-lg border border-border p-3 bg-muted/30">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
                <Camera className="h-3.5 w-3.5" /> Proctoring & Camera
              </div>
              <div className="font-medium">
                {exam.isPractice
                  ? "Practice (No proctoring)"
                  : `${exam.requireCamera ? "Camera Required" : "No Camera"} • Max Violations: ${exam.maxViolations}`}
              </div>
            </div>
            <div className="rounded-lg border border-border p-3 bg-muted/30">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
                <Code2 className="h-3.5 w-3.5" /> Languages & Scoring
              </div>
              <div className="font-medium text-xs">
                {exam.allowedLanguages.join(", ")} • {exam.negativeMarking ? "Negative marking enabled" : "No negative marking"}
              </div>
            </div>
          </div>

          {exam.instructions && (
            <div className="rounded-lg border border-border p-4 bg-muted/20">
              <h3 className="text-sm font-semibold flex items-center gap-1.5 mb-2">
                <FileText className="h-4 w-4" /> Instructions
              </h3>
              <p className="text-sm text-muted-foreground whitespace-pre-wrap">{exam.instructions}</p>
            </div>
          )}

          {exam.sections.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold flex items-center gap-1.5 mb-2">
                <Layers className="h-4 w-4" /> Sections ({exam.sections.length})
              </h3>
              <div className="grid sm:grid-cols-2 gap-2">
                {exam.sections.map((s) => (
                  <div key={s.id} className="rounded border border-border p-2.5 text-xs flex justify-between">
                    <span className="font-medium">{s.title}</span>
                    <span className="text-muted-foreground">
                      {s.durationMinutes ? `${s.durationMinutes}m • ` : ""}{s.marks} marks
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-border flex-wrap gap-3">
            <div className="text-xs text-muted-foreground flex items-center gap-2">
              <Shield className="h-4 w-4" />
              <span>
                Attempts used: {exam.attempts.length} / {item.maxAttempts} ({remainingAttempts} remaining)
              </span>
            </div>
            {item.canStart ? (
              <Button asChild>
                <Link href={`/student/exam/${exam.id}/precheck`}>
                  {item.hasOpenAttempt ? "Continue Exam" : exam.isPractice ? "Start Practice" : "Start Exam"}
                </Link>
              </Button>
            ) : (
              <Button disabled variant="outline">
                {item.bucket === "UPCOMING"
                  ? "Upcoming (Not Yet Available)"
                  : exam.attempts.some((a) => a.status === "TERMINATED_VIOLATION" || a.status === "AUTO_SUBMITTED_VIOLATIONS")
                  ? "Terminated"
                  : "Completed"}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Previous Attempts</CardTitle>
        </CardHeader>
        <CardContent>
          {exam.attempts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No attempts recorded yet for this exam.</p>
          ) : (
            <div className="space-y-2">
              {exam.attempts.map((a) => (
                <div key={a.id} className="flex items-center justify-between rounded border border-border p-3 text-sm">
                  <div>
                    <div className="font-medium">Attempt #{a.attemptNumber} — {a.status}</div>
                    <div className="text-xs text-muted-foreground">
                      Started: {new Date(a.startedAt).toLocaleString()}
                      {a.submittedAt ? ` • Submitted: ${new Date(a.submittedAt).toLocaleString()}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {exam.resultsPublished ? (
                      <>
                        <Badge variant="success">Score: {a.totalScore}</Badge>
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/student/exam/${exam.id}/result`}>View Result</Link>
                        </Button>
                      </>
                    ) : (
                      <Badge variant="outline">Results Pending</Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
