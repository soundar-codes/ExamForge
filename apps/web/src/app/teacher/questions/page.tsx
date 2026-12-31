"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import JSZip from "jszip";
import { Copy, Plus, Eye, Trash2, Upload, Loader2, CheckCircle2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QuestionRenderer } from "@/components/question-renderer";
import { CodingQuestionView } from "@/components/coding-question-view";

interface TestCaseDraft {
  input: string;
  expectedOutput: string;
  isSample: boolean;
  isHidden: boolean;
  weight: number;
  explanation?: string;
}

interface McqOptionDraft {
  label: string;
  isCorrect: boolean;
}

interface QuestionItem {
  id: string;
  type: string;
  title: string;
  statement: string;
  constraints?: string;
  ioFormat?: string;
  difficulty: string;
  topic: string;
  marks: number;
  testCases: TestCaseDraft[];
  mcqOptions: McqOptionDraft[];
  hiddenCount?: number;
  needsMoreHiddenTests?: boolean;
  archivedAt?: string | null;
  _count: { examQuestions: number };
}

interface ImportedQuestionDraft {
  tempId: string;
  number: number;
  title: string;
  type: "CODING" | "MCQ_SINGLE" | "MCQ_MULTI" | "SHORT_ANSWER" | "SQL";
  subject: string;
  topic: string;
  difficulty: "Easy" | "Medium" | "Hard";
  marks: number;
  statement: string;
  sqlDialect?: string;
  sqlSchema?: string;
  sqlSeedData?: string;
  testCases: TestCaseDraft[];
  mcqOptions: McqOptionDraft[];
  approved: boolean;
  warnings: string[];
}

