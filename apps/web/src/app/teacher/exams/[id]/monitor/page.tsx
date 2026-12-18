"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { io } from "socket.io-client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { getRealtimeUrl } from "@/lib/env";

interface AttemptRow {
  id: string;
  status: string;
  isLocked: boolean;
  violationCount: number;
  cameraStatus?: string;
  securityState?: string;
  securityReason?: string | null;
  detectedFaceCount?: number;
  terminationReason?: string | null;
  totalScore: number;
  student: { user: { fullName: string; email: string } };
  answers: { answered: boolean }[];
}

interface AlertRow {
  id: string;
  attemptId: string;
  eventType: string;
  severity: string;
  durationMs?: number | null;
  resolutionStatus?: string;
  occurredAt: string;
  studentName?: string;
  attempt?: { student: { user: { fullName: string } } };
}

export default function LiveMonitorPage() {
  const params = useParams<{ id: string }>();
  const examId = params.id;

  const [examTitle, setExamTitle] = useState("Live Exam Monitor");
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [onlineMap, setOnlineMap] = useState<Record<string, boolean>>({});
  const [cameraMap, setCameraMap] = useState<Record<string, string>>({});
  const [announcement, setAnnouncement] = useState("");

  async function load() {
    const res = await fetch(`/api/admin/exams/${examId}/monitor`);
    if (res.ok) {
      const data = await res.json();
      setExamTitle(data.exam?.title || "Live Exam Monitor");
      setAttempts(data.attempts || []);
      setAlerts(data.events || []);
    }
  }

  useEffect(() => {
    load();
    const rtUrl = getRealtimeUrl();
    const s = io(rtUrl, { withCredentials: true });
    s.on("connect", () => {
      s.emit("exam:join", { examId });
    });
    s.on("student:status", (d: { attemptId: string; online: boolean }) => {
      setOnlineMap((p) => ({ ...p, [d.attemptId]: d.online }));
    });
    s.on("proctor:alert", (alert: AlertRow) => {
      setAlerts((prev) => [alert, ...prev].slice(0, 50));
      load();
    });
    s.on("student:submitted", () => load());
    s.on("student:terminated", () => load());
    s.on("camera:status", (d: { attemptId: string; cameraStatus: string }) => {
      setCameraMap((p) => ({ ...p, [d.attemptId]: d.cameraStatus }));
    });
    s.on("security:state", () => {
      load();
    });
    s.on(
      "student:battery_low",
      (d: { attemptId: string; studentName: string; rollNumber: string; batteryLevel: number; timestamp: string }) => {
        setAlerts((prev) =>
          [
            {
              id: `bat-${d.attemptId}-${d.timestamp}`,
              attemptId: d.attemptId,
              eventType: "battery_low",
              severity: "low",
              occurredAt: d.timestamp,
              metadata: d,
              attempt: { student: { user: { fullName: d.studentName, email: d.rollNumber } } },
            },
            ...prev,
          ].slice(0, 50)
        );
      }
    );

    return () => {
      s.disconnect();
    };
  }, [examId]);

  async function sendAction(action: string, attemptId?: string, extra?: Record<string, unknown>) {
    await fetch("/api/admin/proctor/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, examId, attemptId, ...extra }),
    });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">{examTitle} — Live Monitor</h2>
        <div className="flex items-center gap-2">
          <Input
            placeholder="Broadcast live announcement..."
            value={announcement}
            onChange={(e) => setAnnouncement(e.target.value)}
            className="w-72"
          />
          <Button
            onClick={() => {
              if (!announcement.trim()) return;
              sendAction("ANNOUNCE", undefined, { message: announcement });
              setAnnouncement("");
            }}
          >
            Broadcast
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-3">
            <div className="text-xs text-muted-foreground">Active Students</div>
            <div className="text-xl font-bold">{attempts.filter((a) => !a.isLocked).length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-xs text-muted-foreground">Suspended / Editor Locked</div>
            <div className="text-xl font-bold text-amber-600">
              {attempts.filter((a) => a.securityState && a.securityState.startsWith("SUSPENDED_")).length}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-xs text-muted-foreground">Completed Submissions</div>
            <div className="text-xl font-bold">{attempts.filter((a) => a.isLocked).length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-xs text-muted-foreground">Confirmed Violations</div>
            <div className="text-xl font-bold text-destructive">
              {attempts.reduce((sum, a) => sum + (a.violationCount || 0), 0)}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Active & Submitted Students ({attempts.length})</CardTitle></CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Conn</th>
                    <th className="py-2 pr-3">Camera</th>
                    <th className="py-2 pr-3">Faces</th>
                    <th className="py-2 pr-3">Security / Editor</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Progress</th>
                    <th className="py-2 pr-3">Violations</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {attempts.map((a) => {
                    const answered = a.answers.filter((x) => x.answered).length;
                    const online = onlineMap[a.id];
                    return (
                      <tr key={a.id} className="border-b border-border/60">
                        <td className="py-2 pr-3">
                          <div className="font-medium">{a.student.user.fullName}</div>
                          <div className="text-xs text-muted-foreground">{a.student.user.email}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant={online ? "success" : "secondary"}>{online ? "Online" : "Idle"}</Badge>
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant={(cameraMap[a.id] || a.cameraStatus) === "Disconnected" || (cameraMap[a.id] || a.cameraStatus) === "Validation failed" ? "destructive" : "outline"}>
                            {cameraMap[a.id] || a.cameraStatus || "Active"}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3 text-xs font-mono">
                          {typeof a.detectedFaceCount === "number" ? a.detectedFaceCount : 1}
                        </td>
                        <td className="py-2 pr-3">
                          <div className="flex flex-col gap-1">
                            <Badge variant={a.securityState?.startsWith("SUSPENDED_") ? "destructive" : a.securityState === "ACTIVE" ? "success" : "outline"}>
                              {a.securityState || "ACTIVE"}
                            </Badge>
                            <span className="text-[11px] text-muted-foreground">
                              Editor: {a.isLocked || (a.securityState && a.securityState !== "ACTIVE") ? "Locked" : "Unlocked"}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant={a.isLocked ? "outline" : "default"}>{a.status}</Badge>
                        </td>
                        <td className="py-2 pr-3 text-xs">{answered}/{a.answers.length}</td>
                        <td className="py-2 pr-3">
                          <Badge variant={a.violationCount > 0 ? "destructive" : "outline"}>{a.violationCount}</Badge>
                        </td>
                        <td className="py-2 flex gap-1">
                          <Button size="sm" variant="outline" onClick={() => sendAction("WARN", a.id, { message: "Please stay in fullscreen and focus on the exam." })}>
                            Warn
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => sendAction("EXTEND_TIME", a.id, { extraMinutes: 5 })}>
                            +5m
                          </Button>
                          {!a.isLocked ? (
                            <Button size="sm" variant="destructive" onClick={() => sendAction("FORCE_END", a.id)}>
                              End
                            </Button>
                          ) : a.status === "TERMINATED_VIOLATION" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                const reason = window.prompt("Audit reason for overriding termination:");
                                if (reason && reason.trim().length >= 3) {
                                  sendAction("OVERRIDE_TERMINATION", a.id, { reason: reason.trim(), extraMinutes: 5 });
                                }
                              }}
                            >
                              Override
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Live Proctor Alerts</CardTitle></CardHeader>
          <CardContent className="space-y-2 max-h-[500px] overflow-y-auto">
            {alerts.length === 0 && <p className="text-xs text-muted-foreground">No proctoring alerts yet.</p>}
            {alerts.map((al) => (
              <div key={al.id} className="border border-border rounded p-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">
                    {al.studentName || al.attempt?.student?.user?.fullName || "Student"}
                  </span>
                  <Badge variant={al.severity === "high" ? "destructive" : al.severity === "medium" ? "warning" : "secondary"}>
                    {al.severity}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>{al.eventType}</span>
                  {typeof al.durationMs === "number" && <span>{Math.round(al.durationMs / 1000)}s</span>}
                </div>
                <div className="flex items-center justify-between gap-1 pt-1">
                  <Badge variant="outline" className="text-[10px]">{al.resolutionStatus || "OPEN"}</Badge>
                  {(!al.resolutionStatus || al.resolutionStatus === "OPEN") && (
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => sendAction("RESOLVE_EVENT", al.attemptId, { eventId: al.id })}>
                        Resolve
                      </Button>
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => sendAction("DISMISS_EVENT", al.attemptId, { eventId: al.id })}>
                        Dismiss
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
