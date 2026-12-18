"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface PreviewRow {
  rowNumber: number;
  type: "MCQ_SINGLE" | "MCQ_MULTI";
  title: string;
  statement: string;
  difficulty: string;
  subject: string;
  topic: string;
  marks: number;
  negativeMarks: number;
  options: string[];
  correctIndices: number[];
  errors: string[];
  duplicateInFile?: boolean;
}

interface McqJobState {
  id: string;
  fileName: string;
  status: string;
  totalRows: number;
  processedCount: number;
  createdCount: number;
  duplicateCount: number;
  skippedCount: number;
  failedCount: number;
  errorRowsJson: { rowNumber: number; title: string; reason: string }[];
  createdIdsJson: string[];
}

export function McqBulkImporter({
  onImported,
}: {
  onImported?: (createdIds: string[]) => void;
}) {
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    fileName: string;
    fileType: string;
    fileHash: string;
    summary: { total: number; valid: number; duplicates: number; invalid: number };
    rows: PreviewRow[];
  } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<McqJobState | null>(null);
  const [committing, setCommitting] = useState(false);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    const poll = async () => {
      const res = await fetch(`/api/teacher/questions/mcq-import?jobId=${jobId}`);
      if (!res.ok || !active) return;
      const data = await res.json();
      if (data.job) {
        setJob(data.job);
        if (["COMPLETED", "PARTIAL", "FAILED"].includes(data.job.status)) {
          if (Array.isArray(data.job.createdIdsJson) && data.job.createdIdsJson.length > 0) {
            onImported?.(data.job.createdIdsJson);
          }
          return;
        }
      }
      if (active) setTimeout(poll, 500);
    };
    poll();
    return () => {
      active = false;
    };
  }, [jobId, onImported]);

  async function handleFile(file: File) {
    setError("");
    setJob(null);
    setJobId(null);
    setParsing(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/teacher/questions/mcq-import", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setPreview(null);
        setError(data.error || "Failed to parse MCQ file.");
      } else {
        setPreview(data);
      }
    } catch {
      setError("Network error while parsing MCQ file.");
    } finally {
      setParsing(false);
    }
  }

  async function commitImport() {
    if (!preview) return;
    setError("");
    setCommitting(true);
    try {
      const res = await fetch("/api/teacher/questions/mcq-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: preview.fileName,
          fileType: preview.fileType,
          fileHash: preview.fileHash,
          rows: preview.rows,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to start MCQ import job.");
      } else {
        setJobId(data.jobId);
      }
    } finally {
      setCommitting(false);
    }
  }

  function downloadErrorCsv(rows: { rowNumber: number; title: string; reason: string }[]) {
    const lines = [
      "rowNumber,title,reason",
      ...rows.map((r) => `${r.rowNumber},"${r.title.replace(/"/g, '""')}","${r.reason.replace(/"/g, '""')}"`),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mcq-import-errors-${Date.now()}.csv`;
    a.click();
  }

  return (
    <Card className="border-primary/30" data-testid="mcq-bulk-importer">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="text-sm">Bulk MCQ File Import (500–1,000+ Questions)</CardTitle>
        <div className="flex gap-3 text-xs">
          <a href="/api/teacher/questions/mcq-import/template?format=xlsx" className="underline text-primary">
            MCQ Template .xlsx
          </a>
          <a href="/api/teacher/questions/mcq-import/template?format=csv" className="underline text-primary">
            MCQ Template .csv
          </a>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <Input
          type="file"
          accept=".xlsx,.xls,.csv"
          data-testid="mcq-import-file-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
          }}
        />
        {parsing && <p className="text-muted-foreground">Parsing MCQ spreadsheet...</p>}
        {error && (
          <div className="text-destructive bg-destructive/10 border border-destructive/30 rounded p-2" data-testid="mcq-import-error">
            {error}
          </div>
        )}

        {preview && !job && (
          <div className="space-y-2" data-testid="mcq-import-preview">
            <div className="flex flex-wrap gap-2 items-center justify-between">
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">Total: {preview.summary.total}</Badge>
                <Badge variant="success">Valid: {preview.summary.valid}</Badge>
                <Badge variant={preview.summary.duplicates > 0 ? "warning" : "outline"}>Duplicates: {preview.summary.duplicates}</Badge>
                <Badge variant={preview.summary.invalid > 0 ? "destructive" : "outline"}>Invalid: {preview.summary.invalid}</Badge>
              </div>
              <Button type="button" size="sm" data-testid="mcq-commit-import-btn" disabled={committing} onClick={commitImport}>
                {committing ? "Starting Job..." : `Import ${preview.summary.total} Rows in Background`}
              </Button>
            </div>
            <div className="max-h-48 overflow-auto border border-border rounded">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 sticky top-0">
                  <tr className="text-left border-b border-border">
                    <th className="p-1.5">Row</th>
                    <th className="p-1.5">Question</th>
                    <th className="p-1.5">Opts</th>
                    <th className="p-1.5">Marks</th>
                    <th className="p-1.5">Status</th>
                    <th className="p-1.5">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 50).map((r, idx) => (
                    <tr key={`${r.rowNumber}-${idx}`} className="border-b border-border/50">
                      <td className="p-1.5 font-mono">{r.rowNumber}</td>
                      <td className="p-1.5 max-w-[260px] truncate">{r.statement || "—"}</td>
                      <td className="p-1.5">{r.options.length}</td>
                      <td className="p-1.5">{r.marks} / -{r.negativeMarks}</td>
                      <td className="p-1.5">
                        {r.errors.length === 0 ? (
                          <Badge variant="success">Valid</Badge>
                        ) : (
                          <span className="text-destructive">{r.errors.join("; ")}</span>
                        )}
                      </td>
                      <td className="p-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2"
                          onClick={() =>
                            setPreview((p) =>
                              p
                                ? {
                                    ...p,
                                    rows: p.rows.filter((_, j) => j !== idx),
                                    summary: { ...p.summary, total: p.summary.total - 1 },
                                  }
                                : null
                            )
                          }
                        >
                          Remove
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.rows.length > 50 && (
              <p className="text-muted-foreground">Showing first 50 of {preview.rows.length} rows in preview.</p>
            )}
          </div>
        )}

        {job && (
          <div className="border border-border rounded p-3 bg-muted/20 space-y-2" data-testid="mcq-import-job-status">
            <div className="flex flex-wrap gap-2 items-center justify-between">
              <span className="font-semibold">
                Job Status: {job.status} ({job.processedCount}/{job.totalRows} processed)
              </span>
              <div className="flex gap-1.5">
                <Badge variant="success">Created: {job.createdCount}</Badge>
                <Badge variant="warning">Duplicates: {job.duplicateCount}</Badge>
                <Badge variant="outline">Skipped: {job.skippedCount}</Badge>
                <Badge variant="destructive">Failed: {job.failedCount}</Badge>
              </div>
            </div>
            {Array.isArray(job.errorRowsJson) && job.errorRowsJson.length > 0 && (
              <Button type="button" size="sm" variant="outline" onClick={() => downloadErrorCsv(job.errorRowsJson)}>
                Download Error Report CSV ({job.errorRowsJson.length})
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
