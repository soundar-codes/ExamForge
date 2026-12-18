"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  role: "ADMIN" | "TEACHER" | "STUDENT";
  isActive: boolean;
  mustChangePassword?: boolean;
  isLoggedIn?: boolean;
  student?: { id: string; rollNumber: string | null; department: string; yearOfStudy: number; section?: string | null; batch?: string | null } | null;
  teacher?: { department: string } | null;
}

interface ParsedImportRow {
  rowNumber: number;
  fullName: string;
  email: string;
  rollNumber: string;
  department: string;
  yearOfStudy: number;
  section: string;
  batch: string;
  phone: string;
  status: "VALID" | "EXISTING" | "DUPLICATE_IN_FILE" | "INVALID";
  errors: string[];
}

interface ImportLogRow {
  id: string;
  adminEmail: string;
  filename: string;
  fileType: string;
  mode: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  createdAt: string;
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  const [examsList, setExamsList] = useState<{ id: string; title: string; status: string }[]>([]);
  const [assignExamId, setAssignExamId] = useState("");
  const [assigningExam, setAssigningExam] = useState(false);
  const [selectAllFiltered, setSelectAllFiltered] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("Pass@123");
  const [role, setRole] = useState<"TEACHER" | "STUDENT" | "ADMIN">("STUDENT");
  const [department, setDepartment] = useState("CSE");
  const [rollNumber, setRollNumber] = useState("");
  const [yearOfStudy, setYearOfStudy] = useState(1);
  const [section, setSection] = useState("");
  const [msg, setMsg] = useState("");

  const [csvText, setCsvText] = useState("");
  const [importRes, setImportRes] = useState<{
    summary: Record<string, unknown>;
  } | null>(null);

