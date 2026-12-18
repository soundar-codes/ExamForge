"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Globe, CheckCircle2, Sparkles, Plus, Trash2, RefreshCw, Loader2 } from "lucide-react";

interface PlatformTestCase {
  input: string;
  expectedOutput: string;
  isSample: boolean;
  isHidden: boolean;
  source?: string;
  groupName?: string;
  explanation?: string;
}

interface JobItemRow {
  id: string;
  position: number;
  url: string;
  platform: string;
  status: string;
  errorMessage: string | null;
  title: string | null;
  difficulty: string;
  subject: string;
  topic: string;
  statement: string | null;
  constraints: string | null;
  ioFormat: string | null;
  oracleValidated: boolean;
  oracleName?: string | null;
  validationStatus?: string;
  testCasesJson: PlatformTestCase[];
  approved: boolean;
  savedQuestionId: string | null;
}

interface JobCounts {
  total: number;
  success: number;
  generating: number;
  needsManual: number;
  failed: number;
}

const JOB_STORAGE_KEY = "examforge_platform_import_job_id";

export function PlatformExamImporter({
  onCreated,
  onClose,
}: {
  onCreated: () => void;
  onClose: () => void;
}) {
  const [platform, setPlatform] = useState<"leetcode" | "codechef" | "hackerrank">("leetcode");
  const [urlsText, setUrlsText] = useState("");
  const [examTitle, setExamTitle] = useState("Bulk Coding Platform Assessment");
  const [examDuration, setExamDuration] = useState(90);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<string>("");
  const [items, setItems] = useState<JobItemRow[]>([]);
  const [counts, setCounts] = useState<JobCounts>({ total: 0, success: 0, generating: 0, needsManual: 0, failed: 0 });
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [submittingJob, setSubmittingJob] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [resultMsg, setResultMsg] = useState("");

  const detectedUrls = useMemo(
    () => Array.from(new Set(urlsText.split("\n").map((s) => s.trim()).filter(Boolean))),
    [urlsText]
  );

  const loadJob = useCallback(async (targetJobId?: string | null) => {
    const q = targetJobId ? `?jobId=${encodeURIComponent(targetJobId)}` : "";
    const res = await fetch(`/api/teacher/exams/import-platform/jobs${q}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (!data.job) return;
    setJobId(data.job.id);
    setJobStatus(data.job.status);
    setCounts(data.counts);
    const rows: JobItemRow[] = (data.items || []).map((it: JobItemRow) => ({
      ...it,
      testCasesJson: Array.isArray(it.testCasesJson) ? it.testCasesJson : [],
    }));
    setItems((prev) => {
      // Preserve local unsaved edits if item IDs match, otherwise hydrate from server
      const prevMap = new Map(prev.map((p) => [p.id, p]));
      return rows.map((r) => {
        const old = prevMap.get(r.id);
        if (old && old.status === r.status && old.testCasesJson.length > r.testCasesJson.length) {
          return { ...r, title: old.title, statement: old.statement, testCasesJson: old.testCasesJson, approved: old.approved };
        }
        return r;
      });
    });
    setSelectedIds((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        const isTerminal = !["Pending", "Fetching", "Extracted", "Generating Tests", "Validating Tests"].includes(r.status);
        if (isTerminal && !(r.id in next)) {
          next[r.id] = r.status === "Ready for Approval" || r.approved;
        }
      }
      return next;
    });
    try {
      localStorage.setItem(JOB_STORAGE_KEY, data.job.id);
    } catch {}
  }, []);

  // Restore active job on mount (survives page refresh / navigation)
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(JOB_STORAGE_KEY);
    } catch {}
    loadJob(saved);
  }, [loadJob]);

  // Poll while background BullMQ worker is processing
  useEffect(() => {
    if (!jobId) return;
    if (jobStatus !== "PENDING" && jobStatus !== "PROCESSING") return;
    const id = setInterval(() => {
      loadJob(jobId);
    }, 1000);
    return () => clearInterval(id);
  }, [jobId, jobStatus, loadJob]);

  async function startBulkFetch() {
    if (detectedUrls.length === 0) return;
    if (detectedUrls.length > 100) {
      setError(`Maximum 100 URLs allowed per batch (detected ${detectedUrls.length}).`);
      return;
    }
    setSubmittingJob(true);
    setError("");
    setResultMsg("");
    setSelectedIds({});
    setItems([]);
    try {
      const res = await fetch("/api/teacher/exams/import-platform/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform, urls: detectedUrls }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to start bulk import job");
        return;
      }
      setJobId(data.jobId);
      setJobStatus("PENDING");
      try {
        localStorage.setItem(JOB_STORAGE_KEY, data.jobId);
      } catch {}
      await loadJob(data.jobId);
      setUrlsText("");
    } finally {
      setSubmittingJob(false);
    }
  }

  async function retryFailed() {
    if (!jobId) return;
    setError("");
    const res = await fetch(`/api/teacher/exams/import-platform/jobs/${jobId}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Nothing to retry");
      return;
    }
    setJobStatus("PENDING");
    await loadJob(jobId);
  }

  async function generateForItem(idx: number): Promise<{ ok: boolean; reason?: string }> {
    const item = items[idx];
    if (!item) return { ok: false, reason: "Missing item" };
    const res = await fetch("/api/teacher/exams/import-platform/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: `${item.url} ${item.title || ""}`.trim(), seed: Date.now() }),
    });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const data = await res.json();
    if (!data.cases?.length) {
      setItems((prev) => {
        const next = [...prev];
        if (next[idx]) {
          next[idx] = {
            ...next[idx],
            oracleName: null,
            validationStatus: data.validationStatus || "Needs Manual Validation",
            errorMessage: data.reason || next[idx].errorMessage,
          };
        }
        return next;
      });
      return { ok: false, reason: data.reason || "No oracle matched" };
    }

    setItems((prev) => {
      const next = [...prev];
      const keep = next[idx].testCasesJson.filter((t) => t.source !== "examforge_generated" && t.groupName !== "examforge_generated");
      const merged = [...keep, ...data.cases];
      const sampleCount = merged.filter((t) => t.isSample).length;
      const hiddenCount = merged.filter((t) => t.isHidden).length;
      const ready = sampleCount >= 1 && hiddenCount >= 10;
      next[idx] = {
        ...next[idx],
        oracleValidated: true,
        oracleName: data.oracleName || next[idx].oracleName || "Built-in Oracle",
        validationStatus: data.validationStatus || "Oracle Verified",
        status: ready ? "Ready for Approval" : "Partially Imported",
        errorMessage: ready ? null : `Generated ${data.cases.length} hidden cases; confirm sample cases.`,
        testCasesJson: merged,
        approved: ready,
      };
      return next;
    });
    return { ok: true };
  }

  async function generateMissingTests() {
    setError("");
    setResultMsg("");
    let updated = 0;
    let attempted = 0;
    const failureReasons: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const hiddenCount = items[i].testCasesJson.filter((t) => t.isHidden).length;
      if (hiddenCount < 10) {
        attempted++;
        const r = await generateForItem(i);
        if (r.ok) updated++;
        else if (r.reason) failureReasons.push(`${items[i].title || items[i].url}: ${r.reason}`);
      }
    }
    if (attempted === 0) {
      setResultMsg("All loaded questions already have at least 10 hidden test cases.");
    } else if (updated === 0) {
      setError(`Attempted ${attempted} item(s), 0 matched an automatic oracle. ${failureReasons[0] || "Add custom hidden cases or validate a reference solution manually."}`);
    } else {
      setResultMsg(
        `Generated oracle-validated hidden tests for ${updated}/${attempted} question(s).` +
          (failureReasons.length ? ` ${failureReasons.length} still require manual validation.` : "")
      );
    }
  }

  function addCustomHiddenCase(idx: number) {
    setItems((prev) => {
      const next = [...prev];
      next[idx].testCasesJson.push({
        input: "",
        expectedOutput: "",
        isSample: false,
        isHidden: true,
        source: "teacher_added",
        groupName: "teacher_added",
        explanation: "Teacher Added Hidden Case",
      });
      return next;
    });
  }

  async function commitSelected(saveOnly: boolean) {
    if (!jobId) return;
    const chosenIds = items.filter((it) => selectedIds[it.id]).map((it) => it.id);
    if (chosenIds.length === 0) {
      setError("Select at least one question to import.");
      return;
    }
    setCommitting(true);
    setError("");
    setResultMsg("");
    try {
      const itemEdits: Record<string, { title: string; statement: string; testCases: PlatformTestCase[] }> = {};
      for (const it of items) {
        if (selectedIds[it.id]) {
          itemEdits[it.id] = {
            title: it.title || it.url,
            statement: it.statement || "",
            testCases: it.testCasesJson,
          };
        }
      }

      const res = await fetch(`/api/teacher/exams/import-platform/jobs/${jobId}/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          saveOnly,
          itemIds: chosenIds,
          itemEdits,
          exam: {
            title: examTitle.trim() || "Bulk Coding Platform Assessment",
            durationMinutes: Number(examDuration) || 90,
            status: "SCHEDULED",
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Commit failed");
        return;
      }
      setResultMsg(
        saveOnly
          ? `Saved ${data.savedCount} question(s) to Question Bank${data.skipped?.length ? ` (${data.skipped.length} skipped)` : ""}.`
          : `Created 1 exam with ${data.savedCount} question(s)${data.skipped?.length ? ` (${data.skipped.length} skipped)` : ""}.`
      );
      await loadJob(jobId);
      onCreated();
    } finally {
      setCommitting(false);
    }
  }

  const isProcessing = jobStatus === "PENDING" || jobStatus === "PROCESSING";
  const selectedCount = items.filter((i) => selectedIds[i.id]).length;

  return (
    <Card data-testid="platform-importer-panel">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Globe className="h-4 w-4" /> Bulk Coding Question Import (Up to 100 Questions)
          </CardTitle>
          <CardDescription>
            Paste up to 100 LeetCode, CodeChef, or HackerRank URLs (one per line). Background queue processes with controlled concurrency and persists progress across page refreshes.
          </CardDescription>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid md:grid-cols-4 gap-3">
          <div>
            <Label className="text-xs">Default Platform</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as "leetcode" | "codechef" | "hackerrank")}
            >
              <option value="leetcode">LeetCode</option>
              <option value="codechef">CodeChef</option>
              <option value="hackerrank">HackerRank</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <Label className="text-xs">Exam Title (if creating 1 exam)</Label>
            <Input value={examTitle} onChange={(e) => setExamTitle(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">Duration (mins)</Label>
            <Input type="number" value={examDuration} onChange={(e) => setExamDuration(Number(e.target.value))} />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <Label className="text-xs">Problem URLs (one per line, max 100)</Label>
            <span className="text-xs text-muted-foreground" data-testid="detected-url-count">
              Detected: <strong>{detectedUrls.length}</strong> / 100
            </span>
          </div>
          <Textarea
            rows={4}
            data-testid="platform-urls-input"
            placeholder={"https://leetcode.com/problems/two-sum/\nhttps://leetcode.com/problems/palindrome-number/"}
            value={urlsText}
            onChange={(e) => setUrlsText(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <Button
              type="button"
              size="sm"
              data-testid="fetch-platform-btn"
              onClick={startBulkFetch}
              disabled={submittingJob || detectedUrls.length === 0}
            >
              {submittingJob ? <><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin mr-1" /> Queueing Batch...</> : "Fetch Questions"}
            </Button>
            {jobId && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setJobId(null);
                  setItems([]);
                  setCounts({ total: 0, success: 0, generating: 0, needsManual: 0, failed: 0 });
                  try {
                    localStorage.removeItem(JOB_STORAGE_KEY);
                  } catch {}
                }}
              >
                New Batch
              </Button>
            )}
          </div>
        </div>

        {error && <div className="text-xs text-destructive bg-destructive/10 p-2.5 rounded">{error}</div>}
        {resultMsg && (
          <div data-testid="platform-commit-msg" className="text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 p-2.5 rounded flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4" /> {resultMsg}
          </div>
        )}

        {items.length > 0 && (
          <div className="space-y-3">
            {/* Live Bulk Progress Counters */}
            <div data-testid="bulk-import-stats" className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-muted-foreground">Total Questions</div>
                <div className="text-lg font-bold">{counts.total}</div>
              </div>
              <div className="rounded border border-border p-2 bg-emerald-500/10">
                <div className="text-muted-foreground">Successfully Imported</div>
                <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{counts.success}</div>
              </div>
              <div className="rounded border border-border p-2 bg-muted/20">
                <div className="text-muted-foreground flex items-center gap-1">
                  Generating Tests {isProcessing && <Loader2 className="h-3 w-3 motion-safe:animate-spin" />}
                </div>
                <div className="text-lg font-bold">{counts.generating}</div>
              </div>
              <div className="rounded border border-border p-2 bg-amber-500/10">
                <div className="text-muted-foreground">Needs Validation</div>
                <div className="text-lg font-bold text-amber-600 dark:text-amber-400">{counts.needsManual}</div>
              </div>
              <div className="rounded border border-border p-2 bg-destructive/10">
                <div className="text-muted-foreground">Failed</div>
                <div className="text-lg font-bold text-destructive">{counts.failed}</div>
              </div>
            </div>

            {/* Bulk Toolbar */}
            <div className="flex flex-wrap items-center gap-2 border-y border-border py-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const next: Record<string, boolean> = {};
                  items.forEach((i) => { next[i.id] = true; });
                  setSelectedIds(next);
                }}
              >
                Select All
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setSelectedIds({})}>
                Deselect All
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const next: Record<string, boolean> = {};
                  items.forEach((i) => {
                    if (i.status === "Ready for Approval" && i.testCasesJson.filter((t) => t.isHidden).length >= 5) {
                      next[i.id] = true;
                    }
                  });
                  setSelectedIds(next);
                }}
              >
                Approve Valid ({counts.success})
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={retryFailed} disabled={isProcessing}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" /> Retry Failed
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={generateMissingTests}>
                <Sparkles className="h-3.5 w-3.5 mr-1" /> Generate Missing Tests
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setItems((p) => p.filter((i) => !selectedIds[i.id]));
                  setSelectedIds({});
                }}
              >
                Remove Selected
              </Button>
            </div>

            {/* Item Rows */}
            <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {items.map((it, idx) => {
                const samples = it.testCasesJson.filter((t) => t.isSample);
                const genHidden = it.testCasesJson.filter((t) => t.isHidden && (t.source === "examforge_generated" || t.groupName === "examforge_generated"));
                const teacherHidden = it.testCasesJson.filter((t) => t.isHidden && t.source !== "examforge_generated" && t.groupName !== "examforge_generated");

                return (
                  <div key={it.id} className="border border-border rounded-lg p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedIds[it.id])}
                          onChange={(e) => setSelectedIds((p) => ({ ...p, [it.id]: e.target.checked }))}
                        />
                        <span className="font-mono text-muted-foreground">#{idx + 1}</span>
                        <Input
                          className="h-7 text-xs flex-1"
                          value={it.title || it.url}
                          onChange={(e) => {
                            const next = [...items];
                            next[idx] = { ...next[idx], title: e.target.value };
                            setItems(next);
                          }}
                        />
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge variant="outline">{it.platform}</Badge>
                        <Badge
                          variant={
                            it.status === "Ready for Approval"
                              ? "success"
                              : it.status === "Failed" || it.status === "Invalid URL"
                              ? "destructive"
                              : "secondary"
                          }
                        >
                          {it.status}
                        </Badge>
                        {it.validationStatus && (
                          <Badge variant={it.validationStatus.includes("Verified") ? "success" : "outline"}>
                            {it.validationStatus}
                          </Badge>
                        )}
                        <Badge variant="outline">
                          Oracle: {it.oracleName ? it.oracleName : "None"}
                        </Badge>
                        <Badge variant="outline">Samples: {samples.length}</Badge>
                        <Badge variant="secondary">ExamForge Generated Hidden: {genHidden.length}</Badge>
                        <Badge variant="outline">Teacher Hidden: {teacherHidden.length}</Badge>
                        {it.savedQuestionId && <Badge variant="success">Saved</Badge>}
                      </div>
                    </div>

                    {it.errorMessage && <p className="text-muted-foreground">{it.errorMessage}</p>}

                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setPreviewId(previewId === it.id ? null : it.id)}>
                        {previewId === it.id ? "Hide Question" : "Preview Question"}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setExpandedId(expandedId === it.id ? null : it.id)}>
                        {expandedId === it.id ? "Hide Cases" : "Preview Hidden Cases"}
                      </Button>
                    </div>

                    {previewId === it.id && (
                      <div className="bg-muted/20 p-3 rounded border border-border space-y-2">
                        <Label className="text-[11px]">Problem Statement (Editable)</Label>
                        <Textarea
                          rows={4}
                          className="text-xs"
                          value={it.statement || ""}
                          onChange={(e) => {
                            const next = [...items];
                            next[idx] = { ...next[idx], statement: e.target.value };
                            setItems(next);
                          }}
                        />
                      </div>
                    )}

                    {expandedId === it.id && (
                      <div className="space-y-2 bg-muted/20 p-3 rounded border border-border">
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" size="sm" variant="outline" onClick={() => generateForItem(idx)}>
                            <Sparkles className="h-3.5 w-3.5 mr-1" /> Regenerate ExamForge Hidden Tests
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => addCustomHiddenCase(idx)}>
                            <Plus className="h-3.5 w-3.5 mr-1" /> Add Custom Hidden Case
                          </Button>
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {it.testCasesJson.map((tc, tIdx) => (
                            <div key={tIdx} className="grid grid-cols-12 gap-1.5 items-center bg-background p-1.5 rounded border border-border">
                              <span className="col-span-3 truncate font-medium">
                                {tc.isSample ? "Original Sample" : tc.source === "examforge_generated" || tc.groupName === "examforge_generated" ? "ExamForge Generated" : "Teacher Hidden"}
                              </span>
                              <Input
                                className="col-span-4 h-7 text-[11px] font-mono"
                                value={tc.input}
                                onChange={(e) => {
                                  const next = [...items];
                                  next[idx].testCasesJson[tIdx].input = e.target.value;
                                  setItems(next);
                                }}
                              />
                              <Input
                                className="col-span-4 h-7 text-[11px] font-mono"
                                value={tc.expectedOutput}
                                onChange={(e) => {
                                  const next = [...items];
                                  next[idx].testCasesJson[tIdx].expectedOutput = e.target.value;
                                  setItems(next);
                                }}
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="col-span-1 h-7 px-1"
                                onClick={() => {
                                  const next = [...items];
                                  next[idx].testCasesJson.splice(tIdx, 1);
                                  setItems(next);
                                }}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
              <Button
                variant="outline"
                onClick={() => commitSelected(true)}
                disabled={committing || selectedCount === 0}
                data-testid="platform-save-bank-btn"
              >
                {committing ? "Saving..." : `Add Selected (${selectedCount}) to Question Bank`}
              </Button>
              <Button
                onClick={() => commitSelected(false)}
                disabled={committing || selectedCount === 0}
                data-testid="platform-create-exam-btn"
              >
                {committing ? "Creating Exam..." : `Create 1 Exam from Selected (${selectedCount}) Questions`}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
