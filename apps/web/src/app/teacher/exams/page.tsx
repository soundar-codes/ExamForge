"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ZipExamImporter } from "@/components/zip-exam-importer";
import { PlatformExamImporter } from "@/components/platform-exam-importer";
import { McqBulkImporter } from "@/components/mcq-bulk-importer";

interface ExamRow {
  id: string;
  title: string;
  examType: string;
  startTime?: string;
  endTime?: string;
  durationMinutes: number;
  status: string;
  isPractice: boolean;
  totalMarks: number;
  _count: { examQuestions: number; examStudents: number; attempts: number };
}

function istInputToIso(val: string): string {
  return new Date(`${val}:00+05:30`).toISOString();
}

function isoToIstInput(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return parts.replace(" ", "T").slice(0, 16);
}

interface QuestionOpt {
  id: string;
  title: string;
  type: string;
  marks: number;
}

interface SectionDraft {
  title: string;
  durationMinutes: number;
  instructions: string;
  allowRevisit: boolean;
}

export default function TeacherExamsPage() {
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [questions, setQuestions] = useState<QuestionOpt[]>([]);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [examType, setExamType] = useState("Weekly Quiz");
  const [examMode, setExamMode] = useState<"MCQ_ONLY" | "CODING_ONLY" | "MIXED">("MIXED");
  const [selectCountInput, setSelectCountInput] = useState(5);
  const [examFormError, setExamFormError] = useState("");
  const [deleteExamModal, setDeleteExamModal] = useState<{ id: string; title: string; status: string; activeWarning?: string } | null>(null);
  const [confirmActiveDelete, setConfirmActiveDelete] = useState(false);
  const [deletingExam, setDeletingExam] = useState(false);
  const [examActionMsg, setExamActionMsg] = useState("");

  async function confirmDeleteExam() {
    if (!deleteExamModal) return;
    setDeletingExam(true);
    setExamActionMsg("");
    try {
      const res = await fetch(`/api/teacher/exams/${deleteExamModal.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmActive: confirmActiveDelete }),
      });
      const d = await res.json();
      if (res.status === 409 && d.requiresActiveConfirmation) {
        setDeleteExamModal({ ...deleteExamModal, activeWarning: d.error });
        setDeletingExam(false);
        return;
      }
      if (!res.ok) {
        setExamActionMsg(d.error || "Failed to delete test");
      } else {
        setExamActionMsg(`Permanently deleted "${deleteExamModal.title}" (${d.counts?.attempts ?? 0} attempts, ${d.counts?.submissions ?? 0} submissions removed).`);
        setDeleteExamModal(null);
        setConfirmActiveDelete(false);
        await load();
      }
    } finally {
      setDeletingExam(false);
    }
  }
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [maxViolations, setMaxViolations] = useState(5);
  const [isPractice, setIsPractice] = useState(false);
  const [createStart, setCreateStart] = useState("");
  const [createEnd, setCreateEnd] = useState("");
  const [createStatus, setCreateStatus] = useState<"LIVE" | "SCHEDULED" | "DRAFT">("LIVE");
  const [targetDepartment, setTargetDepartment] = useState("");
  const [targetYear, setTargetYear] = useState("");
  const [targetSection, setTargetSection] = useState("");
  const [targetAllStudents, setTargetAllStudents] = useState(false);
  const [sections, setSections] = useState<SectionDraft[]>([]);
  const [questionSectionMap, setQuestionSectionMap] = useState<Record<string, number>>({});
  const [selectedQIds, setSelectedQIds] = useState<string[]>([]);
  const [schedExamId, setSchedExamId] = useState<string | null>(null);
  const [schedStart, setSchedStart] = useState("");
  const [schedEnd, setSchedEnd] = useState("");
  const [schedDuration, setSchedDuration] = useState(60);
  const [enrollExamId, setEnrollExamId] = useState<string | null>(null);
  const [reassignExamId, setReassignExamId] = useState<string | null>(null);
  const [reassignTarget, setReassignTarget] = useState("ALL");
  const [reassignReason, setReassignReason] = useState("");
  const [reassignMsg, setReassignMsg] = useState("");
  const [showZipImporter, setShowZipImporter] = useState(false);
  const [showPlatformImporter, setShowPlatformImporter] = useState(false);
  const [csvEmails, setCsvEmails] = useState("student1@exam.local\nnewstudent@exam.local,New Student,CSE,2");
  const [credentials, setCredentials] = useState<{ email: string; accessCode: string }[]>([]);

  async function load() {
    const [eRes, qRes] = await Promise.all([fetch("/api/teacher/exams"), fetch("/api/teacher/questions")]);
    if (eRes.ok) setExams((await eRes.json()).exams ?? []);
    if (qRes.ok) setQuestions((await qRes.json()).questions ?? []);
  }

  useEffect(() => {
    load();
  }, []);

  async function createExam(e: React.FormEvent) {
    e.preventDefault();
    const now = new Date();
    const start = createStart ? new Date(istInputToIso(createStart)) : now;
    const end = createEnd ? new Date(istInputToIso(createEnd)) : new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
    const chosen = questions.filter((q) => selectedQIds.includes(q.id));
    setExamFormError("");
    const res = await fetch("/api/teacher/exams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        instructions,
        examType,
        examMode,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        durationMinutes: Number(durationMinutes),
        maxViolations: Number(maxViolations),
        // Multiple faces are not accepted as valid; configurable face-count thresholds deferred to next update.
        proctoringConfig: { maxFaces: 1 },
        isPractice,
        status: createStatus,
        targetAllStudents,
        ...(targetDepartment.trim() ? { targetDepartment: targetDepartment.trim() } : {}),
        ...(targetYear.trim() ? { targetYear: Number(targetYear) } : {}),
        ...(targetSection.trim() ? { targetSection: targetSection.trim() } : {}),
        ...(sections.length > 0
          ? {
              sections: sections.map((s, idx) => ({
                title: s.title,
                durationMinutes: Number(s.durationMinutes) || null,
                instructions: s.instructions,
                allowRevisit: s.allowRevisit,
                position: idx,
              })),
            }
          : {}),
        questions: chosen.map((q, idx) => ({
          questionId: q.id,
          sectionIndex: sections.length > 0 ? questionSectionMap[q.id] ?? 0 : null,
          position: idx,
          marks: q.marks,
        })),
      }),
    });
    if (res.ok) {
      setTitle("");
      setInstructions("");
      setCreateStart("");
      setCreateEnd("");
      setSections([]);
      setSelectedQIds([]);
      load();
    }
  }

  async function updateExamStatus(examId: string, status: "CANCELLED" | "LIVE") {
    await fetch(`/api/teacher/exams/${examId}/schedule`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    load();
  }

  async function scheduleExam(e: React.FormEvent) {
    e.preventDefault();
    if (!schedExamId || !schedStart || !schedEnd) return;
    await fetch(`/api/teacher/exams/${schedExamId}/schedule`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        startTime: istInputToIso(schedStart),
        endTime: istInputToIso(schedEnd),
        durationMinutes: Number(schedDuration) || 60,
      }),
    });
    setSchedExamId(null);
    load();
  }

  async function submitReassign(e: React.FormEvent) {
    e.preventDefault();
    if (!reassignExamId) return;
    setReassignMsg("");
    const res = await fetch(`/api/teacher/exams/${reassignExamId}/reassign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetType: reassignTarget,
        reason: reassignReason,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setReassignMsg(data.error || "Reassignment failed");
      return;
    }
    setReassignMsg(`Reassigned exam to ${data.reassignedCount} student(s).`);
    setReassignReason("");
    load();
  }

  async function enrollStudents() {
    if (!enrollExamId) return;
    const students = csvEmails
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [email, fullName, department, year] = line.split(",").map((s) => s.trim());
        return { email, fullName, department, yearOfStudy: year ? Number(year) : 1 };
      });
    const res = await fetch(`/api/teacher/exams/${enrollExamId}/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ students }),
    });
    if (res.ok) {
      const data = await res.json();
      setCredentials(data.credentials ?? []);
      load();
    }
  }

  function downloadCsv() {
    const csv = ["email,accessCode", ...credentials.map((c) => `${c.email},${c.accessCode}`)].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "exam-credentials.csv";
    a.click();
  }

  async function duplicateExam(examId: string) {
    await fetch("/api/teacher/exams/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "DUPLICATE", examIds: [examId] }),
    });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant={showZipImporter ? "default" : "outline"}
          onClick={() => {
            setShowZipImporter((v) => !v);
            setShowPlatformImporter(false);
          }}
          data-testid="open-zip-importer-btn"
        >
          Upload Test ZIP
        </Button>
        <Button
          type="button"
          variant={showPlatformImporter ? "default" : "outline"}
          onClick={() => {
            setShowPlatformImporter((v) => !v);
            setShowZipImporter(false);
          }}
          data-testid="open-platform-importer-btn"
        >
          Import from Coding Platforms
        </Button>
        <span className="text-xs text-muted-foreground ml-auto">Default Timezone: Asia/Kolkata (IST)</span>
      </div>

      {showZipImporter && (
        <ZipExamImporter onCreated={load} onClose={() => setShowZipImporter(false)} />
      )}

      {showPlatformImporter && (
        <PlatformExamImporter onCreated={load} onClose={() => setShowPlatformImporter(false)} />
      )}

      <Card>
        <CardHeader><CardTitle>Create Exam</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={createExam} className="space-y-4">
            <div className="grid md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <Label>Exam Title</Label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
              </div>
              <div>
                <Label>Type</Label>
                <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={examType} onChange={(e) => setExamType(e.target.value)}>
                  <option>Weekly Quiz</option>
                  <option>Mid-term</option>
                  <option>Placement Drill</option>
                  <option>Mock Test</option>
                </select>
              </div>
              <div>
                <Label>Exam Mode</Label>
                <select
                  data-testid="exam-mode-select"
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={examMode}
                  onChange={(e) => {
                    const m = e.target.value as "MCQ_ONLY" | "CODING_ONLY" | "MIXED";
                    setExamMode(m);
                    setSelectedQIds([]);
                    setExamFormError("");
                  }}
                >
                  <option value="MIXED">Mixed Exam (MCQ + Coding)</option>
                  <option value="MCQ_ONLY">MCQ Only Exam</option>
                  <option value="CODING_ONLY">Coding Only Exam</option>
                </select>
              </div>
              <div>
                <Label>Duration (mins)</Label>
                <Input type="number" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} />
              </div>
              <div>
                <Label>Max Violations</Label>
                <Input type="number" min={1} max={50} value={maxViolations} onChange={(e) => setMaxViolations(Number(e.target.value))} />
              </div>
              {/* TODO(next-update): Configurable face-count violation thresholds deferred to next update */}
              <div>
                <Label>Start Date &amp; Time (IST)</Label>
                <Input type="datetime-local" value={createStart} onChange={(e) => setCreateStart(e.target.value)} />
              </div>
              <div>
                <Label>End Date &amp; Time (IST)</Label>
                <Input type="datetime-local" value={createEnd} onChange={(e) => setCreateEnd(e.target.value)} />
              </div>
              <div>
                <Label>Initial Status</Label>
                <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={createStatus} onChange={(e) => setCreateStatus(e.target.value as "LIVE" | "SCHEDULED" | "DRAFT")}>
                  <option value="LIVE">Live Immediately</option>
                  <option value="SCHEDULED">Scheduled</option>
                  <option value="DRAFT">Draft</option>
                </select>
              </div>
              <div>
                <Label>Target Department (optional)</Label>
                <Input placeholder="e.g. CSE" value={targetDepartment} onChange={(e) => setTargetDepartment(e.target.value)} disabled={targetAllStudents} />
              </div>
              <div>
                <Label>Target Year (optional)</Label>
                <Input type="number" min={1} max={6} placeholder="e.g. 3" value={targetYear} onChange={(e) => setTargetYear(e.target.value)} disabled={targetAllStudents} />
              </div>
              <div>
                <Label>Target Section (optional)</Label>
                <Input placeholder="e.g. A" value={targetSection} onChange={(e) => setTargetSection(e.target.value)} disabled={targetAllStudents} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={targetAllStudents} onChange={(e) => setTargetAllStudents(e.target.checked)} />
              Open to all active students (including newly imported students)
            </label>
            <div>
              <Label>Exam Description / Instructions</Label>
              <Textarea rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Instructions for students..." />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={isPractice} onChange={(e) => setIsPractice(e.target.checked)} />
              Practice / Mock mode (no proctoring)
            </label>

            {/* Multi-Section Builder */}
            <div className="space-y-2 border border-border rounded p-3">
              <div className="flex items-center justify-between">
                <Label>Exam Sections ({sections.length})</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSections((prev) => [
                      ...prev,
                      { title: `Section ${prev.length + 1}`, durationMinutes: 30, instructions: "", allowRevisit: true },
                    ])
                  }
                >
                  Add Section
                </Button>
              </div>
              {sections.map((sec, idx) => (
                <div key={idx} className="grid md:grid-cols-4 gap-2 items-center border border-border/60 p-2 rounded">
                  <Input
                    value={sec.title}
                    placeholder="Section title"
                    onChange={(e) => {
                      const next = [...sections];
                      next[idx].title = e.target.value;
                      setSections(next);
                    }}
                  />
                  <Input
                    type="number"
                    value={sec.durationMinutes}
                    placeholder="Mins"
                    onChange={(e) => {
                      const next = [...sections];
                      next[idx].durationMinutes = Number(e.target.value);
                      setSections(next);
                    }}
                  />
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={sec.allowRevisit}
                      onChange={(e) => {
                        const next = [...sections];
                        next[idx].allowRevisit = e.target.checked;
                        setSections(next);
                      }}
                    />
                    Allow Revisit
                  </label>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setSections(sections.filter((_, i) => i !== idx))}>
                    Remove
                  </Button>
                </div>
              ))}
            </div>

            {examMode === "MCQ_ONLY" && (
              <McqBulkImporter
                onImported={(createdIds) => {
                  load();
                  setSelectedQIds((prev) => Array.from(new Set([...prev, ...createdIds])));
                }}
              />
            )}

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <Label>
                  Assign Questions ({examMode === "MCQ_ONLY" ? "MCQs Only" : examMode === "CODING_ONLY" ? "Coding/SQL Only" : "All Types"})
                </Label>
                <div className="flex items-center gap-1.5 text-xs">
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    className="h-7 w-20 text-xs"
                    value={selectCountInput}
                    onChange={(e) => setSelectCountInput(Number(e.target.value))}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => {
                      const eligible = questions.filter((q) =>
                        examMode === "MCQ_ONLY"
                          ? q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI"
                          : examMode === "CODING_ONLY"
                          ? q.type === "CODING" || q.type === "SQL"
                          : true
                      );
                      if (eligible.length < selectCountInput) {
                        setExamFormError(
                          `Insufficient eligible questions: requested ${selectCountInput}, but only ${eligible.length} available.`
                        );
                        return;
                      }
                      setExamFormError("");
                      setSelectedQIds(eligible.slice(0, selectCountInput).map((q) => q.id));
                    }}
                  >
                    Select {selectCountInput} Questions
                  </Button>
                </div>
              </div>
              {examFormError && <p className="text-xs text-destructive mb-1">{examFormError}</p>}
              <div className="grid md:grid-cols-2 gap-2 mt-1 max-h-40 overflow-y-auto border border-border p-2 rounded">
                {questions
                  .filter((q) =>
                    examMode === "MCQ_ONLY"
                      ? q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI"
                      : examMode === "CODING_ONLY"
                      ? q.type === "CODING" || q.type === "SQL"
                      : true
                  )
                  .map((q) => (
                  <div key={q.id} className="flex items-center justify-between gap-2 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selectedQIds.includes(q.id)}
                        onChange={(e) =>
                          setSelectedQIds((prev) =>
                            e.target.checked ? [...prev, q.id] : prev.filter((id) => id !== q.id)
                          )
                        }
                      />
                      <span>{q.title}</span>
                      <Badge variant="outline">{q.type}</Badge>
                    </label>
                    {sections.length > 0 && selectedQIds.includes(q.id) && (
                      <select
                        className="h-7 rounded border border-input bg-background px-1.5 text-xs"
                        value={questionSectionMap[q.id] ?? 0}
                        onChange={(e) => setQuestionSectionMap((p) => ({ ...p, [q.id]: Number(e.target.value) }))}
                      >
                        {sections.map((s, sIdx) => (
                          <option key={sIdx} value={sIdx}>{s.title}</option>
                        ))}
                      </select>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <Button type="submit">Create Exam</Button>
          </form>
        </CardContent>
      </Card>

      {schedExamId && (
        <Card>
          <CardHeader><CardTitle>Schedule Exam Window (Timezone: Asia/Kolkata)</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={scheduleExam} className="flex flex-wrap items-end gap-3">
              <div>
                <Label>Start Time</Label>
                <Input type="datetime-local" value={schedStart} onChange={(e) => setSchedStart(e.target.value)} required />
              </div>
              <div>
                <Label>End Time</Label>
                <Input type="datetime-local" value={schedEnd} onChange={(e) => setSchedEnd(e.target.value)} required />
              </div>
              <div>
                <Label>Duration (mins)</Label>
                <div className="flex items-center gap-1">
                  <Input type="number" className="w-24" value={schedDuration} onChange={(e) => setSchedDuration(Number(e.target.value))} />
                  {[30, 60, 90, 120].map((m) => (
                    <Button key={m} type="button" size="sm" variant="outline" onClick={() => setSchedDuration(m)}>
                      {m}m
                    </Button>
                  ))}
                </div>
              </div>
              <Button type="submit">Save Schedule</Button>
              <Button type="button" variant="ghost" onClick={() => setSchedExamId(null)}>Cancel</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {reassignExamId && (
        <Card>
          <CardHeader><CardTitle>Reassign Exam (Preserves Previous Attempts)</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={submitReassign} className="flex flex-wrap items-end gap-3">
              <div>
                <Label>Target Students</Label>
                <select
                  className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
                  value={reassignTarget}
                  onChange={(e) => setReassignTarget(e.target.value)}
                >
                  <option value="ALL">All Enrolled Students</option>
                  <option value="NOT_ATTEMPTED">Not Attempted</option>
                  <option value="ABSENT">Absent</option>
                  <option value="FAILED">Failed</option>
                  <option value="TERMINATED">Terminated</option>
                  <option value="SUBMITTED">Previously Submitted</option>
                </select>
              </div>
              <div className="flex-1 min-w-[200px]">
                <Label>Reason / Note</Label>
                <Input value={reassignReason} onChange={(e) => setReassignReason(e.target.value)} placeholder="e.g. Retake window granted" />
              </div>
              <Button type="submit">Reassign Exam</Button>
              <Button type="button" variant="ghost" onClick={() => { setReassignExamId(null); setReassignMsg(""); }}>Close</Button>
            </form>
            {reassignMsg && <p className="text-xs mt-2 text-emerald-600 dark:text-emerald-400">{reassignMsg}</p>}
          </CardContent>
        </Card>
      )}

      {enrollExamId && (
        <Card>
          <CardHeader><CardTitle>Enroll Students (CSV: email,fullName,dept,year)</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Textarea rows={4} value={csvEmails} onChange={(e) => setCsvEmails(e.target.value)} />
            <div className="flex gap-2">
              <Button onClick={enrollStudents}>Generate Access Codes & Enroll</Button>
              {credentials.length > 0 && <Button variant="outline" onClick={downloadCsv}>Download CSV</Button>}
              <Button variant="ghost" onClick={() => setEnrollExamId(null)}>Close</Button>
            </div>
            {credentials.length > 0 && (
              <pre className="text-xs bg-muted p-2 rounded">{JSON.stringify(credentials, null, 2)}</pre>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-3">
        {exams.map((ex) => (
          <Card key={ex.id}>
            <CardContent className="p-4 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{ex.title}</span>
                  <Badge variant={ex.status === "LIVE" ? "success" : "outline"}>{ex.status}</Badge>
                  {ex.isPractice && <Badge variant="secondary">Practice</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {ex.examType} • {ex.durationMinutes}m • {ex._count.examQuestions} Qs • {ex._count.examStudents} Students • {ex._count.attempts} Attempts
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild>
                  <a href={`/teacher/exams/${ex.id}/monitor`}>Monitor</a>
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={`/teacher/exams/${ex.id}/results`}>Results</a>
                </Button>
                <Button size="sm" variant="outline" onClick={() => duplicateExam(ex.id)}>
                  Duplicate
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSchedExamId(ex.id);
                    setSchedStart(isoToIstInput(ex.startTime));
                    setSchedEnd(isoToIstInput(ex.endTime));
                    setSchedDuration(ex.durationMinutes || 60);
                  }}
                >
                  Schedule
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setReassignExamId(ex.id); setReassignMsg(""); }}>
                  Reassign
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEnrollExamId(ex.id)}>
                  Assign Students
                </Button>
                {ex.status !== "CANCELLED" ? (
                  <Button size="sm" variant="ghost" onClick={() => updateExamStatus(ex.id, "CANCELLED")}>
                    Cancel
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => updateExamStatus(ex.id, "LIVE")}>
                    Reopen
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="destructive"
                  data-testid={`teacher-delete-exam-${ex.id}`}
                  onClick={() => {
                    setConfirmActiveDelete(false);
                    setDeleteExamModal({
                      id: ex.id,
                      title: ex.title,
                      status: ex.status,
                      activeWarning: ex.status === "LIVE" ? `Test "${ex.title}" is currently LIVE.` : undefined,
                    });
                  }}
                >
                  Delete Test
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {examActionMsg && <p className="text-xs font-medium text-emerald-600" data-testid="teacher-exam-action-msg">{examActionMsg}</p>}

      {deleteExamModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" data-testid="teacher-delete-exam-modal">
          <div className="bg-card border border-border rounded-lg p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold text-destructive">Permanently Delete Test</h3>
            <p className="text-sm text-muted-foreground">
              Permanently delete &quot;{deleteExamModal.title}&quot; and all associated questions, attempts, answers, submissions, and proctoring events? This cannot be undone.
            </p>
            {deleteExamModal.activeWarning && (
              <div className="border border-destructive/40 bg-destructive/10 rounded p-3 text-xs space-y-2">
                <p className="font-semibold text-destructive">{deleteExamModal.activeWarning}</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={confirmActiveDelete} onChange={(e) => setConfirmActiveDelete(e.target.checked)} />
                  <span>I understand students may be actively taking this test and want to permanently delete it.</span>
                </label>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={deletingExam} onClick={() => setDeleteExamModal(null)}>Cancel</Button>
              <Button
                variant="destructive"
                data-testid="teacher-confirm-delete-exam-btn"
                disabled={deletingExam || (Boolean(deleteExamModal.activeWarning) && !confirmActiveDelete)}
                onClick={confirmDeleteExam}
              >
                {deletingExam ? "Deleting..." : "Permanently Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
