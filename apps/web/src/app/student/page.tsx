"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { io } from "socket.io-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { getRealtimeUrl } from "@/lib/env";
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  Play,
  RefreshCw,
  Trophy,
  BookOpen,
  User,
  HelpCircle,
  AlertCircle,
} from "lucide-react";

interface AttemptSummary {
  id: string;
  attemptNumber: number;
  status: string;
  isLocked: boolean;
  startedAt: string;
  submittedAt: string | null;
  violationCount: number;
  totalScore: number | null;
}

interface Enrollment {
  id: string;
  accessCode: string;
  invitedAt: string;
  isReassigned: boolean;
  reassignedAt: string | null;
  availableFrom: string;
  availableUntil: string;
  maxAttempts: number;
  reassignmentNote?: string | null;
  bucket: "LIVE" | "UPCOMING" | "PAST";
  displayStatus?: "NOT_STARTED" | "UPCOMING" | "IN_PROGRESS" | "COMPLETED" | "AUTO_SUBMITTED" | "TERMINATED";
  canStart: boolean;
  hasOpenAttempt: boolean;
  exam: {
    id: string;
    title: string;
    description: string;
    instructions: string;
    examType: string;
    startTime: string;
    endTime: string;
    durationMinutes: number;
    status: string;
    isPractice: boolean;
    resultsPublished: boolean;
    totalMarks: number;
    teacherName: string;
    _count: { examQuestions: number };
    attempts: AttemptSummary[];
  };
}

interface StudentProfile {
  fullName: string;
  email: string;
  department: string;
  yearOfStudy: number;
}

interface DashboardSummary {
  assignedCount: number;
  liveCount: number;
  upcomingCount: number;
  completedCount: number;
  reassignedCount: number;
  questionsAttempted: number;
  questionsSolved: number;
  averageScorePct: number | null;
  awaitingPublicationCount: number;
}

interface NotificationItem {
  id: string;
  title: string;
  type?: string;
  message: string;
  link?: string | null;
  isRead: boolean;
  createdAt: string;
  examId?: string | null;
}

