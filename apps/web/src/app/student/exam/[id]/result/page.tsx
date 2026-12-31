"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export default function StudentResultPage() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<{
    exam: { title: string; totalMarks: number };
    attempt: {
      totalScore: number;
      maxMarks?: number;
      percentage: number;
      evaluationStatus?: string;
      questionsSubmitted?: number;
      questionsFullySolved?: number;
      totalQuestions?: number;
      status: string;
    };
    answers: { questionId: string; title: string; type: string; score: number; maxScore: number; isCorrect: boolean }[];
  } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/student/exams/${params.id}/result`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) setError(d.error || "Results unavailable");
        else setData(d);
      })
      .catch(() => setError("Network error"));
  }, [params.id]);

  if (error) {
    return (
      <Card className="max-w-lg mx-auto">
        <CardHeader>
          <CardTitle>Results Not Available</CardTitle>
          <CardDescription>{error}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline"><Link href="/student">Back to My Exams</Link></Button>
        </CardContent>
      </Card>
    );
  }

  if (!data) return <p className="text-sm text-muted-foreground">Loading results...</p>;

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>{data.exam.title}</CardTitle>
            <CardDescription>
              Evaluation Status: {data.attempt.evaluationStatus || "Evaluated"}
              {typeof data.attempt.questionsFullySolved === "number" && typeof data.attempt.totalQuestions === "number"
                ? ` • Solved: ${data.attempt.questionsFullySolved}/${data.attempt.totalQuestions}`
                : ""}
              {typeof data.attempt.questionsSubmitted === "number"
                ? ` • Submitted: ${data.attempt.questionsSubmitted}`
                : ""}
            </CardDescription>
          </div>
          <Badge variant="secondary" className="font-mono text-sm">
            {data.attempt.totalScore} / {data.attempt.maxMarks ?? data.exam.totalMarks} ({data.attempt.percentage}%)
          </Badge>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.answers.map((a) => (
            <div key={a.questionId} className="flex items-center justify-between border border-border rounded p-3 text-sm">
              <span>{a.title} <span className="text-xs text-muted-foreground">({a.type})</span></span>
              <span className="font-mono">{a.score} / {a.maxScore}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
