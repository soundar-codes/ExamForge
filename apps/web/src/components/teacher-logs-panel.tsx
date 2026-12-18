"use client";

import React, { useEffect, useState } from "react";
import { Trash2, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface TeacherLogRow {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
}

export function TeacherLogsPanel() {
  const [logs, setLogs] = useState<TeacherLogRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    const res = await fetch("/api/teacher/logs");
    if (res.ok) {
      const d = await res.json();
      setLogs(d.logs || []);
      setTotalCount(d.totalCount ?? 0);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function clearLogs() {
    setDeleting(true);
    setMsg("");
    setErr("");
    try {
      const res = await fetch("/api/teacher/logs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const d = await res.json();
      if (!res.ok) {
        setErr(d.error || "Failed to clear past logs.");
      } else {
        setMsg(`Successfully deleted ${d.deletedCount} past log record(s).`);
        setConfirmOpen(false);
        await load();
      }
    } catch {
      setErr("Network error while clearing past logs.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Card data-testid="teacher-logs-card">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-sm">My Past Activity Logs ({totalCount})</CardTitle>
        <Button
          size="sm"
          variant="destructive"
          data-testid="teacher-clear-logs-btn"
          disabled={totalCount === 0}
          onClick={() => setConfirmOpen(true)}
        >
          <Trash2 className="h-3.5 w-3.5 mr-1" /> Clear Past Logs
        </Button>
      </CardHeader>
      <CardContent className="space-y-2 text-xs">
        {msg && <p className="text-emerald-600 font-medium" data-testid="teacher-logs-msg">{msg}</p>}
        {err && <p className="text-destructive">{err}</p>}
        {logs.length === 0 ? (
          <p className="text-muted-foreground py-3 text-center">No past logs remaining.</p>
        ) : (
          <div className="max-h-48 overflow-y-auto divide-y divide-border/50">
            {logs.map((l) => (
              <div key={l.id} className="py-1.5 flex items-center justify-between">
                <span><strong>{l.action}</strong> ({l.entityType})</span>
                <span className="text-muted-foreground">{new Date(l.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" data-testid="teacher-log-confirm-modal">
          <div className="bg-card border border-border rounded-lg p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-bold">Clear Past Logs</h3>
            <p className="text-sm text-muted-foreground">
              Are you sure you want to permanently delete your past logs? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={deleting} onClick={() => setConfirmOpen(false)}>Cancel</Button>
              <Button variant="destructive" data-testid="teacher-confirm-delete-logs-btn" disabled={deleting} onClick={clearLogs}>
                {deleting ? <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Deleting...</> : "Permanently Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
