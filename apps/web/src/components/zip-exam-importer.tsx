"use client";

import React, { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { FileArchive, Download, CheckCircle2, AlertTriangle, Trash2 } from "lucide-react";

interface ZipParsedQuestion {
  tempId: string;
  number: number;
  title: string;
  type: string;
  difficulty: string;
  marks: number;
  statement: string;
  testCases: { input: string; expectedOutput: string; isSample: boolean; isHidden: boolean }[];
  mcqOptions: { label: string; isCorrect: boolean }[];
  approved: boolean;
  warnings: string[];
  [key: string]: unknown;
}

export function ZipExamImporter({
  onCreated,
  onClose,
}: {
  onCreated: () => void;
  onClose: () => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [batchId, setBatchId] = useState<string | null>(null);
  const [examTitle, setExamTitle] = useState("Imported ZIP Assessment");
  const [durationMinutes, setDurationMinutes] = useState(90);
  const [status, setStatus] = useState<"SCHEDULED" | "LIVE" | "DRAFT">("LIVE");
  const [questions, setQuestions] = useState<ZipParsedQuestion[]>([]);
  const [summary, setSummary] = useState<{
    questionsFound: number;
    questionsApproved: number;
    questionsAdded: number;
    examsCreated: number;
  } | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    setSummary(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/teacher/exams/import-zip/parse", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to parse ZIP");
        return;
      }
      setBatchId(data.batchId);
      setExamTitle(data.exam?.title || "Imported ZIP Assessment");
      setDurationMinutes(data.exam?.durationMinutes || 90);
      setQuestions(data.questions || []);
    } catch {
      setError("Network error while parsing ZIP");
    } finally {
      setUploading(false);
    }
  }

  async function commitZipExam() {
    if (!batchId) return;
    setError("");
    setCommitting(true);
    try {
      const res = await fetch("/api/teacher/exams/import-zip/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId,
          exam: {
            title: examTitle,
            durationMinutes: Number(durationMinutes) || 90,
            status,
            startTime: new Date().toISOString(),
            endTime: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
          },
          questions,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to create exam from ZIP");
        return;
      }
      setSummary({
        questionsFound: data.questionsFound,
        questionsApproved: data.questionsApproved,
        questionsAdded: data.questionsAdded,
        examsCreated: data.examsCreated,
      });
      onCreated();
    } finally {
      setCommitting(false);
    }
  }

  const approvedCount = questions.filter((q) => q.approved).length;

  return (
    <Card data-testid="zip-importer-panel">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileArchive className="h-4 w-4" /> Upload Test ZIP (Creates 1 Complete Exam)
          </CardTitle>
          <CardDescription>
            Upload a ZIP package with manifest.json + questions/*.json + optional testcases/ to create one exam automatically.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <a href="/api/teacher/exams/zip-template">
              <Download className="h-3.5 w-3.5 mr-1" /> ZIP Template
            </a>
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Input type="file" accept=".zip" onChange={handleFile} disabled={uploading} data-testid="zip-file-input" />
          {uploading && <span className="text-xs text-muted-foreground">Extracting & validating ZIP...</span>}
        </div>

        {error && <div className="text-xs text-destructive bg-destructive/10 p-2.5 rounded">{error}</div>}

        {summary && (
          <div data-testid="zip-commit-summary" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs space-y-1">
            <div className="font-semibold flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" /> Single Exam Created Successfully
            </div>
            <div>
              Questions found: <strong>{summary.questionsFound}</strong> • Approved:{" "}
              <strong>{summary.questionsApproved}</strong> • Added:{" "}
              <strong>{summary.questionsAdded}</strong> • Exams created:{" "}
              <strong>{summary.examsCreated}</strong>
            </div>
          </div>
        )}

        {questions.length > 0 && !summary && (
          <div className="space-y-4">
            <div className="grid md:grid-cols-3 gap-3 border border-border rounded p-3 bg-muted/20">
              <div>
                <Label className="text-xs">Exam Title</Label>
                <Input value={examTitle} onChange={(e) => setExamTitle(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Duration (mins)</Label>
                <Input type="number" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} />
              </div>
              <div>
                <Label className="text-xs">Initial Status</Label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as "SCHEDULED" | "LIVE" | "DRAFT")}
                >
                  <option value="LIVE">LIVE (Immediate)</option>
                  <option value="SCHEDULED">SCHEDULED</option>
                  <option value="DRAFT">DRAFT</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span>
                Detected <strong>{questions.length}</strong> questions ({approvedCount} approved)
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setQuestions((p) => p.map((q) => ({ ...q, approved: q.warnings.length === 0 })))}
              >
                Approve All Valid
              </Button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {questions.map((q, idx) => (
                <div key={q.tempId} className="border border-border rounded p-2.5 text-xs flex items-start justify-between gap-3">
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="checkbox"
                        checked={q.approved}
                        onChange={(e) => {
                          const next = [...questions];
                          next[idx].approved = e.target.checked;
                          setQuestions(next);
                        }}
                      />
                      <span className="font-semibold">#{idx + 1}</span>
                      <Input
                        className="h-7 text-xs w-64"
                        value={q.title}
                        onChange={(e) => {
                          const next = [...questions];
                          next[idx].title = e.target.value;
                          setQuestions(next);
                        }}
                      />
                      <Badge variant="outline">{q.type}</Badge>
                      <Badge variant="secondary">{q.marks} pts</Badge>
                    </div>
                    {q.warnings.length > 0 && (
                      <div className="text-amber-600 dark:text-amber-400 flex items-center gap-1">
                        <AlertTriangle className="h-3.5 w-3.5" /> {q.warnings.join(" ")}
                      </div>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setQuestions((p) => p.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>

            <Button onClick={commitZipExam} disabled={committing || approvedCount === 0} data-testid="zip-create-test-btn">
              {committing ? "Creating Exam..." : `Create Test (${approvedCount} Questions -> 1 Exam)`}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