function formatCountdown(ms: number) {
  if (ms <= 0) return "00:00:00";
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function pastStatusLabel(exam: Enrollment["exam"], att?: AttemptSummary) {
  if (!att) return "Missed / Not Attempted";
  if (att.status === "TERMINATED_VIOLATION") return "Terminated";
  if (att.status.startsWith("AUTO_SUBMITTED")) return "Auto-Submitted";
  if (exam.resultsPublished) return "Results Published";
  return "Results Pending";
}

export default function StudentDashboardPage() {
  const searchParams = useSearchParams();
  const activeTab = searchParams.get("tab") || "dashboard";

  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const serverSyncRef = useRef<{ serverMs: number; perfMs: number } | null>(null);
  const notifiedExamIdsRef = useRef<Set<string>>(new Set());
  const enrollmentsRef = useRef<Enrollment[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [liveToast, setLiveToast] = useState<{ examId: string; message: string } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    enrollmentsRef.current = enrollments;
  }, [enrollments]);

  const loadingRef = useRef(false);
  const loadData = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const res = await fetch("/api/student/exams", { cache: "no-store" });
      if (!res.ok) return;
      const d = await res.json();
      setEnrollments(d.enrollments ?? []);
      setProfile(d.profile ?? null);
      setSummary(d.summary ?? null);
      setNotifications(d.notifications ?? []);
      if (d.serverTime) {
        const sMs = new Date(d.serverTime).getTime();
        serverSyncRef.current = { serverMs: sMs, perfMs: performance.now() };
        setNowMs(sMs);
      }
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const onFocus = () => loadData();
    const onVis = () => {
      if (document.visibilityState === "visible") loadData();
    };
    const pollId = setInterval(() => {
      if (document.visibilityState === "visible") loadData();
    }, 25000 + Math.random() * 5000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("exam-state-changed", onFocus);
    return () => {
      clearInterval(pollId);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("exam-state-changed", onFocus);
    };
  }, [loadData]);

  // 1-second monotonic ticker for countdowns + automatic scheduled exam activation check
  useEffect(() => {
    const id = setInterval(() => {
      const sync = serverSyncRef.current;
      setNowMs(sync ? sync.serverMs + (performance.now() - sync.perfMs) : Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Recompute bucket transitions locally against server-synced time and verify with server at exact boundary
  const computedEnrollments = useMemo(() => {
    return enrollments.map((e) => {
      const startMs = new Date(e.availableFrom).getTime();
      const endMs = new Date(e.availableUntil).getTime();
      const latest = e.exam.attempts[0];
      const hasOpen = Boolean(latest && !latest.isLocked);
      const canNew =
        (!latest || (latest.isLocked && e.exam.attempts.length < e.maxAttempts)) &&
        (e.exam.isPractice || (nowMs >= startMs && nowMs <= endMs && e.exam.status !== "ENDED" && e.exam.status !== "EVALUATED" && e.exam.status !== "CANCELLED"));

      if (e.bucket === "UPCOMING" && nowMs >= startMs && nowMs <= endMs && e.exam.status !== "CANCELLED") {
        return {
          ...e,
          bucket: "LIVE" as const,
          displayStatus: hasOpen ? "IN_PROGRESS" : "NOT_STARTED",
          canStart: hasOpen || canNew,
        };
      }
      return e;
    });
  }, [enrollments, nowMs]);

  // Trigger server verification when an upcoming exam crosses its start boundary
  useEffect(() => {
    const crossed = enrollments.find(
      (e) =>
        e.bucket === "UPCOMING" &&
        e.exam.status !== "CANCELLED" &&
        nowMs >= new Date(e.availableFrom).getTime() &&
        nowMs <= new Date(e.availableUntil).getTime()
    );
    if (crossed) {
      if (!notifiedExamIdsRef.current.has(crossed.exam.id)) {
        notifiedExamIdsRef.current.add(crossed.exam.id);
        setLiveToast({
          examId: crossed.exam.id,
          message: `Your exam "${crossed.exam.title}" is now available. You can start your exam.`,
        });
        void loadData();
      }
    }
  }, [enrollments, nowMs, loadData]);

  // Socket.IO realtime listener for exam:available, exam:schedule_updated, exam:reassigned, student:exam_updated
  useEffect(() => {
    const rtUrl = getRealtimeUrl();
    const socket = io(rtUrl, { withCredentials: true, transports: ["websocket", "polling"] });

    socket.on("connect", () => {
      enrollmentsRef.current.forEach((e) => socket.emit("exam:join", { examId: e.exam.id }));
    });
    socket.on("exam:available", (payload: { examId: string; title?: string }) => {
      if (!notifiedExamIdsRef.current.has(payload.examId)) {
        notifiedExamIdsRef.current.add(payload.examId);
        setLiveToast({
          examId: payload.examId,
          message: `Your exam${payload.title ? ` "${payload.title}"` : ""} is now available. You can start your exam.`,
        });
      }
      loadData();
    });
    socket.on("exam:schedule_updated", () => loadData());
    socket.on("exam:reassigned", () => loadData());
    socket.on("student:exam_updated", () => loadData());

    return () => {
      socket.disconnect();
    };
  }, [loadData]);

  if (loading) return <p className="text-sm text-muted-foreground">Loading Student Portal...</p>;

  const liveExams = computedEnrollments.filter((e) => e.bucket === "LIVE");
  const upcomingExams = computedEnrollments.filter((e) => e.bucket === "UPCOMING");
  const pastExams = computedEnrollments.filter((e) => e.bucket === "PAST" || e.exam.attempts.some((a) => a.isLocked));
  const publishedResults = computedEnrollments.filter((e) => e.exam.resultsPublished && e.exam.attempts.some((a) => a.isLocked));
  const resumable = liveExams.find((e) => e.hasOpenAttempt);

  return (
    <div className="space-y-6">
      {liveToast && (
        <div
          data-testid="exam-available-banner"
          className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-sm font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            <span>{liveToast.message}</span>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild size="sm">
              <Link href={`/student/exam/${liveToast.examId}/precheck`}>Open Exam</Link>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setLiveToast(null)}>Dismiss</Button>
          </div>
        </div>
      )}

      {/* Mobile Quick Section Tabs (Desktop uses sidebar) */}
      <div className="flex lg:hidden flex-wrap gap-1.5 border-b border-border pb-3">
        {[
          { key: "dashboard", label: "Dashboard" },
          { key: "live", label: `Live Exams (${liveExams.length})` },
          { key: "upcoming", label: `Upcoming (${upcomingExams.length})` },
          { key: "past", label: `Past Tests (${pastExams.length})` },
          { key: "results", label: `My Results (${publishedResults.length})` },
          { key: "performance", label: "My Performance" },
          { key: "notifications", label: `Notifications (${notifications.length})` },
          { key: "profile", label: "Profile & Settings" },
          { key: "help", label: "Help & Support" },
        ].map((t) => (
          <Link
            key={t.key}
            href={t.key === "dashboard" ? "/student" : `/student?tab=${t.key}`}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              activeTab === t.key
                ? "bg-primary text-primary-foreground"
                : "bg-muted/50 text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {/* DASHBOARD */}
      {activeTab === "dashboard" && (
        <div className="space-y-6">
          {profile && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-5">
              <div>
                <h2 className="text-lg font-semibold">Welcome, {profile.fullName}</h2>
                <p className="text-xs text-muted-foreground">
                  {profile.email} {profile.department ? `• ${profile.department} (Year ${profile.yearOfStudy})` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => loadData()} data-testid="student-refresh-btn">
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Refresh
                </Button>
              </div>
              {resumable && (
                <div className="flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5">
                  <div>
                    <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">Continue Exam</div>
                    <div className="text-sm font-medium">{resumable.exam.title}</div>
                  </div>
                  <Button asChild size="sm">
                    <Link href={`/student/exam/${resumable.exam.id}/precheck`}>Resume Now</Link>
                  </Button>
                </div>
              )}
            </div>
          )}

          {summary && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Assigned Exams</div><div className="text-2xl font-bold">{summary.assignedCount}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Live Now</div><div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{liveExams.length}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Upcoming</div><div className="text-2xl font-bold">{upcomingExams.length}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Completed</div><div className="text-2xl font-bold">{summary.completedCount}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Questions Attempted</div><div className="text-2xl font-bold">{summary.questionsAttempted}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Questions Solved</div><div className="text-2xl font-bold">{summary.questionsSolved}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Average Score</div><div className="text-2xl font-bold">{summary.averageScorePct !== null ? `${summary.averageScorePct}%` : "—"}</div></CardContent></Card>
              <Card><CardContent className="pt-4"><div className="text-xs text-muted-foreground">Awaiting Publication / Reassigned</div><div className="text-2xl font-bold">{summary.awaitingPublicationCount} / {summary.reassignedCount}</div></CardContent></Card>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2"><Play className="h-4 w-4 text-emerald-500" /> Live Exams</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {liveExams.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No exams are live right now.</p>
                ) : (
                  liveExams.slice(0, 4).map((e) => (
                    <div key={e.id} className="flex items-center justify-between border border-border rounded-lg p-3 gap-2">
                      <div>
                        <div className="font-medium text-sm flex items-center gap-1.5">
                          {e.exam.title}
                          {e.isReassigned && <Badge variant="secondary" className="text-[10px]">Reassigned</Badge>}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {e.exam.durationMinutes}m • {e.exam._count.examQuestions} Qs • {e.exam.teacherName}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={e.hasOpenAttempt ? "secondary" : "success"}>
                          {e.hasOpenAttempt ? "In Progress" : "Not Started"}
                        </Badge>
                        <Button asChild size="sm" variant="outline"><Link href={`/student/exam/${e.exam.id}`}>Details</Link></Button>
                        <Button asChild size="sm"><Link href={`/student/exam/${e.exam.id}/precheck`}>{e.hasOpenAttempt ? "Continue Exam" : "Start Exam"}</Link></Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-base flex items-center gap-2"><Bell className="h-4 w-4" /> Recent Notifications</CardTitle>
                {notifications.some((n) => !n.isRead) && (
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch("/api/notifications", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ markAll: true }),
                      }).catch(() => {});
                      setNotifications((prev) => prev.map((x) => ({ ...x, isRead: true })));
                      window.dispatchEvent(new Event("notifications-changed"));
                    }}
                    className="text-xs text-primary hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
              </CardHeader>
              <CardContent className="space-y-2">
                {notifications.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No recent notifications.</p>
                ) : (
                  notifications.slice(0, 4).map((n) => (
                    <div
                      key={n.id}
                      onClick={async () => {
                        if (!n.isRead) {
                          await fetch("/api/notifications", {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ notificationId: n.id }),
                          }).catch(() => {});
                          setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
                          window.dispatchEvent(new Event("notifications-changed"));
                        }
                      }}
                      className={`border border-border rounded-lg p-2.5 text-xs cursor-pointer transition-colors hover:bg-muted/40 ${!n.isRead ? "bg-primary/5 border-primary/30" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{n.title}</span>
                        {!n.isRead && <span className="h-2 w-2 rounded-full bg-primary shrink-0" />}
                      </div>
                      <div className="text-muted-foreground mt-0.5">{n.message}</div>
                      <div className="text-[10px] text-muted-foreground/80 mt-1">{new Date(n.createdAt).toLocaleString()}</div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-primary" /> Upcoming Scheduled Exams
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {upcomingExams.length === 0 ? (
                <p className="text-sm text-muted-foreground">No upcoming scheduled exams.</p>
              ) : (
                upcomingExams.map((e) => {
                  const diffMs = new Date(e.availableFrom).getTime() - nowMs;
                  return (
                    <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 border border-border rounded-lg p-3">
                      <div>
                        <div className="font-medium text-sm">{e.exam.title}</div>
                        <div className="text-xs text-muted-foreground">
                          {e.exam.examType} • {e.exam.durationMinutes}m • Starts: {new Date(e.availableFrom).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono bg-muted px-2.5 py-1 rounded inline-flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5" />
                          Starts in {formatCountdown(diffMs)}
                        </span>
                        <Button size="sm" disabled>Start Exam</Button>
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          {pastExams.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-base flex items-center gap-2">
                  <Clock className="h-4 w-4 text-muted-foreground" /> Past / Expired Exams
                </CardTitle>
                <Button asChild size="sm" variant="ghost">
                  <Link href="/student?tab=past">View All</Link>
                </Button>
              </CardHeader>
              <CardContent className="space-y-2">
                {pastExams.slice(0, 3).map((e) => {
                  const att = e.exam.attempts[0];
                  const label = att ? pastStatusLabel(e.exam, att) : e.displayStatus === "EXPIRED" ? "Window Ended" : "Missed";
                  return (
                    <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 border border-border rounded-lg p-2.5 text-xs">
                      <div>
                        <div className="font-medium text-sm">{e.exam.title}</div>
                        <div className="text-muted-foreground">
                          Ended: {new Date(e.availableUntil).toLocaleString()} • {e.exam.durationMinutes}m
                        </div>
                      </div>
                      <Badge variant="outline">{label}</Badge>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* LIVE EXAMS */}
      {activeTab === "live" && (
        <div className="grid md:grid-cols-2 gap-4" data-testid="live-exams-list">
          {liveExams.length === 0 && (
            <Card className="md:col-span-2"><CardContent className="py-8 text-center text-sm text-muted-foreground">No live exams available right now.</CardContent></Card>
          )}
          {liveExams.map((e) => (
            <Card key={e.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">{e.exam.title}</CardTitle>
                  <div className="flex gap-1.5">
                    {e.isReassigned && <Badge variant="secondary">Reassigned</Badge>}
                    {e.exam.isPractice && <Badge variant="secondary">Practice</Badge>}
                    <Badge variant={e.hasOpenAttempt ? "secondary" : "success"}>
                      {e.hasOpenAttempt ? "In Progress" : "Available Now"}
                    </Badge>
                  </div>
                </div>
                <CardDescription>
                  {e.exam.examType} • Teacher: {e.exam.teacherName} • {e.exam.durationMinutes} mins • {e.exam._count.examQuestions} Qs
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="text-xs text-muted-foreground">
                  Window: {new Date(e.availableFrom).toLocaleString()} — {new Date(e.availableUntil).toLocaleString()}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Button asChild size="sm" variant="outline"><Link href={`/student/exam/${e.exam.id}`}>View Details</Link></Button>
                  <Button asChild size="sm" data-testid={`start-exam-${e.exam.id}`}>
                    <Link href={`/student/exam/${e.exam.id}/precheck`}>
                      {e.hasOpenAttempt ? "Continue Exam" : e.exam.isPractice ? "Start Practice" : "Start Exam"}
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* UPCOMING EXAMS */}
      {activeTab === "upcoming" && (
        <div className="grid md:grid-cols-2 gap-4" data-testid="upcoming-exams-list">
          {upcomingExams.length === 0 && (
            <Card className="md:col-span-2"><CardContent className="py-8 text-center text-sm text-muted-foreground">No upcoming scheduled exams.</CardContent></Card>
          )}
          {upcomingExams.map((e) => {
            const diffMs = new Date(e.availableFrom).getTime() - nowMs;
            return (
              <Card key={e.id}>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base">{e.exam.title}</CardTitle>
                    <div className="flex gap-1.5">
                      {e.isReassigned && <Badge variant="secondary">Reassigned</Badge>}
                      <Badge variant="outline">Scheduled</Badge>
                    </div>
                  </div>
                  <CardDescription>
                    Teacher: {e.exam.teacherName} • {e.exam.durationMinutes} mins • {e.exam._count.examQuestions} Qs
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="text-xs text-muted-foreground flex items-center gap-2">
                    <CalendarClock className="h-4 w-4" />
                    <span>Starts: {new Date(e.availableFrom).toLocaleString()}</span>
                  </div>
                  <div className="text-xs font-mono bg-muted px-2.5 py-1.5 rounded inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    <span>Starts in {formatCountdown(diffMs)}</span>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <Button asChild size="sm" variant="outline"><Link href={`/student/exam/${e.exam.id}`}>View Details</Link></Button>
                    <Button size="sm" disabled>Start Exam (Scheduled)</Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* PAST TESTS */}
      {activeTab === "past" && (
        <Card>
          <CardHeader><CardTitle className="text-base">Past Tests</CardTitle></CardHeader>
          <CardContent>
            {pastExams.length === 0 ? (
              <p className="text-sm text-muted-foreground">No past tests recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {pastExams.map((e) => {
                  const att = e.exam.attempts[0];
                  const label = pastStatusLabel(e.exam, att);
                  return (
                    <div key={e.id} className="flex items-center justify-between rounded-lg border border-border p-3 text-sm gap-3 flex-wrap">
                      <div>
                        <div className="font-medium">{e.exam.title}</div>
                        <div className="text-xs text-muted-foreground">
                          {e.exam.examType} • {e.exam.teacherName} • {att?.submittedAt ? `Submitted ${new Date(att.submittedAt).toLocaleString()}` : new Date(e.availableUntil).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant={label === "Terminated" ? "destructive" : "outline"}>
                          {att ? (att.status === "TERMINATED_VIOLATION" || att.status === "AUTO_SUBMITTED_VIOLATIONS" ? "Terminated" : att.status === "AUTO_SUBMITTED_TIMEOUT" ? "Auto-Submitted" : "Completed") : "Missed"}
                        </Badge>
                        {att && !e.exam.resultsPublished && <Badge variant="secondary">Results Pending</Badge>}
                        {att && e.exam.resultsPublished && <Badge variant="success">Results Published</Badge>}
                        <Button size="sm" variant="outline" disabled>
                          {label === "Terminated" ? "Terminated" : "Completed"}
                        </Button>
                        {e.exam.resultsPublished && att?.isLocked && (
                          <Button asChild size="sm" variant="outline"><Link href={`/student/exam/${e.exam.id}/result`}>View Result</Link></Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* MY RESULTS */}
      {activeTab === "results" && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Trophy className="h-4 w-4" /> My Published Results</CardTitle></CardHeader>
          <CardContent>
            {publishedResults.length === 0 ? (
              <p className="text-sm text-muted-foreground">No published results available yet. Scores remain hidden until published by your instructor.</p>
            ) : (
              <div className="space-y-2">
                {publishedResults.map((e) => {
                  const att = e.exam.attempts.find((a) => a.isLocked);
                  return (
                    <div key={e.id} className="flex items-center justify-between rounded-lg border border-border p-3 text-sm">
                      <div>
                        <div className="font-medium">{e.exam.title}</div>
                        <div className="text-xs text-muted-foreground">
                          Score: {att?.totalScore ?? 0} / {e.exam.totalMarks}
                        </div>
                      </div>
                      <Button asChild size="sm"><Link href={`/student/exam/${e.exam.id}/result`}>View Detailed Result</Link></Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* MY PERFORMANCE */}
      {activeTab === "performance" && summary && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><BookOpen className="h-4 w-4" /> Performance Overview</CardTitle></CardHeader>
          <CardContent className="grid sm:grid-cols-3 gap-4 text-sm">
            <div className="rounded-lg border border-border p-4">
              <div className="text-xs text-muted-foreground">Completed Assessments</div>
              <div className="text-2xl font-bold mt-1">{summary.completedCount}</div>
            </div>
            <div className="rounded-lg border border-border p-4">
              <div className="text-xs text-muted-foreground">Questions Attempted / Solved</div>
              <div className="text-2xl font-bold mt-1">{summary.questionsAttempted} / {summary.questionsSolved}</div>
            </div>
            <div className="rounded-lg border border-border p-4">
              <div className="text-xs text-muted-foreground">Published Average</div>
              <div className="text-2xl font-bold mt-1">{summary.averageScorePct !== null ? `${summary.averageScorePct}%` : "Pending"}</div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* NOTIFICATIONS */}
      {activeTab === "notifications" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Notifications</CardTitle>
            {notifications.some((n) => !n.isRead) && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await fetch("/api/notifications", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ markAll: true }),
                  }).catch(() => {});
                  setNotifications((prev) => prev.map((x) => ({ ...x, isRead: true })));
                  window.dispatchEvent(new Event("notifications-changed"));
                }}
              >
                Mark all read
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-2">
            {notifications.length === 0 ? (
              <p className="text-sm text-muted-foreground">You have no notifications.</p>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={async () => {
                    if (!n.isRead) {
                      await fetch("/api/notifications", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ notificationId: n.id }),
                      }).catch(() => {});
                      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
                      window.dispatchEvent(new Event("notifications-changed"));
                    }
                  }}
                  className={`rounded-lg border border-border p-3 text-sm cursor-pointer hover:bg-muted/40 ${!n.isRead ? "bg-primary/5 border-primary/30" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium flex items-center gap-2">
                      {!n.isRead && <span className="h-2 w-2 rounded-full bg-primary shrink-0" />}
                      {n.title}
                    </span>
                    <span className="text-xs text-muted-foreground">{new Date(n.createdAt).toLocaleString()}</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{n.message}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* PROFILE & SETTINGS */}
      {activeTab === "profile" && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><User className="h-4 w-4" /> Profile & Settings</CardTitle></CardHeader>
          <CardContent className="space-y-4 text-sm">
            {profile && (
              <div className="grid sm:grid-cols-2 gap-3">
                <div><div className="text-xs text-muted-foreground">Full Name</div><div className="font-medium">{profile.fullName}</div></div>
                <div><div className="text-xs text-muted-foreground">Email</div><div className="font-medium">{profile.email}</div></div>
                <div><div className="text-xs text-muted-foreground">Department</div><div className="font-medium">{profile.department || "—"}</div></div>
                <div><div className="text-xs text-muted-foreground">Year of Study</div><div className="font-medium">{profile.yearOfStudy}</div></div>
              </div>
            )}
            <div className="pt-3 border-t border-border flex items-center justify-between">
              <div>
                <div className="font-medium">Appearance Theme</div>
                <div className="text-xs text-muted-foreground">Persists across refresh, logout, and browser restart.</div>
              </div>
              <ThemeToggle />
            </div>
            <div className="pt-3 border-t border-border flex items-center justify-between">
              <div>
                <div className="font-medium">Password Management</div>
                <div className="text-xs text-muted-foreground">Update your application password securely.</div>
              </div>
              <Button asChild size="sm" variant="outline"><Link href="/change-password">Change Password</Link></Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* HELP & SUPPORT */}
      {activeTab === "help" && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><HelpCircle className="h-4 w-4" /> Student Help & Exam Guidelines</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p className="flex items-center gap-2 text-foreground font-medium"><AlertCircle className="h-4 w-4" /> Before Starting an Exam</p>
            <ul className="list-disc pl-5 space-y-1 text-xs">
              <li>Complete the System Check (network latency, bandwidth, and webcam verification).</li>
              <li>Keep your camera active throughout proctored exams; if disconnected, use the recovery screen to revalidate.</li>
              <li>Your code autosaves every 5 seconds. Results remain hidden until published by your instructor.</li>
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
