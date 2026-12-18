"use client";

import React, { useCallback, useEffect, useState } from "react";
import { io } from "socket.io-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { KeyRound, RefreshCw, ShieldAlert, Check, X, Lock } from "lucide-react";
import { getRealtimeUrl } from "@/lib/env";

interface ResetRequestItem {
  id: string;
  reason: string | null;
  status: "Pending" | "Approved" | "Rejected" | "Completed";
  adminNote: string | null;
  createdAt: string;
  processedAt: string | null;
  user: {
    id: string;
    fullName: string;
    email: string;
    role: string;
    student?: { rollNumber: string | null; department: string | null } | null;
    teacher?: { department: string | null } | null;
  };
  processedBy?: { id: string; fullName: string; email: string } | null;
}

interface Counts {
  pending: number;
  approved: number;
  completed: number;
  rejected: number;
}

function generateSecureTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  let out = "Ef!";
  const arr = new Uint32Array(10);
  crypto.getRandomValues(arr);
  for (let i = 0; i < arr.length; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

export function AdminPasswordResetsPanel() {
  const [requests, setRequests] = useState<ResetRequestItem[]>([]);
  const [counts, setCounts] = useState<Counts>({ pending: 0, approved: 0, completed: 0, rejected: 0 });
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [sort, setSort] = useState("newest");
  const [loading, setLoading] = useState(true);
  const [realtimeAlert, setRealtimeAlert] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [resetModalItem, setResetModalItem] = useState<ResetRequestItem | null>(null);
  const [tempPassword, setTempPassword] = useState("");
  const [adminNote, setAdminNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [issuedTempPassword, setIssuedTempPassword] = useState<{ email: string; password: string } | null>(null);

  const loadRequests = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("q", search.trim());
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (roleFilter !== "ALL") params.set("role", roleFilter);
      params.set("sort", sort);

      const res = await fetch(`/api/admin/password-resets?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setRequests(data.requests ?? []);
      if (data.counts) setCounts(data.counts);
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, roleFilter, sort]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    const rtUrl = getRealtimeUrl();
    const socket = io(rtUrl, { withCredentials: true, transports: ["websocket", "polling"] });

    socket.on("admin:password_reset_request", (payload: { fullName?: string; email?: string; role?: string }) => {
      setRealtimeAlert(
        `New password reset request from ${payload.fullName || payload.email || "user"} (${payload.role || "USER"})`
      );
      loadRequests();
    });

    return () => {
      socket.disconnect();
    };
  }, [loadRequests]);

  async function handleAction(
    id: string,
    action: "APPROVE" | "REJECT" | "COMPLETE" | "RESET_PASSWORD",
    extra?: { temporaryPassword?: string; adminNote?: string }
  ) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/password-resets/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          newPassword: extra?.temporaryPassword,
          adminNote: extra?.adminNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Action failed.");
        return false;
      }
      if (action === "RESET_PASSWORD" && (data.temporaryPassword || extra?.temporaryPassword) && resetModalItem) {
        setIssuedTempPassword({
          email: resetModalItem.user.email,
          password: data.temporaryPassword || extra?.temporaryPassword || "",
        });
        setResetModalItem(null);
        setTempPassword("");
        setAdminNote("");
      }
      await loadRequests();
      return true;
    } catch {
      setError("Network error while processing request.");
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  function statusVariant(status: ResetRequestItem["status"]) {
    if (status === "Pending") return "warning";
    if (status === "Approved") return "secondary";
    if (status === "Completed") return "success";
    return "destructive";
  }

  return (
    <Card id="password-reset-requests" data-testid="admin-password-resets-panel">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" />
              Password Reset Requests
              {counts.pending > 0 && (
                <Badge variant="destructive" data-testid="pending-reset-badge">
                  {counts.pending} Pending
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Review forgot-password requests from students and teachers. All resets require admin action and force password change on next login.
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={loadRequests}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Refresh
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 text-xs">
          <div className="rounded-md border border-border p-2.5">
            <div className="text-muted-foreground">Pending</div>
            <div className="text-lg font-bold">{counts.pending}</div>
          </div>
          <div className="rounded-md border border-border p-2.5">
            <div className="text-muted-foreground">Approved</div>
            <div className="text-lg font-bold">{counts.approved}</div>
          </div>
          <div className="rounded-md border border-border p-2.5">
            <div className="text-muted-foreground">Completed</div>
            <div className="text-lg font-bold">{counts.completed}</div>
          </div>
          <div className="rounded-md border border-border p-2.5">
            <div className="text-muted-foreground">Rejected</div>
            <div className="text-lg font-bold">{counts.rejected}</div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {realtimeAlert && (
          <div
            data-testid="admin-reset-realtime-alert"
            className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 text-amber-500" />
              {realtimeAlert}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setRealtimeAlert(null)}>
              Dismiss
            </Button>
          </div>
        )}

        {issuedTempPassword && (
          <div
            data-testid="issued-temp-password-box"
            className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs space-y-1"
          >
            <div className="font-semibold text-emerald-700 dark:text-emerald-300">
              Temporary password issued for {issuedTempPassword.email}
            </div>
            <div>
              Temporary Password:{" "}
              <code className="rounded bg-background px-1.5 py-0.5 font-mono font-semibold" data-testid="issued-temp-password-value">
                {issuedTempPassword.password}
              </code>
            </div>
            <div className="text-muted-foreground">
              Share this securely with the user. Active sessions were invalidated and password change is required on next login.
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        <div className="grid sm:grid-cols-4 gap-2">
          <Input
            placeholder="Search name, email, register no..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="sm:col-span-2"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-xs"
            aria-label="Filter by status"
          >
            <option value="ALL">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Approved">Approved</option>
            <option value="Completed">Completed</option>
            <option value="Rejected">Rejected</option>
          </select>
          <div className="flex gap-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="h-9 flex-1 rounded-md border border-input bg-background px-2 text-xs"
              aria-label="Filter by role"
            >
              <option value="ALL">All Roles</option>
              <option value="STUDENT">Student</option>
              <option value="TEACHER">Teacher</option>
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="h-9 flex-1 rounded-md border border-input bg-background px-2 text-xs"
              aria-label="Sort requests"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="status">Status</option>
            </select>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-muted-foreground">Loading password reset requests...</p>
        ) : requests.length === 0 ? (
          <p className="text-xs text-muted-foreground">No password reset requests match the current filters.</p>
        ) : (
          <div className="space-y-2">
            {requests.map((r) => (
              <div
                key={r.id}
                data-testid={`reset-request-row-${r.user.email}`}
                className="rounded-lg border border-border p-3 text-xs flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm">{r.user.fullName}</span>
                    <Badge variant="outline">{r.user.role}</Badge>
                    <Badge variant={statusVariant(r.status)}>{r.status}</Badge>
                  </div>
                  <div className="text-muted-foreground">
                    {r.user.email}
                    {r.user.student?.rollNumber ? ` • Reg: ${r.user.student.rollNumber}` : ""}
                  </div>
                  {r.reason && <div className="text-muted-foreground">Reason: {r.reason}</div>}
                  {r.adminNote && <div className="text-muted-foreground">Admin note: {r.adminNote}</div>}
                  <div className="text-[11px] text-muted-foreground">
                    Requested: {new Date(r.createdAt).toLocaleString()}
                    {r.processedAt ? ` • Processed: ${new Date(r.processedAt).toLocaleString()}` : ""}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {r.status === "Pending" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={submitting}
                      onClick={() => handleAction(r.id, "APPROVE")}
                    >
                      <Check className="h-3.5 w-3.5 mr-1" />
                      Approve
                    </Button>
                  )}
                  {(r.status === "Pending" || r.status === "Approved") && (
                    <>
                      <Button
                        size="sm"
                        disabled={submitting}
                        onClick={() => {
                          setResetModalItem(r);
                          setTempPassword(generateSecureTempPassword());
                          setAdminNote("");
                        }}
                      >
                        <Lock className="h-3.5 w-3.5 mr-1" />
                        Reset Password
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={submitting}
                        onClick={() => handleAction(r.id, "REJECT")}
                      >
                        <X className="h-3.5 w-3.5 mr-1" />
                        Reject
                      </Button>
                    </>
                  )}
                  {r.status === "Approved" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={submitting}
                      onClick={() => handleAction(r.id, "COMPLETE")}
                    >
                      Mark Completed
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {resetModalItem && (
          <div
            data-testid="reset-password-modal"
            className="rounded-lg border border-primary/40 bg-muted/40 p-4 space-y-3 text-xs"
          >
            <div className="font-semibold text-sm">
              Confirm Password Reset for {resetModalItem.user.fullName} ({resetModalItem.user.email})
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-medium">Temporary Password (min 8 chars)</label>
                <div className="flex gap-2">
                  <Input
                    data-testid="temp-password-input"
                    value={tempPassword}
                    onChange={(e) => setTempPassword(e.target.value)}
                    placeholder="Enter temporary password"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setTempPassword(generateSecureTempPassword())}
                  >
                    Generate
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-medium">Admin Note (optional)</label>
                <Input
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="Verified identity via institutional request"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                data-testid="confirm-reset-password-btn"
                disabled={submitting || tempPassword.trim().length < 8}
                onClick={() =>
                  handleAction(resetModalItem.id, "RESET_PASSWORD", {
                    temporaryPassword: tempPassword.trim(),
                    adminNote: adminNote.trim() || undefined,
                  })
                }
              >
                {submitting ? "Resetting..." : "Confirm & Reset Password"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setResetModalItem(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