export default function TeacherQuestionsPage() {
  const searchParams = useSearchParams();
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [selectedImportFile, setSelectedImportFile] = useState<File | null>(null);
  const [importBatchId, setImportBatchId] = useState("");
  const [importQuestions, setImportQuestions] = useState<ImportedQuestionDraft[]>([]);
  const [importSummary, setImportSummary] = useState<{
    found: number;
    approved: number;
    created: number;
    failed: number;
    createdIds: string[];
  } | null>(null);
  const [importExamTitle, setImportExamTitle] = useState("Imported Assessment");
  const [importExamDuration, setImportExamDuration] = useState(60);
  const [importExamCreatedId, setImportExamCreatedId] = useState<string | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importErr, setImportErr] = useState("");
  const [previewMode, setPreviewMode] = useState(false);

  // Form state
  const [type, setType] = useState<"CODING" | "MCQ_SINGLE" | "MCQ_MULTI" | "SHORT_ANSWER" | "SQL">("CODING");
  const [sqlDialect, setSqlDialect] = useState("PostgreSQL");
  const [sqlSchema, setSqlSchema] = useState("");
  const [sqlSeedData, setSqlSeedData] = useState("");
  const [sqlOrderSensitive, setSqlOrderSensitive] = useState(false);
  const [title, setTitle] = useState("");
  const [statement, setStatement] = useState("");
  const [constraints, setConstraints] = useState("");
  const [ioFormat, setIoFormat] = useState("");
  const [difficulty, setDifficulty] = useState<"Easy" | "Medium" | "Hard">("Medium");
  const [topic, setTopic] = useState("Algorithms");
  const [marks, setMarks] = useState(10);
  const [timeLimitMs, setTimeLimitMs] = useState(2000);
  const [memoryLimitMb, setMemoryLimitMb] = useState(256);
  const [checkerMode, setCheckerMode] = useState<"exact" | "ignore_whitespace" | "float_tolerance">("ignore_whitespace");
  const [testCases, setTestCases] = useState<TestCaseDraft[]>([
    { input: "1 2", expectedOutput: "3", isSample: true, isHidden: false, weight: 1, explanation: "1 + 2 = 3" },
    { input: "10 20", expectedOutput: "30", isSample: false, isHidden: true, weight: 2 },
  ]);
  const [mcqOptions, setMcqOptions] = useState<McqOptionDraft[]>([
    { label: "Option A", isCorrect: true },
    { label: "Option B", isCorrect: false },
  ]);
  const [bulkText, setBulkText] = useState("");
  const [error, setError] = useState("");
  const [ocrLang, setOcrLang] = useState<"eng" | "tam" | "eng+tam">("eng");
  const [ocrProgress, setOcrProgress] = useState<{ stage: string; pct: number; detail: string } | null>(null);
  const ocrAbortRef = React.useRef<AbortController | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<
    | { mode: "single"; id: string; title: string }
    | { mode: "bulk"; ids: string[] }
    | null
  >(null);

  async function load() {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (typeFilter) params.set("type", typeFilter);
    if (difficultyFilter) params.set("difficulty", difficultyFilter);
    if (subjectFilter) params.set("subject", subjectFilter);
    if (includeArchived) params.set("includeArchived", "true");
    const res = await fetch(`/api/teacher/questions?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setQuestions(data.questions);
    }
  }

  useEffect(() => {
    const action = searchParams.get("action");
    if (action === "import") setShowImport(true);
    if (action === "create") setShowCreate(true);
  }, [searchParams]);

  useEffect(() => {
    load();
  }, [search, typeFilter, difficultyFilter, subjectFilter, includeArchived]);

  async function toggleArchive(id: string, archived: boolean) {
    const res = await fetch(`/api/teacher/questions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(archived ? { archived: true } : { restore: true }),
    });
    if (res.ok) {
      setActionMsg({ type: "ok", text: archived ? "Question archived." : "Question restored successfully." });
      load();
    } else {
      const d = await res.json().catch(() => ({}));
      setActionMsg({ type: "err", text: typeof d.error === "string" ? d.error : "Action failed." });
    }
  }

  async function executeDelete() {
    if (!confirmDelete || deleteBusy) return;
    setDeleteBusy(true);
    setActionMsg(null);
    try {
      if (confirmDelete.mode === "single") {
        const res = await fetch(`/api/teacher/questions/${confirmDelete.id}`, { method: "DELETE" });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setActionMsg({ type: "err", text: typeof d.error === "string" ? d.error : "Unable to delete question." });
        } else {
          setSelectedIds((prev) => prev.filter((x) => x !== confirmDelete.id));
          setActionMsg({
            type: "ok",
            text: d.archived ? "Question archived to preserve historical exam records." : "Question deleted successfully.",
          });
          load();
        }
      } else {
        const res = await fetch("/api/teacher/questions/bulk", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: confirmDelete.ids }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setActionMsg({ type: "err", text: typeof d.error === "string" ? d.error : "Bulk delete failed." });
        } else {
          setSelectedIds([]);
          const parts = [
            d.deleted ? `${d.deleted} deleted` : "",
            d.archived ? `${d.archived} archived` : "",
            d.skippedLive ? `${d.skippedLive} skipped (in live exam)` : "",
            d.forbidden ? `${d.forbidden} skipped (not owned)` : "",
          ].filter(Boolean);
          setActionMsg({ type: "ok", text: parts.length ? `Bulk operation complete: ${parts.join(", ")}.` : "No questions changed." });
          load();
        }
      }
    } finally {
      setDeleteBusy(false);
      setConfirmDelete(null);
    }
  }

  function addSingleCase() {
    setTestCases((prev) => [...prev, { input: "", expectedOutput: "", isSample: false, isHidden: true, weight: 1 }]);
  }

  function parseBulkCases() {
    setError("");
    const trimmed = bulkText.trim();
    if (!trimmed) return;
    try {
      let parsed: Partial<TestCaseDraft>[] = [];
      if (trimmed.startsWith("[")) {
        parsed = JSON.parse(trimmed);
      } else {
        // CSV: input,expectedOutput,isSample(optional)
        const lines = trimmed.split("\n").filter((l) => l.trim());
        parsed = lines.map((line) => {
          const [input = "", expectedOutput = "", flag] = line.split(",").map((s) => s.trim());
          const hasFlag = flag !== undefined && flag !== "";
          return {
            input: input.replaceAll("\\n", "\n"),
            expectedOutput: expectedOutput.replaceAll("\\n", "\n"),
            isSample: hasFlag ? flag === "true" || flag === "1" : undefined,
          };
        });
      }
      const mapped: TestCaseDraft[] = parsed.map((c, idx) => {
        const hasFlag = typeof c.isSample === "boolean";
        const isSample = hasFlag ? Boolean(c.isSample) : idx < 2;
        return {
          input: String(c.input ?? ""),
          expectedOutput: String(c.expectedOutput ?? ""),
          isSample,
          isHidden: !isSample,
          weight: Number(c.weight ?? 1),
          explanation: c.explanation,
        };
      });
      setTestCases(mapped);
    } catch {
      setError("Failed to parse JSON/CSV test cases.");
    }
  }

  async function handleZipUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    try {
      const zip = await JSZip.loadAsync(file);
      const inputs = new Map<string, string>();
      const outputs = new Map<string, string>();
      for (const [name, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const base = name.split("/").pop() || name;
        if (base.endsWith(".in")) {
          inputs.set(base.slice(0, -3), await entry.async("string"));
        } else if (base.endsWith(".out")) {
          outputs.set(base.slice(0, -4), await entry.async("string"));
        }
      }
      const keys = Array.from(inputs.keys()).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const cases: TestCaseDraft[] = keys
        .filter((k) => outputs.has(k))
        .map((k, idx) => ({
          input: inputs.get(k) || "",
          expectedOutput: outputs.get(k) || "",
          isSample: idx < 2,
          isHidden: idx >= 2,
          weight: 1,
        }));
      if (cases.length === 0) {
        setError("No matching .in / .out pairs found in ZIP.");
        return;
      }
      setTestCases(cases);
    } catch {
      setError("Invalid ZIP file.");
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/teacher/questions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type,
        title,
        statement,
        constraints,
        ioFormat,
        difficulty,
        topic,
        marks: Number(marks),
        timeLimitMs: Number(timeLimitMs),
        memoryLimitMb: Number(memoryLimitMb),
        checkerMode,
        testCases: type === "CODING" || type === "SQL" ? testCases : undefined,
        mcqOptions: type === "MCQ_SINGLE" || type === "MCQ_MULTI" ? mcqOptions : undefined,
        ...(type === "SQL" ? { sqlDialect, sqlSchema, sqlSeedData, sqlOrderSensitive } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(typeof data.error === "string" ? data.error : JSON.stringify(data.error));
      return;
    }
    setShowCreate(false);
    setTitle("");
    setStatement("");
    load();
  }

  async function cloneQuestion(id: string) {
    await fetch(`/api/teacher/questions/${id}`, { method: "POST" });
    load();
  }

  async function processImportFile(file: File | null, allowOcrFallback = true) {
    if (!file) return;
    setImportBusy(true);
    setImportErr("");
    setOcrProgress(null);
    setImportSummary(null);
    setImportExamCreatedId(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/teacher/questions/import/parse", { method: "POST", body: fd });
      const d = await res.json();
      if (!res.ok) {
        // Automatic browser-side Tesseract.js OCR fallback (EN / TA / EN+TA) for scanned & mixed PDFs
        if (allowOcrFallback && d?.needsOcr && file.name.toLowerCase().endsWith(".pdf")) {
          const ctrl = new AbortController();
          ocrAbortRef.current = ctrl;
          try {
            const { runBrowserPdfOcr } = await import("@/lib/client-pdf-ocr");
            const ocrText = await runBrowserPdfOcr({
              file,
              lang: ocrLang,
              signal: ctrl.signal,
              onProgress: (p) => setOcrProgress(p),
            });
            if (!ocrText || ocrText.trim().length < 15) {
              setImportErr("OCR could not detect readable text on this PDF. Try a higher-resolution scan or switch OCR language.");
              setImportQuestions([]);
              return;
            }
            const ocrFd = new FormData();
            ocrFd.append("file", file);
            ocrFd.append("ocrText", ocrText);
            const res2 = await fetch("/api/teacher/questions/import/parse", { method: "POST", body: ocrFd });
            const d2 = await res2.json();
            if (!res2.ok) {
              setImportErr(d2.error || "Failed to structure OCR text.");
              setImportQuestions([]);
              return;
            }
            setImportBatchId(d2.batchId);
            setImportQuestions(d2.questions || []);
            return;
          } catch (ocrErr) {
            if (ocrErr instanceof DOMException && ocrErr.name === "AbortError") {
              setImportErr("OCR cancelled.");
            } else {
              setImportErr("Browser OCR could not process this PDF. Verify internet access for OCR language data and retry.");
            }
            setImportQuestions([]);
            return;
          } finally {
            ocrAbortRef.current = null;
            setOcrProgress(null);
          }
        }
        setImportErr(d.error || "Failed to parse file");
        setImportQuestions([]);
        return;
      }
      setImportBatchId(d.batchId);
      setImportQuestions(d.questions || []);
    } catch {
      setImportErr("Upload failed");
    } finally {
      setImportBusy(false);
    }
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null;
    setSelectedImportFile(file);
    setImportErr("");
    setImportSummary(null);
    if (file) {
      processImportFile(file);
    }
  }

  async function commitImportedQuestions() {
    if (!importBatchId || importBusy) return;
    setImportBusy(true);
    setImportErr("");
    try {
      const res = await fetch("/api/teacher/questions/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId: importBatchId, questions: importQuestions }),
      });
      const d = await res.json();
      if (!res.ok) {
        setImportErr(d.error || "Commit failed");
        return;
      }
      setImportSummary({
        found: d.found,
        approved: d.approved,
        created: d.created,
        failed: d.failed,
        createdIds: d.createdIds || [],
      });
      load();
    } catch {
      setImportErr("Failed to create questions");
    } finally {
      setImportBusy(false);
    }
  }

  async function createExamFromImported() {
    if (!importSummary?.createdIds?.length) return;
    setImportBusy(true);
    setImportErr("");
    try {
      const now = new Date();
      const end = new Date(now.getTime() + 7 * 24 * 3600_000);
      const qPayload = importSummary.createdIds.map((qid, idx) => ({
        questionId: qid,
        position: idx,
        marks: 10,
      }));
      const res = await fetch("/api/teacher/exams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: importExamTitle.trim() || "Imported Assessment",
          examType: "Weekly Quiz",
          startTime: now.toISOString(),
          endTime: end.toISOString(),
          durationMinutes: Number(importExamDuration) || 60,
          status: "SCHEDULED",
          questions: qPayload,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setImportErr(d.error || "Failed to create exam");
        return;
      }
      setImportExamCreatedId(d.exam?.id || "created");
    } finally {
      setImportBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <Input placeholder="Search questions..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
          <Input placeholder="Subject..." value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} className="w-32" />
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="">All Types</option>
            <option value="CODING">Coding</option>
            <option value="SQL">SQL</option>
            <option value="MCQ_SINGLE">MCQ Single</option>
            <option value="MCQ_MULTI">MCQ Multi</option>
            <option value="SHORT_ANSWER">Short Answer</option>
          </select>
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={difficultyFilter}
            onChange={(e) => setDifficultyFilter(e.target.value)}
          >
            <option value="">All Difficulties</option>
            <option value="Easy">Easy</option>
            <option value="Medium">Medium</option>
            <option value="Hard">Hard</option>
          </select>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />
            Archived
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowImport(!showImport)}>
            <Upload className="h-4 w-4" /> Import Questions from File
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href="/api/teacher/questions/bulk" download="questions-export.json">Export JSON</a>
          </Button>
          <Button onClick={() => setShowCreate(!showCreate)}>
            <Plus className="h-4 w-4" />
            {showCreate ? "Close Authoring" : "New Question"}
          </Button>
        </div>
      </div>

      {showImport && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Import Questions from File (.docx, .pdf, .txt, .md, .csv, .json, .xlsx)</CardTitle>
            <div className="flex flex-wrap gap-2 text-xs">
              <a className="underline" href="/api/teacher/questions/template?format=docx">DOCX Template</a>
              <a className="underline" href="/api/teacher/questions/template?format=csv">CSV Template</a>
              <a className="underline" href="/api/teacher/questions/template?format=json">JSON Template</a>
              <a className="underline" href="/api/teacher/questions/template?format=example12">12-Q Example DOCX</a>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Input
                data-testid="question-import-file"
                type="file"
                accept=".docx,.pdf,.txt,.md,.csv,.json,.xlsx"
                onChange={handleFileSelected}
                className="max-w-md"
              />
              <select
                aria-label="OCR Language"
                data-testid="ocr-lang-select"
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                value={ocrLang}
                onChange={(e) => setOcrLang(e.target.value as "eng" | "tam" | "eng+tam")}
              >
                <option value="eng">OCR: English</option>
                <option value="tam">OCR: Tamil</option>
                <option value="eng+tam">OCR: English + Tamil</option>
              </select>
              <Button
                type="button"
                size="sm"
                data-testid="process-file-btn"
                disabled={!selectedImportFile || importBusy}
                onClick={() => processImportFile(selectedImportFile)}
              >
                {importBusy ? <><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin mr-1" /> Processing...</> : "Process File"}
              </Button>
              {ocrProgress && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => ocrAbortRef.current?.abort()}
                >
                  Cancel OCR
                </Button>
              )}
            </div>
            {ocrProgress && (
              <div role="status" data-testid="ocr-progress-bar" className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-medium">
                  <span>{ocrProgress.detail}</span>
                  <span className="font-mono">{ocrProgress.pct}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
                    style={{ width: `${Math.max(4, Math.min(100, ocrProgress.pct))}%` }}
                  />
                </div>
              </div>
            )}
            {selectedImportFile && (
              <div data-testid="selected-file-info" className="text-xs text-muted-foreground flex flex-wrap gap-3">
                <span>File: <strong className="text-foreground">{selectedImportFile.name}</strong></span>
                <span>Size: <strong>{(selectedImportFile.size / 1024).toFixed(1)} KB</strong></span>
                <span>Type: <strong>{selectedImportFile.type || selectedImportFile.name.split(".").pop()?.toUpperCase()}</strong></span>
              </div>
            )}
            {importErr && <p className="text-xs text-destructive bg-destructive/10 p-2 rounded">{importErr}</p>}
            {importSummary && (
              <div data-testid="import-summary" className="text-xs bg-emerald-500/10 border border-emerald-500/40 rounded p-3 space-y-3">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    Questions found: <strong>{importSummary.found}</strong> • Approved: <strong>{importSummary.approved}</strong> • Created: <strong>{importSummary.created}</strong> • Failed: <strong>{importSummary.failed}</strong>
                  </span>
                </div>
                {importSummary.createdIds.length > 0 && (
                  <div className="border-t border-emerald-500/30 pt-3 flex flex-wrap items-end gap-2">
                    <div>
                      <Label className="text-[11px]">Create One Exam from Imported Questions</Label>
                      <Input className="h-8 text-xs w-64" value={importExamTitle} onChange={(e) => setImportExamTitle(e.target.value)} />
                    </div>
                    <div>
                      <Label className="text-[11px]">Duration (mins)</Label>
                      <Input type="number" className="h-8 text-xs w-24" value={importExamDuration} onChange={(e) => setImportExamDuration(Number(e.target.value))} />
                    </div>
                    <Button type="button" size="sm" disabled={importBusy || Boolean(importExamCreatedId)} onClick={createExamFromImported}>
                      {importExamCreatedId ? "Exam Created" : `Create Exam (${importSummary.createdIds.length} Qs)`}
                    </Button>
                    {importExamCreatedId && (
                      <Link href="/teacher/exams" className="underline text-xs font-medium">View in Exams</Link>
                    )}
                  </div>
                )}
              </div>
            )}
            {importQuestions.length > 0 && !importSummary && (
              <div className="space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-sm font-medium">
                    Total questions detected: <strong>{importQuestions.length}</strong> (Review &amp; Approve)
                  </span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setImportQuestions((p) => p.map((q) => ({ ...q, approved: q.warnings.length === 0 })))}>
                      Approve All Valid
                    </Button>
                    <Button size="sm" data-testid="import-approved-btn" disabled={importBusy} onClick={commitImportedQuestions}>
                      Import Approved Questions
                    </Button>
                  </div>
                </div>
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {importQuestions.map((iq, idx) => {
                    const samples = iq.testCases.filter((t) => t.isSample);
                    const hiddenCount = iq.testCases.filter((t) => t.isHidden).length;
                    return (
                      <div key={iq.tempId} className="border border-border rounded p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="checkbox"
                              checked={iq.approved}
                              onChange={(e) => {
                                const next = [...importQuestions];
                                next[idx].approved = e.target.checked;
                                setImportQuestions(next);
                              }}
                            />
                            <span className="font-mono">#{iq.number}</span>
                            <Input
                              className="h-7 text-xs"
                              value={iq.title}
                              onChange={(e) => {
                                const next = [...importQuestions];
                                next[idx].title = e.target.value;
                                setImportQuestions(next);
                              }}
                            />
                            <Badge variant="outline">{iq.type}</Badge>
                            <Badge variant="secondary">{iq.difficulty}</Badge>
                            <span>{iq.marks} pts</span>
                          </div>
                          <Button size="sm" variant="ghost" onClick={() => setImportQuestions(importQuestions.filter((_, i) => i !== idx))}>
                            Remove
                          </Button>
                        </div>
                        <Textarea
                          rows={2}
                          className="text-xs"
                          value={iq.statement}
                          onChange={(e) => {
                            const next = [...importQuestions];
                            next[idx].statement = e.target.value;
                            setImportQuestions(next);
                          }}
                        />
                        <div className="rounded border border-border/60 bg-background/60 p-2.5">
                          <QuestionRenderer question={iq} />
                        </div>
                        <div className="text-muted-foreground">
                          {iq.subject} / {iq.topic} • Samples: {samples.length} • Hidden (teacher-only): {hiddenCount}
                        </div>
                        {samples.length > 0 && (
                          <div className="grid sm:grid-cols-2 gap-2 bg-muted/30 p-2 rounded">
                            {samples.slice(0, 2).map((sc, sIdx) => (
                              <div key={sIdx} className="font-mono text-[11px]">
                                <div>Sample Input {sIdx + 1}: {sc.input || "(empty)"}</div>
                                <div>Sample Output {sIdx + 1}: {sc.expectedOutput}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        {iq.warnings.length > 0 && (
                          <div className="text-amber-600 dark:text-amber-400">{iq.warnings.join(" ")}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {showCreate && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Create Question</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={() => setPreviewMode(!previewMode)}>
              <Eye className="h-4 w-4" />
              {previewMode ? "Edit Mode" : "Student Preview"}
            </Button>
          </CardHeader>
          <CardContent>
            {previewMode ? (
              <div className="border border-border rounded-lg p-5 bg-background">
                <CodingQuestionView
                  question={{
                    title: title || "Untitled Question",
                    type,
                    difficulty,
                    topic,
                    marks,
                    timeLimitMs,
                    memoryLimitMb,
                    statement: statement || "Problem statement...",
                    constraints,
                    ioFormat,
                    sqlSchema,
                    sqlSeedData,
                    sampleCases: testCases
                      .filter((t) => t.isSample)
                      .map((tc, idx) => ({
                        id: `preview-${idx}`,
                        input: tc.input,
                        expectedOutput: tc.expectedOutput,
                        explanation: tc.explanation,
                      })),
                    hiddenCases: testCases
                      .filter((t) => !t.isSample)
                      .map((tc, idx) => ({
                        id: `preview-hidden-${idx}`,
                        input: tc.input,
                        expectedOutput: tc.expectedOutput,
                      })),
                  }}
                />
              </div>
            ) : (
              <form onSubmit={handleSave} className="space-y-4">
                <div className="grid md:grid-cols-4 gap-3">
                  <div>
                    <Label>Type</Label>
                    <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={type} onChange={(e) => setType(e.target.value as never)}>
                      <option value="CODING">Coding</option>
                      <option value="SQL">SQL</option>
                      <option value="MCQ_SINGLE">MCQ Single</option>
                      <option value="MCQ_MULTI">MCQ Multi</option>
                      <option value="SHORT_ANSWER">Short Answer</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <Label>Title</Label>
                    <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
                  </div>
                  <div>
                    <Label>Difficulty</Label>
                    <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={difficulty} onChange={(e) => setDifficulty(e.target.value as never)}>
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </div>
                </div>

                <div className="grid md:grid-cols-4 gap-3">
                  <div>
                    <Label>Topic</Label>
                    <Input value={topic} onChange={(e) => setTopic(e.target.value)} required />
                  </div>
                  <div>
                    <Label>Marks</Label>
                    <Input type="number" value={marks} onChange={(e) => setMarks(Number(e.target.value))} required />
                  </div>
                  {type === "CODING" && (
                    <>
                      <div>
                        <Label>Time Limit (ms)</Label>
                        <Input type="number" value={timeLimitMs} onChange={(e) => setTimeLimitMs(Number(e.target.value))} />
                      </div>
                      <div>
                        <Label>Checker Mode</Label>
                        <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={checkerMode} onChange={(e) => setCheckerMode(e.target.value as never)}>
                          <option value="ignore_whitespace">Ignore Whitespace</option>
                          <option value="exact">Exact</option>
                          <option value="float_tolerance">Float Tolerance</option>
                        </select>
                      </div>
                    </>
                  )}
                </div>

                <div>
                  <Label>Problem Statement (Markdown + LaTeX)</Label>
                  <Textarea rows={4} value={statement} onChange={(e) => setStatement(e.target.value)} required />
                </div>

                {(type === "CODING" || type === "SQL") && (
                  <>
                    {type === "SQL" && (
                      <div className="space-y-2 border border-border rounded p-3">
                        <div className="grid md:grid-cols-2 gap-3">
                          <div>
                            <Label>SQL Dialect</Label>
                            <Input value={sqlDialect} onChange={(e) => setSqlDialect(e.target.value)} />
                          </div>
                          <label className="flex items-center gap-2 text-xs pt-5">
                            <input type="checkbox" checked={sqlOrderSensitive} onChange={(e) => setSqlOrderSensitive(e.target.checked)} />
                            Order-sensitive row comparison (ORDER BY)
                          </label>
                        </div>
                        <div>
                          <Label>Schema Creation SQL</Label>
                          <Textarea rows={3} className="font-mono text-xs" value={sqlSchema} onChange={(e) => setSqlSchema(e.target.value)} />
                        </div>
                        <div>
                          <Label>Initial Data Insertion SQL</Label>
                          <Textarea rows={2} className="font-mono text-xs" value={sqlSeedData} onChange={(e) => setSqlSeedData(e.target.value)} />
                        </div>
                      </div>
                    )}
                    <div className="grid md:grid-cols-2 gap-3">
                      <div>
                        <Label>I/O Format</Label>
                        <Textarea rows={2} value={ioFormat} onChange={(e) => setIoFormat(e.target.value)} />
                      </div>
                      <div>
                        <Label>Constraints</Label>
                        <Textarea rows={2} value={constraints} onChange={(e) => setConstraints(e.target.value)} />
                      </div>
                    </div>

                    <Tabs defaultValue="manual">
                      <TabsList>
                        <TabsTrigger value="manual">1-by-1 Test Cases ({testCases.length})</TabsTrigger>
                        <TabsTrigger value="bulk">CSV / JSON Bulk</TabsTrigger>
                        <TabsTrigger value="zip">ZIP (1.in / 1.out)</TabsTrigger>
                      </TabsList>
                      <TabsContent value="manual" className="space-y-2">
                        {testCases.map((tc, idx) => (
                          <div key={idx} className="grid md:grid-cols-12 gap-2 items-start border border-border p-2 rounded">
                            <div className="md:col-span-4">
                              <Label className="text-xs">Input #{idx + 1}</Label>
                              <Textarea rows={2} className="font-mono text-xs" value={tc.input} onChange={(e) => {
                                const next = [...testCases];
                                next[idx].input = e.target.value;
                                setTestCases(next);
                              }} />
                            </div>
                            <div className="md:col-span-4">
                              <Label className="text-xs">Expected Output</Label>
                              <Textarea rows={2} className="font-mono text-xs" value={tc.expectedOutput} onChange={(e) => {
                                const next = [...testCases];
                                next[idx].expectedOutput = e.target.value;
                                setTestCases(next);
                              }} />
                            </div>
                            <div className="md:col-span-3 flex flex-col gap-1 pt-4">
                              <label className="flex items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={tc.isSample}
                                  onChange={(e) => {
                                    const next = [...testCases];
                                    next[idx].isSample = e.target.checked;
                                    next[idx].isHidden = !e.target.checked;
                                    setTestCases(next);
                                  }}
                                />
                                Sample (unchecked = Hidden)
                              </label>
                            </div>
                            <div className="md:col-span-1 pt-4">
                              <Button type="button" size="icon" variant="ghost" onClick={() => setTestCases(testCases.filter((_, i) => i !== idx))}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        ))}
                        <Button type="button" size="sm" variant="outline" onClick={addSingleCase}>
                          <Plus className="h-4 w-4" /> Add Test Case
                        </Button>
                      </TabsContent>
                      <TabsContent value="bulk" className="space-y-2">
                        <Textarea
                          rows={4}
                          placeholder='Paste JSON array [{"input":"1 2","expectedOutput":"3"}] or CSV lines: 1 2,3'
                          value={bulkText}
                          onChange={(e) => setBulkText(e.target.value)}
                        />
                        <Button type="button" size="sm" variant="outline" onClick={parseBulkCases}>
                          Import Bulk (first 2 auto-marked Sample)
                        </Button>
                      </TabsContent>
                      <TabsContent value="zip" className="space-y-2">
                        <Label className="flex items-center gap-2 cursor-pointer">
                          <Upload className="h-4 w-4" /> Upload ZIP of 1.in / 1.out pairs
                        </Label>
                        <Input type="file" accept=".zip" onChange={handleZipUpload} />
                      </TabsContent>
                    </Tabs>
                  </>
                )}

                {(type === "MCQ_SINGLE" || type === "MCQ_MULTI") && (
                  <div className="space-y-2">
                    <Label>MCQ Options</Label>
                    {mcqOptions.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={opt.isCorrect}
                          onChange={(e) => {
                            const next = [...mcqOptions];
                            next[idx].isCorrect = e.target.checked;
                            setMcqOptions(next);
                          }}
                        />
                        <Input
                          value={opt.label}
                          onChange={(e) => {
                            const next = [...mcqOptions];
                            next[idx].label = e.target.value;
                            setMcqOptions(next);
                          }}
                        />
                      </div>
                    ))}
                    <Button type="button" size="sm" variant="outline" onClick={() => setMcqOptions([...mcqOptions, { label: "", isCorrect: false }])}>
                      Add Option
                    </Button>
                  </div>
                )}

                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit">Save Question</Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      {actionMsg && (
        <div
          role="status"
          data-testid="question-action-msg"
          className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
            actionMsg.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          <span>{actionMsg.text}</span>
          <button type="button" onClick={() => setActionMsg(null)} className="underline ml-3 cursor-pointer">Dismiss</button>
        </div>
      )}

      {/* Bulk selection bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium">
            <input
              type="checkbox"
              data-testid="select-all-questions"
              checked={questions.length > 0 && questions.every((q) => selectedIds.includes(q.id))}
              ref={(el) => {
                if (!el) return;
                const count = questions.filter((q) => selectedIds.includes(q.id)).length;
                el.indeterminate = count > 0 && count < questions.length;
              }}
              onChange={(e) => {
                if (e.target.checked) {
                  setSelectedIds(questions.map((q) => q.id));
                } else {
                  setSelectedIds([]);
                }
              }}
            />
            <span>Select All ({questions.length})</span>
          </label>
          <span className="text-muted-foreground" data-testid="selected-questions-count">
            {selectedIds.length} selected
          </span>
        </div>
        <div className="flex items-center gap-2">
          {selectedIds.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
              Clear
            </Button>
          )}
          <Button
            size="sm"
            variant="destructive"
            data-testid="bulk-delete-questions-btn"
            disabled={selectedIds.length === 0 || deleteBusy}
            onClick={() => setConfirmDelete({ mode: "bulk", ids: selectedIds })}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Selected ({selectedIds.length})
          </Button>
        </div>
      </div>

      <div className="grid gap-3">
        {questions.length === 0 && (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              No questions match your current filters.
            </CardContent>
          </Card>
        )}
        {questions.map((q) => {
          const isSelected = selectedIds.includes(q.id);
          const isArchived = Boolean(q.archivedAt);
          return (
          <Card key={q.id} className={`ef-card-interactive ${isSelected ? "border-primary/60 ring-1 ring-primary/30" : ""}`}>
            <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <input
                  type="checkbox"
                  aria-label={`Select ${q.title}`}
                  checked={isSelected}
                  onChange={(e) =>
                    setSelectedIds((prev) =>
                      e.target.checked ? Array.from(new Set([...prev, q.id])) : prev.filter((id) => id !== q.id)
                    )
                  }
                  className="mt-1 cursor-pointer"
                />
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{q.title}</span>
                    <Badge variant="outline">{q.type}</Badge>
                    <Badge variant="secondary">{q.difficulty}</Badge>
                    {isArchived && <Badge variant="warning">Archived</Badge>}
                    <span className="text-xs text-muted-foreground">{q.topic} • {q.marks} pts</span>
                  </div>
                  <p className="text-xs text-muted-foreground line-clamp-1">{q.statement}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(q.type === "CODING" || q.type === "SQL") && (
                  <span className="text-xs text-muted-foreground">
                    {q.testCases.filter((t) => t.isSample).length} sample / {q.testCases.filter((t) => t.isHidden).length} hidden
                  </span>
                )}
                {q.needsMoreHiddenTests && (
                  <Badge variant="warning">Needs 5+ Hidden Tests</Badge>
                )}
                <Button size="sm" variant="outline" onClick={() => cloneQuestion(q.id)} title="Clone Question">
                  <Copy className="h-3.5 w-3.5" /> Clone
                </Button>
                {isArchived ? (
                  <Button size="sm" variant="outline" onClick={() => toggleArchive(q.id, false)} data-testid="restore-question-btn">
                    Restore
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => toggleArchive(q.id, true)}>
                    Archive
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive hover:bg-destructive/10"
                  data-testid="delete-question-btn"
                  onClick={() => setConfirmDelete({ mode: "single", id: q.id, title: q.title })}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
          );
        })}
      </div>

      {/* Confirmation dialog for single / bulk delete */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          data-testid="confirm-delete-question-modal"
          onClick={() => !deleteBusy && setConfirmDelete(null)}
        >
          <div
            className="ef-modal-enter bg-card border border-border rounded-xl p-6 max-w-md w-full space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold">
              {confirmDelete.mode === "single"
                ? "Delete Question?"
                : `Delete ${confirmDelete.ids.length} Selected Question(s)?`}
            </h3>
            <p className="text-sm text-muted-foreground">
              {confirmDelete.mode === "single"
                ? `"${confirmDelete.title}" will be permanently removed if unused, or safely archived to preserve historical exams, submissions, and reports.`
                : "Unused questions will be deleted. Questions linked to historical exams will be safely archived. Questions in LIVE exams are automatically skipped."}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmDelete(null)} disabled={deleteBusy}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={executeDelete} disabled={deleteBusy} data-testid="confirm-delete-submit-btn">
                {deleteBusy ? <><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> Deleting...</> : "Confirm Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
