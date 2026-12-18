"use client";

import React, { useEffect, useState } from "react";
import { Trash2, AlertTriangle, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface LogRow {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actor?: { email: string; fullName: string; role: string } | null;
}

interface AdminExamRow {
  id: string;
  title: string;
  status: string;
  examMode?: string;
  startTime: string;
  createdBy?: { user?: { fullName: string; email: string } };
  _count: { examQuestions: number; examStudents: number; attempts: number };
}

export function AdminCleanupPanel() {
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [logCount, setLogCount] = useState(0);
  const [userQ, setUserQ] = useState("");
  const [roleQ, setRoleQ] = useState("");
  const [catQ, setCatQ] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [selectedLogIds, setSelectedLogIds] = useState<Record<string, boolean>>({});
  const [logConfirmMode, setLogConfirmMode] = useState<"selected" | "all" | null>(null);
  const [deletingLogs, setDeletingLogs] = useState(false);
  const [logMsg, setLogMsg] = useState("");
  const [logErr, setLogErr] = useState("");

  const [exams, setExams] = useState<AdminExamRow[]>([]);
  const [examQ, setExamQ] = useState("");
  const [examStatusQ, setExamStatusQ] = useState("");
  const [selectedExamIds, setSelectedExamIds] = useState<Record<string, boolean>>({});
  const [examConfirm, setExamConfirm] = useState<{ ids: string[]; activeWarning?: string } | null>(null);
  const [confirmActiveCheck, setConfirmActiveCheck] = useState(false);
  const [deletingExams, setDeletingExams] = useState(false);
  const [examMsg, setExamMsg] = useState("");
  const [examErr, setExamErr] = useState("");

  async function loadLogs() {
    const p = new URLSearchParams();
    if (userQ) p.set("user", userQ);
    if (roleQ) p.set("role", roleQ);
    if (catQ) p.set("category", catQ);
    if (fromDate) p.set("fromDate", fromDate);
    const res = await fetch(`/api/admin/logs?${p.toString()}`);
    if (res.ok) {
      const d = await res.json();
      setLogs(d.logs || []);
      setLogCount(d.totalCount ?? 0);
    }
  }

  async function loadExams() {
    const p = new URLSearchParams();
    if (examQ) p.set("q", examQ);
    if (examStatusQ) p.set("status", examStatusQ);
    const res = await fetch(`/api/admin/exams?${p.toString()}`);
    if (res.ok) {
      const d = await res.json();
      setExams(d.exams || []);
    }
  }

  useEffect(() => {
    loadLogs();
  }, [userQ, roleQ, catQ, fromDate]);

  useEffect(() => {
    loadExams();
  }, [examQ, examStatusQ]);

  async function confirmDeleteLogs() {
    setDeletingLogs(true);
    setLogErr("");
    setLogMsg("");
    try {
      const ids = Object.keys(selectedLogIds).filter((k) => selectedLogIds[k]);
      const res = await fetch("/api/admin/logs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          logConfirmMode === "all"
            ? { clearAll: true, filters: { user: userQ, role: roleQ, category: catQ, fromDate } }
            : { ids }
        ),
      });
      const d = await res.json();
      if (!res.ok) {
        setLogErr(d.error || "Failed to delete logs");
      } else {
        setLogMsg(`Permanently deleted ${d.deletedCount} log record(s).`);
        setSelectedLogIds({});
        setLogConfirmMode(null);
        await loadLogs();
      }
    } catch {
      setLogErr("Network error while deleting logs.");
    } finally {
      setDeletingLogs(false);
    }
  }

  async function confirmDeleteExams() {
    if (!examConfirm) return;
    setDeletingExams(true);
    setExamErr("");
    setExamMsg("");
    try {
      const res = await fetch("/api/admin/exams", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ examIds: examConfirm.ids, confirmActive: confirmActiveCheck }),
      });
      const d = await res.json();
      if (res.status === 409 && d.requiresActiveConfirmation) {
        setExamConfirm({ ids: examConfirm.ids, activeWarning: d.error });
        setDeletingExams(false);
        return;
      }
      if (!res.ok) {
        setExamErr(d.error || "Failed to delete test(s)");
      } else {
        setExamMsg(`Permanently deleted ${d.deletedCount} test(s) and all associated attempts/submissions.`);
        setSelectedExamIds({});
        setExamConfirm(null);
        setConfirmActiveCheck(false);
        await loadExams();
      }
    } catch {
      setExamErr("Network error while deleting test(s).");
    } finally {
      setDeletingExams(false);
    }
  }

  const chosenLogIds = Object.keys(selectedLogIds).filter((k) => selectedLogIds[k]);
  const chosenExamIds = Object.keys(selectedExamIds).filter((k) => selectedExamIds[k]);

  return (
    <div className="space-y-6">
      {/* System Audit Logs with Clear Past Logs */}
      <Card data-testid="admin-logs-card">
        <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm">System Audit Logs ({logCount})</CardTitle>
          </div>
          <div className="flex flex-wrap gap-2">
            {chosenLogIds.length > 0 && (
              <Button
                size="sm"
                variant="destructive"
                data-testid="admin-clear-selected-logs-btn"
                onClick={() => setLogConfirmMode("selected")}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" /> Clear Selected ({chosenLogIds.length})
              </Button>
            )}
            <Button
              size="sm"
              variant="destructive"
              data-testid="admin-clear-past-logs-btn"
              disabled={logCount === 0}
              onClick={() => setLogConfirmMode("all")}
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" /> Clear Past Logs
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <Input placeholder="Filter user/email..." value={userQ} onChange={(e) => setUserQ(e.target.value)} className="h-8 text-xs" />
            <select className="h-8 rounded border border-input bg-background px-2 text-xs" value={roleQ} onChange={(e) => setRoleQ(e.target.value)}>
              <option value="">All Roles</option>
              <option value="ADMIN">ADMIN</option>
              <option value="TEACHER">TEACHER</option>
              <option value="STUDENT">STUDENT</option>
            </select>
            <Input placeholder="Category/Action..." value={catQ} onChange={(e) => setCatQ(e.target.value)} className="h-8 text-xs" />
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 text-xs" />
          </div>
          {logMsg && <p className="text-xs text-emerald-600 font-medium" data-testid="admin-logs-msg">{logMsg}</p>}
          {logErr && <p className="text-xs text-destructive">{logErr}</p>}
          {logs.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">No log records found.</p>
          ) : (
            <div className="max-h-64 overflow-y-auto border border-border rounded">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 sticky top-0">
                  <tr className="text-left border-b border-border">
                    <th className="p-2 w-8"></th>
                    <th className="p-2">Action</th>
                    <th className="p-2">User</th>
                    <th className="p-2">Role</th>
                    <th className="p-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-b border-border/50">
                      <td className="p-2">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedLogIds[l.id])}
                          onChange={(e) => setSelectedLogIds((p) => ({ ...p, [l.id]: e.target.checked }))}
                        />
                      </td>
                      <td className="p-2 font-medium">{l.action} ({l.entityType})</td>
                      <td className="p-2 text-muted-foreground">{l.actor?.email || "system"}</td>
                      <td className="p-2">{l.actor?.role || "SYSTEM"}</td>
                      <td className="p-2 text-muted-foreground">{new Date(l.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Admin Test Management & Bulk Deletion */}
      <Card data-testid="admin-tests-card">
        <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <CardTitle className="text-sm">All Tests ({exams.length})</CardTitle>
          <div className="flex flex-wrap gap-2">
            <Input placeholder="Search tests..." value={examQ} onChange={(e) => setExamQ(e.target.value)} className="h-8 w-44 text-xs" />
            <select className="h-8 rounded border border-input bg-background px-2 text-xs" value={examStatusQ} onChange={(e) => setExamStatusQ(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="LIVE">Active / Live</option>
              <option value="ENDED">Completed</option>
              <option value="EVALUATED">Evaluated</option>
            </select>
            {chosenExamIds.length > 0 && (
              <Button
                size="sm"
                variant="destructive"
                data-testid="admin-bulk-delete-tests-btn"
                onClick={() => {
                  setConfirmActiveCheck(false);
                  setExamConfirm({ ids: chosenExamIds });
                }}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete Selected ({chosenExamIds.length})
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {examMsg && <p className="text-xs text-emerald-600 font-medium" data-testid="admin-exams-msg">{examMsg}</p>}
          {examErr && <p className="text-xs text-destructive">{examErr}</p>}
          {exams.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">No tests match your filter.</p>
          ) : (
            <div className="max-h-72 overflow-y-auto border border-border rounded">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 sticky top-0">
                  <tr className="text-left border-b border-border">
                    <th className="p-2 w-8"></th>
                    <th className="p-2">Test Title</th>
                    <th className="p-2">Teacher</th>
                    <th className="p-2">Status</th>
                    <th className="p-2">Attempts</th>
                    <th className="p-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {exams.map((ex) => (
                    <tr key={ex.id} className="border-b border-border/50">
                      <td className="p-2">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedExamIds[ex.id])}
                          onChange={(e) => setSelectedExamIds((p) => ({ ...p, [ex.id]: e.target.checked }))}
                        />
                      </td>
                      <td className="p-2 font-medium">{ex.title}</td>
                      <td className="p-2 text-muted-foreground">{ex.createdBy?.user?.fullName || "—"}</td>
                      <td className="p-2"><Badge variant="outline">{ex.status}</Badge></td>
                      <td className="p-2">{ex._count.attempts}</td>
                      <td className="p-2">
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-7 px-2 text-xs"
                          data-testid={`admin-delete-test-${ex.id}`}
                          onClick={() => {
                            setConfirmActiveCheck(false);
                            setExamConfirm({
                              ids: [ex.id],
                              activeWarning: ex.status === "LIVE" ? `Test "${ex.title}" is currently LIVE.` : undefined,
                            });
                          }}
                        >
                          <Trash2 className="h-3 w-3 mr-1" /> Delete Test
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Log Deletion Confirmation Modal */}
      {logConfirmMode && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" data-testid="admin-log-confirm-modal">
          <div className="bg-card border border-border rounded-lg p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold">Clear Past Logs</h3>
            <p className="text-sm text-muted-foreground">
              Are you sure you want to permanently delete your past logs? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={deletingLogs} onClick={() => setLogConfirmMode(null)}>Cancel</Button>
              <Button variant="destructive" data-testid="admin-confirm-delete-logs-btn" disabled={deletingLogs} onClick={confirmDeleteLogs}>
                {deletingLogs ? <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Deleting...</> : "Permanently Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Exam Deletion Confirmation Modal */}
      {examConfirm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" data-testid="admin-exam-confirm-modal">
          <div className="bg-card border border-border rounded-lg p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" /> Permanently Delete Test(s)
            </h3>
            <p className="text-sm text-muted-foreground">
              This will permanently delete {examConfirm.ids.length} test(s) along with all attempts, answers, submissions, scores, and proctoring events. This cannot be undone.
            </p>
            {examConfirm.activeWarning && (
              <div className="border border-destructive/40 bg-destructive/10 rounded p-3 text-xs space-y-2">
                <p className="font-semibold text-destructive">{examConfirm.activeWarning}</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={confirmActiveCheck} onChange={(e) => setConfirmActiveCheck(e.target.checked)} />
                  <span>I understand this will disrupt active students and want to permanently delete it.</span>
                </label>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={deletingExams} onClick={() => setExamConfirm(null)}>Cancel</Button>
              <Button
                variant="destructive"
                data-testid="admin-confirm-delete-exams-btn"
                disabled={deletingExams || (Boolean(examConfirm.activeWarning) && !confirmActiveCheck)}
                onClick={confirmDeleteExams}
              >
                {deletingExams ? <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Deleting...</> : "Permanently Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