  // Bulk Excel/CSV Student Import state
  const [importOpen, setImportOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsingFile, setParsingFile] = useState(false);
  const [parseError, setParseError] = useState("");
  const [parsedPreview, setParsedPreview] = useState<{
    filename: string;
    fileType: string;
    summary: { total: number; valid: number; existing: number; duplicate: number; invalid: number };
    rows: ParsedImportRow[];
  } | null>(null);
  const [importMode, setImportMode] = useState<"SKIP_EXISTING" | "CREATE_ONLY" | "UPDATE_EXISTING">("SKIP_EXISTING");
  const [confirmInvalidSkip, setConfirmInvalidSkip] = useState(false);
  const [confirmUpdateExisting, setConfirmUpdateExisting] = useState(false);
  const [committingImport, setCommittingImport] = useState(false);
  const [commitSummary, setCommitSummary] = useState<{
    summary: { total: number; created: number; updated: number; skipped: number; failed: number };
  } | null>(null);
  const [importHistory, setImportHistory] = useState<ImportLogRow[]>([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Record<string, boolean>>({});
  const [deleteStudentModal, setDeleteStudentModal] = useState<{
    studentId?: string;
    bulkIds?: string[];
    fullName?: string;
    email?: string;
    rollNumber?: string | null;
    attemptsCount?: number;
    submissionsCount?: number;
    totalRelatedRecords?: number;
  } | null>(null);
  const [deletingStudent, setDeletingStudent] = useState(false);

  async function openDeleteStudent(studentId: string) {
    setMsg("");
    const res = await fetch(`/api/admin/students/${studentId}`);
    const d = await res.json();
    if (!res.ok) {
      setMsg(d.error || "Unable to load student deletion summary");
      return;
    }
    setDeleteStudentModal({
      studentId,
      fullName: d.student.fullName,
      email: d.student.email,
      rollNumber: d.student.rollNumber,
      attemptsCount: d.counts.attemptsCount,
      submissionsCount: d.counts.submissionsCount,
      totalRelatedRecords: d.counts.totalRelatedRecords,
    });
  }

  async function confirmDeleteStudent() {
    if (!deleteStudentModal) return;
    setDeletingStudent(true);
    setMsg("");
    try {
      if (deleteStudentModal.bulkIds?.length) {
        const res = await fetch("/api/admin/students/bulk-delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ studentIds: deleteStudentModal.bulkIds, confirmed: true }),
        });
        const d = await res.json();
        if (!res.ok) setMsg(d.error || "Bulk student deletion failed");
        else {
          setMsg(`Permanently deleted ${d.deletedCount} student(s) and all associated records.`);
          setSelectedStudentIds({});
          setDeleteStudentModal(null);
          load();
        }
      } else if (deleteStudentModal.studentId) {
        const res = await fetch(`/api/admin/students/${deleteStudentModal.studentId}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmed: true, confirmText: "PERMANENTLY DELETE STUDENT" }),
        });
        const d = await res.json();
        if (!res.ok) setMsg(d.error || "Student deletion failed");
        else {
          setMsg(`Permanently deleted student (${d.deletedCounts?.total ?? 0} total records removed).`);
          setDeleteStudentModal(null);
          load();
        }
      }
    } finally {
      setDeletingStudent(false);
    }
  }

  async function loadHistory() {
    const [histRes, exRes] = await Promise.all([
      fetch("/api/admin/users/import/history"),
      fetch("/api/admin/exams"),
    ]);
    if (histRes.ok) setImportHistory((await histRes.json()).logs || []);
    if (exRes.ok) {
      const exData = await exRes.json();
      const list = (exData.exams || []).filter((ex: { status: string }) => ex.status !== "CANCELLED");
      setExamsList(list);
    }
  }

  async function load() {
    const p = new URLSearchParams();
    if (search) p.set("q", search);
    if (roleFilter) p.set("role", roleFilter);
    if (deptFilter) p.set("dept", deptFilter);
    if (yearFilter) p.set("year", yearFilter);
    if (sectionFilter) p.set("section", sectionFilter);
    const res = await fetch(`/api/admin/users?${p.toString()}`);
    if (res.ok) {
      setUsers((await res.json()).users);
      setPage(1);
    }
  }

  useEffect(() => {
    load();
    loadHistory();
  }, [search, roleFilter, deptFilter, yearFilter, sectionFilter]);

  const totalPages = Math.max(1, Math.ceil(users.length / PAGE_SIZE));
  const pagedUsers = useMemo(
    () => users.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [users, page]
  );
  const eligiblePageStudents = useMemo(
    () => pagedUsers.filter((u) => u.role === "STUDENT" && u.student?.id && u.isActive),
    [pagedUsers]
  );
  const eligibleFilteredStudents = useMemo(
    () => users.filter((u) => u.role === "STUDENT" && u.student?.id && u.isActive),
    [users]
  );
  const selectedIdsList = useMemo(
    () => Object.keys(selectedStudentIds).filter((k) => selectedStudentIds[k]),
    [selectedStudentIds]
  );
  const allPageSelected =
    eligiblePageStudents.length > 0 &&
    eligiblePageStudents.every((u) => Boolean(selectedStudentIds[u.student!.id]));
  const somePageSelected =
    eligiblePageStudents.some((u) => Boolean(selectedStudentIds[u.student!.id]));

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = somePageSelected && !allPageSelected;
    }
  }, [somePageSelected, allPageSelected]);

  function toggleSelectAllPage(checked: boolean) {
    setSelectAllFiltered(false);
    setSelectedStudentIds((prev) => {
      const next = { ...prev };
      for (const u of eligiblePageStudents) {
        if (checked) next[u.student!.id] = true;
        else delete next[u.student!.id];
      }
      return next;
    });
  }

  function selectAllMatchingFilters() {
    const next: Record<string, boolean> = {};
    for (const u of eligibleFilteredStudents) {
      next[u.student!.id] = true;
    }
    setSelectedStudentIds(next);
    setSelectAllFiltered(true);
  }

  function clearSelection() {
    setSelectedStudentIds({});
    setSelectAllFiltered(false);
  }

  async function handleBulkAssignExam() {
    if (!assignExamId) {
      setMsg("Please select an examination to assign.");
      return;
    }
    setAssigningExam(true);
    setMsg("");
    try {
      const res = await fetch("/api/admin/students/bulk-assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          selectAllFiltered
            ? {
                examId: assignExamId,
                selectAllFiltered: true,
                filters: {
                  q: search || undefined,
                  dept: deptFilter || undefined,
                  year: yearFilter ? Number(yearFilter) : undefined,
                  section: sectionFilter || undefined,
                },
              }
            : { examId: assignExamId, studentIds: selectedIdsList }
        ),
      });
      const d = await res.json();
      if (!res.ok) {
        setMsg(d.error || "Bulk assignment failed.");
      } else {
        setMsg(
          `Assigned "${d.examTitle}" to ${d.assignedCount} student(s)` +
            (d.skippedDuplicates > 0 ? ` (${d.skippedDuplicates} already assigned skipped)` : "") +
            (d.skippedDisabled > 0 ? ` (${d.skippedDisabled} disabled skipped)` : "") +
            "."
        );
        clearSelection();
      }
    } finally {
      setAssigningExam(false);
    }
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        fullName,
        password,
        role,
        department,
        ...(role === "STUDENT"
          ? {
              yearOfStudy: Number(yearOfStudy) || 1,
              ...(rollNumber.trim() ? { rollNumber: rollNumber.trim() } : {}),
              ...(section.trim() ? { section: section.trim() } : {}),
            }
          : {}),
      }),
    });
    if (res.ok) {
      setEmail("");
      setFullName("");
      setRollNumber("");
      setSection("");
      setMsg("User created.");
      load();
    } else {
      const errData = await res.json().catch(() => ({}));
      setMsg(typeof errData.error === "string" ? errData.error : JSON.stringify(errData.error));
    }
  }

  async function patchUser(id: string, body: Record<string, unknown>) {
    setMsg("");
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...body }),
    });
    if (!res.ok) {
      const d = await res.json();
      setMsg(d.error || "Update failed");
    }
    load();
  }

  async function importCsv() {
    setMsg("");
    const res = await fetch("/api/admin/users/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csv: csvText }),
    });
    const d = await res.json();
    if (res.ok) {
      setImportRes(d);
      load();
    } else {
      setMsg(d.error || "Import failed");
    }
  }

  function downloadCsv(rows: string[], filename: string) {
    const blob = new Blob([rows.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  }

  async function handleParseFile(file: File) {
    setSelectedFile(file);
    setParseError("");
    setCommitSummary(null);
    setConfirmInvalidSkip(false);
    setConfirmUpdateExisting(false);
    setParsingFile(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/users/import/parse", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setParsedPreview(null);
        setParseError(data.error || "Failed to parse uploaded file.");
      } else {
        setParsedPreview(data);
      }
    } catch {
      setParseError("Network error while parsing file.");
    } finally {
      setParsingFile(false);
    }
  }

  async function handleCommitImport() {
    if (!parsedPreview) return;
    setParseError("");
    setCommittingImport(true);
    try {
      const res = await fetch("/api/admin/users/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: parsedPreview.filename,
          fileType: parsedPreview.fileType,
          mode: importMode,
          confirmInvalidSkip,
          confirmUpdateExisting,
          rows: parsedPreview.rows,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setParseError(data.error || "Failed to commit student import.");
      } else {
        setCommitSummary(data);
        load();
        loadHistory();
      }
    } finally {
      setCommittingImport(false);
    }
  }

  function downloadErrorReport() {
    if (!parsedPreview) return;
    const bad = parsedPreview.rows.filter((r) => r.status === "INVALID" || r.status === "DUPLICATE_IN_FILE");
    const lines = [
      "rowNumber,fullName,email,rollNumber,status,errors",
      ...bad.map(
        (r) =>
          `${r.rowNumber},"${r.fullName.replace(/"/g, '""')}","${r.email}","${r.rollNumber}",${r.status},"${r.errors.join("; ").replace(/"/g, '""')}"`
      ),
    ];
    downloadCsv(lines, `student-import-errors-${Date.now()}.csv`);
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Create User</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={createUser} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
            <div><Label>Full Name</Label><Input value={fullName} onChange={(e) => setFullName(e.target.value)} required /></div>
            <div><Label>Email</Label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
            <div><Label>Password</Label><Input value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
            <div>
              <Label>Role</Label>
              <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={role} onChange={(e) => setRole(e.target.value as never)}>
                <option value="STUDENT">STUDENT</option>
                <option value="TEACHER">TEACHER</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </div>
            <div><Label>Department</Label><Input value={department} onChange={(e) => setDepartment(e.target.value)} /></div>
            {role === "STUDENT" && (
              <>
                <div><Label>Register Number</Label><Input placeholder="e.g. 22CSE001" value={rollNumber} onChange={(e) => setRollNumber(e.target.value)} /></div>
                <div><Label>Year</Label><Input type="number" min={1} max={6} value={yearOfStudy} onChange={(e) => setYearOfStudy(Number(e.target.value))} /></div>
                <div><Label>Section</Label><Input placeholder="e.g. A" value={section} onChange={(e) => setSection(e.target.value)} /></div>
              </>
            )}
            <Button type="submit">Add User</Button>
          </form>
          {msg && <p className="text-sm font-medium mt-2">{msg}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Student Bulk Import (Excel / CSV)</CardTitle>
          <div className="flex flex-wrap gap-2">
            <a href="/api/admin/users/import/template?format=xlsx" className="text-xs underline text-primary self-center">
              Sample .xlsx
            </a>
            <a href="/api/admin/users/import/template?format=csv" className="text-xs underline text-primary self-center">
              Sample .csv
            </a>
            <Button
              type="button"
              size="sm"
              data-testid="toggle-import-students-btn"
              onClick={() => setImportOpen((v) => !v)}
            >
              {importOpen ? "Hide Import Students" : "Import Students"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {importOpen && (
            <div className="space-y-4 border border-border rounded-lg p-4 bg-muted/20" data-testid="import-students-panel">
              <div
                className="border-2 border-dashed border-border rounded-lg p-5 text-center space-y-2 bg-background"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleParseFile(f);
                }}
              >
                <p className="text-sm font-medium">Drag and drop an Excel (.xlsx, .xls) or CSV (.csv) file here</p>
                <p className="text-xs text-muted-foreground">Required columns: Full Name, Email. Optional: Register Number, Department, Year, Section, Batch, Phone.</p>
                <Input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  data-testid="student-import-file-input"
                  className="max-w-sm mx-auto"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleParseFile(f);
                  }}
                />
                {selectedFile && (
                  <p className="text-xs text-muted-foreground">
                    Selected: {selectedFile.name} ({Math.round(selectedFile.size / 1024)} KB)
                  </p>
                )}
              </div>

              {parsingFile && <p className="text-xs text-muted-foreground">Parsing and validating spreadsheet...</p>}
              {parseError && (
                <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded p-2.5" data-testid="import-parse-error">
                  {parseError}
                </div>
              )}

              {parsedPreview && (
                <div className="space-y-3" data-testid="import-preview-section">
                  <div className="flex flex-wrap gap-2 items-center justify-between">
                    <div className="flex flex-wrap gap-2">
                      <Badge variant="outline">Total: {parsedPreview.summary.total}</Badge>
                      <Badge variant="success">Valid New: {parsedPreview.summary.valid}</Badge>
                      <Badge variant="secondary">Existing: {parsedPreview.summary.existing}</Badge>
                      <Badge variant={parsedPreview.summary.duplicate > 0 ? "warning" : "outline"}>
                        Duplicates: {parsedPreview.summary.duplicate}
                      </Badge>
                      <Badge variant={parsedPreview.summary.invalid > 0 ? "destructive" : "outline"}>
                        Invalid: {parsedPreview.summary.invalid}
                      </Badge>
                    </div>
                    {(parsedPreview.summary.invalid > 0 || parsedPreview.summary.duplicate > 0) && (
                      <Button type="button" size="sm" variant="outline" data-testid="download-error-report-btn" onClick={downloadErrorReport}>
                        Download Error Report CSV
                      </Button>
                    )}
                  </div>

                  <div className="max-h-60 overflow-auto border border-border rounded">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 sticky top-0">
                        <tr className="text-left border-b border-border">
                          <th className="p-2">Row</th>
                          <th className="p-2">Name</th>
                          <th className="p-2">Email</th>
                          <th className="p-2">Reg No</th>
                          <th className="p-2">Dept / Yr</th>
                          <th className="p-2">Status</th>
                          <th className="p-2">Errors</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parsedPreview.rows.map((r) => (
                          <tr key={`${r.rowNumber}-${r.email}`} className="border-b border-border/60">
                            <td className="p-2 font-mono">{r.rowNumber}</td>
                            <td className="p-2">{r.fullName || "—"}</td>
                            <td className="p-2">{r.email || "—"}</td>
                            <td className="p-2">{r.rollNumber || "—"}</td>
                            <td className="p-2">{r.department} / {r.yearOfStudy}</td>
                            <td className="p-2">
                              <Badge
                                variant={
                                  r.status === "VALID"
                                    ? "success"
                                    : r.status === "EXISTING"
                                    ? "secondary"
                                    : r.status === "DUPLICATE_IN_FILE"
                                    ? "warning"
                                    : "destructive"
                                }
                              >
                                {r.status}
                              </Badge>
                            </td>
                            <td className="p-2 text-destructive">{r.errors.join("; ") || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap gap-3 items-center justify-between pt-2 border-t border-border">
                    <div className="flex flex-wrap gap-3 items-center text-xs">
                      <label className="flex items-center gap-1.5">
                        <span>Mode:</span>
                        <select
                          className="h-8 rounded border border-input bg-background px-2 text-xs"
                          value={importMode}
                          onChange={(e) => setImportMode(e.target.value as never)}
                        >
                          <option value="SKIP_EXISTING">Import New &amp; Skip Existing</option>
                          <option value="CREATE_ONLY">Create Only (Skip Existing)</option>
                          <option value="UPDATE_EXISTING">Update Existing Students</option>
                        </select>
                      </label>
                      {(parsedPreview.summary.invalid > 0 || parsedPreview.summary.duplicate > 0) && (
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            data-testid="confirm-skip-invalid-checkbox"
                            checked={confirmInvalidSkip}
                            onChange={(e) => setConfirmInvalidSkip(e.target.checked)}
                          />
                          <span>Confirm importing valid rows and skipping invalid/duplicate rows</span>
                        </label>
                      )}
                      {importMode === "UPDATE_EXISTING" && (
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            data-testid="confirm-update-existing-checkbox"
                            checked={confirmUpdateExisting}
                            onChange={(e) => setConfirmUpdateExisting(e.target.checked)}
                          />
                          <span>Confirm overwriting existing student profile fields</span>
                        </label>
                      )}
                    </div>
                    <Button
                      type="button"
                      data-testid="confirm-import-students-btn"
                      disabled={
                        committingImport ||
                        ((parsedPreview.summary.invalid > 0 || parsedPreview.summary.duplicate > 0) && !confirmInvalidSkip) ||
                        (importMode === "UPDATE_EXISTING" && !confirmUpdateExisting)
                      }
                      onClick={handleCommitImport}
                    >
                      {committingImport ? "Importing..." : "Confirm Import"}
                    </Button>
                  </div>
                </div>
              )}

              {commitSummary && (
                <div className="border border-border rounded p-3 bg-card space-y-1.5" data-testid="import-commit-summary">
                  <div className="text-xs font-semibold">
                    Import Complete — Total: {commitSummary.summary.total}, Created: {commitSummary.summary.created}, Updated: {commitSummary.summary.updated}, Skipped: {commitSummary.summary.skipped}, Failed: {commitSummary.summary.failed}
                  </div>
                  {commitSummary.summary.created > 0 && (
                    <div className="text-[11px] text-muted-foreground">
                      Newly created students are initialized with the default temporary password and must change it on first login.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Import History */}
          {importHistory.length > 0 && (
            <div className="space-y-1.5" data-testid="import-history-section">
              <div className="text-xs font-semibold text-muted-foreground">Recent Import History</div>
              <div className="overflow-x-auto border border-border rounded">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40">
                    <tr className="text-left border-b border-border">
                      <th className="p-2">Date</th>
                      <th className="p-2">Admin</th>
                      <th className="p-2">Filename</th>
                      <th className="p-2">Total</th>
                      <th className="p-2">Created</th>
                      <th className="p-2">Updated</th>
                      <th className="p-2">Skipped</th>
                      <th className="p-2">Failed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importHistory.slice(0, 5).map((h) => (
                      <tr key={h.id} className="border-b border-border/50">
                        <td className="p-2">{new Date(h.createdAt).toLocaleString()}</td>
                        <td className="p-2">{h.adminEmail}</td>
                        <td className="p-2">{h.filename}</td>
                        <td className="p-2">{h.totalRows}</td>
                        <td className="p-2">{h.createdCount}</td>
                        <td className="p-2">{h.updatedCount}</td>
                        <td className="p-2">{h.skippedCount}</td>
                        <td className="p-2">{h.failedCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Quick CSV Paste (Legacy Fallback) */}
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Quick CSV Paste</summary>
            <div className="space-y-2 pt-2">
              <Textarea rows={3} placeholder="fullName,email,department,yearOfStudy,rollNumber" value={csvText} onChange={(e) => setCsvText(e.target.value)} />
              <div className="flex gap-2">
                <Button size="sm" onClick={importCsv}>Import Roster (Idempotent)</Button>
              </div>
              {importRes && (
                <pre className="text-xs bg-muted p-2 rounded">{JSON.stringify(importRes.summary, null, 2)}</pre>
              )}
            </div>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <CardTitle>All Users ({users.length})</CardTitle>
            <div className="flex flex-wrap gap-2">
              <Input placeholder="Search name, email, reg no..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-48" />
              <select className="h-9 rounded-md border border-input bg-background px-2 text-xs" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
                <option value="">All Roles</option>
                <option value="ADMIN">ADMIN</option>
                <option value="TEACHER">TEACHER</option>
                <option value="STUDENT">STUDENT</option>
              </select>
              <Input placeholder="Dept (e.g. CSE)" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className="w-28" />
              <Input placeholder="Year" type="number" min={1} max={6} value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="w-20" />
              <Input placeholder="Section" value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} className="w-24" />
            </div>
          </div>

          {selectedIdsList.length > 0 && (
            <div
              data-testid="student-selection-bar"
              className="rounded-lg border border-primary/30 bg-muted/40 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold" data-testid="selected-student-count">
                  {selectedIdsList.length} student(s) selected{" "}
                  {selectAllFiltered ? "(all matching filters)" : "(current selection)"}
                </span>
                {!selectAllFiltered && eligibleFilteredStudents.length > selectedIdsList.length && (
                  <Button size="sm" variant="link" className="h-auto p-0 text-xs" onClick={selectAllMatchingFilters}>
                    Select all {eligibleFilteredStudents.length} matching filters
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={clearSelection}>
                  Clear
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  data-testid="bulk-assign-exam-select"
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  value={assignExamId}
                  onChange={(e) => setAssignExamId(e.target.value)}
                >
                  <option value="">Select exam to assign...</option>
                  {examsList.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} ({ex.status})
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  data-testid="admin-bulk-assign-exam-btn"
                  disabled={assigningExam || !assignExamId}
                  onClick={handleBulkAssignExam}
                >
                  {assigningExam ? "Assigning..." : "Assign Exam"}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  data-testid="admin-bulk-remove-students-btn"
                  onClick={() => setDeleteStudentModal({ bulkIds: selectedIdsList })}
                >
                  Remove Selected ({selectedIdsList.length})
                </Button>
              </div>
            </div>
          )}
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-2 w-6">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      data-testid="select-all-students-checkbox"
                      title="Select all eligible active students on this page"
                      disabled={eligiblePageStudents.length === 0}
                      checked={allPageSelected}
                      onChange={(e) => toggleSelectAllPage(e.target.checked)}
                    />
                  </th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Session</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedUsers.map((u) => (
                  <tr key={u.id} className="border-b border-border/60">
                    <td className="py-2 pr-2">
                      {u.role === "STUDENT" && u.student?.id ? (
                        <input
                          type="checkbox"
                          disabled={!u.isActive}
                          title={u.isActive ? "Select student" : "Disabled student cannot be selected for bulk operations"}
                          checked={Boolean(selectedStudentIds[u.student.id])}
                          onChange={(e) => {
                            setSelectAllFiltered(false);
                            setSelectedStudentIds((p) => ({ ...p, [u.student!.id]: e.target.checked }));
                          }}
                        />
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 font-medium">
                      <div>{u.fullName}</div>
                      {u.student?.rollNumber && <div className="text-[11px] text-muted-foreground">{u.student.rollNumber} • {u.student.department}</div>}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">{u.email}</td>
                    <td className="py-2 pr-3">
                      <select
                        className="h-7 rounded border border-input bg-background px-1.5 text-xs"
                        value={u.role}
                        onChange={(e) => patchUser(u.id, { role: e.target.value })}
                      >
                        <option value="STUDENT">STUDENT</option>
                        <option value="TEACHER">TEACHER</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      <Badge variant={u.isLoggedIn ? "success" : "secondary"}>{u.isLoggedIn ? "Online" : "Offline"}</Badge>
                    </td>
                    <td className="py-2 pr-3">
                      <Badge variant={u.isActive ? "success" : "destructive"}>{u.isActive ? "Active" : "Disabled"}</Badge>
                    </td>
                    <td className="py-2 flex flex-wrap gap-1">
                      <Button size="sm" variant="ghost" onClick={() => patchUser(u.id, { isActive: !u.isActive })}>
                        {u.isActive ? "Disable" : "Enable"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const np = window.prompt(`New temporary password for ${u.email} (min 6 chars):`);
                          if (np && np.length >= 6) patchUser(u.id, { resetPassword: np });
                        }}
                      >
                        Reset PW
                      </Button>
                      {u.isLoggedIn && (
                        <Button size="sm" variant="ghost" onClick={() => patchUser(u.id, { revokeSession: true })}>
                          Revoke
                        </Button>
                      )}
                      {u.role === "STUDENT" && u.student?.id && (
                        <Button
                          size="sm"
                          variant="destructive"
                          data-testid={`remove-student-${u.student.id}`}
                          onClick={() => openDeleteStudent(u.student!.id)}
                        >
                          Remove Student
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-3 text-xs text-muted-foreground">
              <span>Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
                <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      {deleteStudentModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" data-testid="delete-student-modal">
          <div className="bg-card border border-border rounded-lg p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold text-destructive uppercase">PERMANENTLY DELETE STUDENT</h3>
            <p className="text-sm text-muted-foreground">
              This action will permanently delete the student&apos;s account and associated examination records. This cannot be undone.
            </p>
            {deleteStudentModal.bulkIds ? (
              <div className="text-xs border border-border rounded p-3 bg-muted/30">
                Selected students to permanently delete: <strong>{deleteStudentModal.bulkIds.length}</strong>
              </div>
            ) : (
              <div className="text-xs border border-border rounded p-3 bg-muted/30 space-y-1">
                <div><strong>Name:</strong> {deleteStudentModal.fullName}</div>
                <div><strong>Register Number:</strong> {deleteStudentModal.rollNumber || "N/A"}</div>
                <div><strong>Email:</strong> {deleteStudentModal.email}</div>
                <div><strong>Attempts:</strong> {deleteStudentModal.attemptsCount}</div>
                <div><strong>Submissions:</strong> {deleteStudentModal.submissionsCount}</div>
                <div><strong>Total Related Records:</strong> {deleteStudentModal.totalRelatedRecords}</div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={deletingStudent} onClick={() => setDeleteStudentModal(null)}>Cancel</Button>
              <Button
                variant="destructive"
                data-testid="confirm-delete-student-btn"
                disabled={deletingStudent}
                onClick={confirmDeleteStudent}
              >
                {deletingStudent ? "Deleting..." : "Permanently Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
