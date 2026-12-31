"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import type { OnMount } from "@monaco-editor/react";

const Editor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="h-full w-full flex items-center justify-center bg-muted/20 text-xs text-muted-foreground">
      Loading code editor...
    </div>
  ),
});
import { io, Socket } from "socket.io-client";
import { formatSourceCode } from "@/lib/code-formatter";
import { preloadBrowserRuntimes, runBrowserSampleCases } from "@/lib/browser-runner";
import type { CanonicalQuestionSpec } from "@/lib/coding-engine/types";
import { assembleExecutionCode } from "@exam/shared";
import { examStartupError } from "@/lib/exam-startup";
import {
  LANGUAGE_LABELS,
  countdownSeconds,
  globalSubmitEligibleAt,
  submitEligibleAt,
  SupportedLanguage,
  ExamSecurityState,
  isSuspendedSecurityState,
  normalizeProctoringConfig,
  evaluateFaceMonitoringState,
  SECURITY_SUSPENSION_REASONS,
  allSecurityChecksPassed,
  type ExecutionDiagnostic,
} from "@exam/shared";
import { assessFrameSequence, shouldEmitProctorEvent } from "@/lib/camera-quality";
import { AlertTriangle, Check, CheckCircle2, Clock, Copy, Flag, Loader2, Lock, Maximize2, Minimize2, Play, RotateCcw, Send, ShieldAlert, Wand2, XCircle } from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { ExamPrepScreen } from "@/components/exam-prep-screen";
import { ThemeToggle } from "@/components/theme-toggle";
import { CodingQuestionView } from "@/components/coding-question-view";
import { getRealtimeUrl } from "@/lib/env";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface ExamQuestionItem {
  id: string;
  sectionId?: string | null;
  type: "CODING" | "MCQ_SINGLE" | "MCQ_MULTI" | "SHORT_ANSWER" | "SQL";
  title: string;
  statement: string;
  contentBlocks?: unknown;
  diagramConfig?: unknown;
  hintConfig?: unknown;
  executionMode?: "FUNCTION" | "STDIO";
  questionSpec?: CanonicalQuestionSpec | null;
  constraints?: string;
  ioFormat?: string;
  difficulty: string;
  topic: string;
  marks: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  allowedLanguages: SupportedLanguage[];
  sqlDialect?: string | null;
  sqlSchema?: string | null;
  sqlSeedData?: string | null;
  checkerMode?: string;
  floatTolerance?: number;
  sqlOrderSensitive?: boolean;
  sampleCases: { id: string; input: string; expectedOutput: string; explanation?: string }[];
  mcqOptions: { id: string; label: string; position: number }[];
  templates: Record<string, { headCode: string; bodyCode: string; tailCode: string }>;
}

interface AnswerState {
  questionId: string;
  code: string;
  language: SupportedLanguage;
  selectedOptionIds: string[];
  textAnswer: string;
  visited: boolean;
  answered: boolean;
  flaggedForReview: boolean;
}

export default function TakeExamPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const examId = params.id;
  const { resolvedTheme } = useTheme();

  const [loading, setLoading] = useState(true);
  const [prepActive, setPrepActive] = useState(false);
  const [prepStatus, setPrepStatus] = useState({ monaco: false, runtimes: false, exam: false, session: false });
  const [prepSkipWaiting, setPrepSkipWaiting] = useState(false);
  const [error, setError] = useState("");
  const [startRetry, setStartRetry] = useState(0);
  const [exam, setExam] = useState<{
    id: string;
    title: string;
    examMode?: "MCQ_ONLY" | "CODING_ONLY" | "MIXED";
    isPractice: boolean;
    maxViolations: number;
    allowedLanguages: SupportedLanguage[];
    proctoringConfig?: {
      disableCopyPaste?: boolean;
      disableWordWrap?: boolean;
      detectPhone?: boolean;
      lockEditorOnBlur?: boolean;
    };
  } | null>(null);
  const [attemptId, setAttemptId] = useState("");
  const [questions, setQuestions] = useState<ExamQuestionItem[]>([]);
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSec, setRemainingSec] = useState(0);
  const [halfTimeRemainingSec, setHalfTimeRemainingSec] = useState(0);
  const [finalSubmitError, setFinalSubmitError] = useState<string | null>(null);
  const [justCompletedQId, setJustCompletedQId] = useState<string | null>(null);
  const [completionToast, setCompletionToast] = useState<string | null>(null);
  const [violations, setViolations] = useState(0);
  const [fullscreenBlocked, setFullscreenBlocked] = useState(false);
  const [editorLockedByFocus, setEditorLockedByFocus] = useState(false);
  const [cameraRecoveryRequired, setCameraRecoveryRequired] = useState(false);
  const [cameraRecovering, setCameraRecovering] = useState(false);
  const [securityState, setSecurityState] = useState<ExamSecurityState>("ACTIVE");
  const [securityReason, setSecurityReason] = useState<string | null>(null);
  const [detectedFaceCount, setDetectedFaceCount] = useState<number>(1);
  const [verifyingResume, setVerifyingResume] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [phoneWarning, setPhoneWarning] = useState<string | null>(null);
  const [violationBanner, setViolationBanner] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [customInputs, setCustomInputs] = useState<Record<string, string>>({});
  const [outputTab, setOutputTab] = useState<"output" | "custom" | "history">("output");
  const [selectedCaseIdx, setSelectedCaseIdx] = useState(0);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const [execStateByQ, setExecStateByQ] = useState<
    Record<string, { running: boolean; mode: "run" | "submit" | null; stage: string | null }>
  >({});
  const [jobOutputByQ, setJobOutputByQ] = useState<Record<string, Record<string, unknown> | null>>({});
  const [submissions, setSubmissions] = useState<
    { id: string; questionId: string; language: string; verdict: string; passedTests: number; totalTests: number; score: number; runtimeMs: number; submissionSeq?: number; submittedAt?: string }[]
  >([]);
  const [confirmFinal, setConfirmFinal] = useState(false);
  const [submittingFinal, setSubmittingFinal] = useState(false);
  const [finalSubmitDone, setFinalSubmitDone] = useState(false);
  const [timeExpiredAutoSubmitted, setTimeExpiredAutoSubmitted] = useState(false);
  const [batteryLowMsg, setBatteryLowMsg] = useState<string | null>(null);
  const batteryAlertedRef = useRef(false);
  const [examLanguage, setExamLanguage] = useState<SupportedLanguage>("python");
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "error">("saved");
  const [netStatus, setNetStatus] = useState<{
    state: "online" | "slow" | "offline" | "reconnecting";
    latencyMs: number | null;
    downlinkMbps: number | null;
    lastSyncAt: number | null;
  }>({ state: "online", latencyMs: null, downlinkMbps: null, lastSyncAt: null });
  const [pendingLangSwitch, setPendingLangSwitch] = useState<{
    questionId: string;
    targetLang: SupportedLanguage;
  } | null>(null);

  // Resizable layout state (persisted in localStorage)
  const [leftPct, setLeftPct] = useState(42);
  const [editorPct, setEditorPct] = useState(65);
  const [layoutMode, setLayoutMode] = useState<"normal" | "editor_expanded" | "output_expanded">("normal");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rightPaneRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const browserRunsRef = useRef<Record<string, AbortController>>({});
  const timeoutRequestRef = useRef(false);
  const timeoutRetryAtRef = useRef(0);
  const [deadlineReached, setDeadlineReached] = useState(false);
  const [timeoutMessage, setTimeoutMessage] = useState("Submitting your saved answers…");
  const activeJobByQRef = useRef<Record<string, string | null>>({});
  const submitRequestByQRef = useRef<Record<string, { id: string; code: string; language: string }>>({});
  const expiresAtRef = useRef<number>(0);
  const eligibleSubmitAtRef = useRef<number>(0);
  const clockOffsetRef = useRef<number>(0);
  const serverSyncRef = useRef<{ serverMs: number; perfMs: number } | null>(null);
  const lastEventMapRef = useRef<Map<string, number>>(new Map());
  const isUnfocusedRef = useRef(false);
  const blurVerifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overMaxFacesStreakRef = useRef(0);
  const securityStateRef = useRef<ExamSecurityState>(securityState);
  securityStateRef.current = securityState;
  const answersRef = useRef(answers);
  answersRef.current = answers;

  const currentQ = questions[currentIdx];
  const customInput = currentQ ? customInputs[currentQ.id] ?? "" : "";
  const setCustomInput = (value: string) => {
    if (currentQ) setCustomInputs(prev => ({ ...prev, [currentQ.id]: value.replace(/\r\n?/g, "\n") }));
  };
  const currentAns = currentQ ? answers[currentQ.id] : undefined;

  // Load saved layout
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`exam-layout-${examId}`);
      if (saved) {
        const p = JSON.parse(saved);
        if (typeof p.leftPct === "number") setLeftPct(p.leftPct);
        if (typeof p.editorPct === "number") setEditorPct(p.editorPct);
      }
    } catch {
      // Ignore storage errors
    }
  }, [examId]);

  const persistLayout = useCallback(
    (nextLeft: number, nextEditor: number) => {
      try {
        localStorage.setItem(`exam-layout-${examId}`, JSON.stringify({ leftPct: nextLeft, editorPct: nextEditor }));
      } catch {
        // Ignore storage errors
      }
    },
    [examId]
  );

  function resetLayout() {
    setLeftPct(42);
    setEditorPct(65);
    setLayoutMode("normal");
    persistLayout(42, 65);
  }

  function startHorizontalDrag(e: React.MouseEvent) {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const pct = Math.min(70, Math.max(25, ((ev.clientX - rect.left) / rect.width) * 100));
      setLeftPct(Math.round(pct * 10) / 10);
      persistLayout(pct, editorPct);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function startVerticalDrag(e: React.MouseEvent) {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      if (!rightPaneRef.current) return;
      const rect = rightPaneRef.current.getBoundingClientRect();
      const pct = Math.min(85, Math.max(25, ((ev.clientY - rect.top) / rect.height) * 100));
      setEditorPct(Math.round(pct * 10) / 10);
      persistLayout(leftPct, pct);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  const logViolation = useCallback(
    async (eventType: string, metadata?: Record<string, unknown>) => {
      if (!attemptId || exam?.isPractice) return;
      if (!shouldEmitProctorEvent(lastEventMapRef.current, eventType)) return;
      try {
        const res = await fetch(`/api/student/attempts/${attemptId}/proctor`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ eventType, metadata }),
        });
        if (res.ok) {
          const data = await res.json();
          setViolations(data.violationCount);
          const labels: Record<string, string> = {
            tab_switch: "Tab switch detected — stay on the exam tab.",
            focus_loss: "Window focus lost — editing is paused until you return.",
            fullscreen_exit: "Fullscreen exited — re-enter fullscreen to continue.",
            copy_paste: "Clipboard / drag-and-drop actions are disabled during this exam.",
            devtools_attempt: "Developer tools shortcuts are disabled during this exam.",
          };
          if (labels[eventType]) setViolationBanner(labels[eventType]);
          if (data.terminated) {
            setEditorLockedByFocus(true);
            if (document.fullscreenElement) {
              await document.exitFullscreen().catch(() => {});
            }
            router.push(`/student/exam/${examId}/terminated`);
            return;
          }
          if (data.autoSubmitted) {
            router.push("/student");
          }
        }
      } catch {
        // Ignore network failure during violation log
      }
    },
    [attemptId, exam?.isPractice, router]
  );

  // Initialize attempt (with optional pre-attempt preparation window on first entry)
  useEffect(() => {
    const controller = new AbortController();
    let requestTimer: number | undefined;
    let cancelled = false;
    async function init() {
      setLoading(true);
      setError("");
      let shouldPrep = false;
      try {
        const hasPrepParam = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("prep") === "1";
        const alreadyPrepped = typeof window !== "undefined" && window.sessionStorage.getItem(`ef_prep_${examId}`) === "1";
        shouldPrep = hasPrepParam && !alreadyPrepped;
      } catch {
        shouldPrep = false;
      }
      setPrepActive(shouldPrep);

      // Always preload Monaco + browser compiler runtimes in parallel
      const monacoPromise = import("@monaco-editor/react")
        .then(() => { if (!cancelled) setPrepStatus((s) => ({ ...s, monaco: true })); })
        .catch(() => { if (!cancelled) setPrepStatus((s) => ({ ...s, monaco: true })); });
      const runtimePromise = preloadBrowserRuntimes(["python", "cpp", "c", "java"])
        .then(() => { if (!cancelled) setPrepStatus((s) => ({ ...s, runtimes: true })); })
        .catch(() => { if (!cancelled) setPrepStatus((s) => ({ ...s, runtimes: true })); });

      if (shouldPrep) {
        // Mandatory 30-second motivational preparation screen while preloading Monaco
        // and compiler runtimes in parallel BEFORE starting the official attempt clock.
        const minPrepDisplay = new Promise((r) => setTimeout(r, 30_000));
        await Promise.all([
          minPrepDisplay,
          monacoPromise,
          Promise.race([runtimePromise, new Promise((r) => setTimeout(r, 25_000))]),
        ]);
        if (cancelled) return;
        try { window.sessionStorage.setItem(`ef_prep_${examId}`, "1"); } catch {}
      }

      try {
        requestTimer = window.setTimeout(() => controller.abort(), 30_000);
        const res = await fetch(`/api/student/exams/${examId}/start`, {
          signal: controller.signal,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            deviceFingerprint: `${navigator.platform}:${screen.width}x${screen.height}`,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          if (data.status === "TERMINATED_VIOLATION") {
            router.push(`/student/exam/${examId}/terminated`);
            return;
          }
          if (data.expired || data.status === "AUTO_SUBMITTED_TIMEOUT") {
            setTimeExpiredAutoSubmitted(true);
            setLoading(false);
            setTimeout(() => router.push("/student"), 2500);
            return;
          }
          setError(typeof data.error === "string" ? data.error : `Unable to start exam (HTTP ${res.status}).`);
          setLoading(false);
          return;
        }

        // Do not start UI timers or autosaves until the response is complete and safe to render.
        const startupError = examStartupError(data);
        if (startupError) throw new Error(startupError);
        setExam(data.exam);
        setViolations(data.attempt.violationCount || 0);
        if (typeof data.attempt.detectedFaceCount === "number") {
          setDetectedFaceCount(data.attempt.detectedFaceCount);
        }
        if (!data.exam.isPractice && data.attempt.securityState && isSuspendedSecurityState(data.attempt.securityState)) {
          setSecurityState(data.attempt.securityState as ExamSecurityState);
          setSecurityReason(
            data.attempt.securityReason ||
              SECURITY_SUSPENSION_REASONS[data.attempt.securityState] ||
              "Security verification is required."
          );
          if (data.attempt.securityState === "SUSPENDED_CAMERA") setCameraRecoveryRequired(true);
          if (data.attempt.securityState === "SUSPENDED_FULLSCREEN") setFullscreenBlocked(true);
          if (data.attempt.securityState === "SUSPENDED_TAB_SWITCH" || data.attempt.securityState === "SUSPENDED_WINDOW_BLUR") {
            setEditorLockedByFocus(true);
          }
        }
        if (
          !data.exam.isPractice &&
          (data.attempt.cameraState === "CAMERA_INVALID" || data.attempt.cameraState === "CAMERA_RECOVERING")
        ) {
          setCameraRecoveryRequired(true);
          setSecurityState("SUSPENDED_CAMERA");
          setSecurityReason("Your camera was interrupted.");
          setCameraError(
            data.attempt.cameraInvalidReason ||
              "Camera validation failed previously. Reactivate and validate your camera to continue."
          );
        }
        setQuestions(data.questions);
        setSubmissions(data.submissions || []);

        clockOffsetRef.current = data.serverTime - Date.now();
        serverSyncRef.current = { serverMs: data.serverTime, perfMs: performance.now() };
        const authoritativeEndMs =
          !data.exam.isPractice && data.exam.endTime
            ? new Date(data.exam.endTime).getTime()
            : new Date(data.attempt.expiresAt).getTime();
        expiresAtRef.current = authoritativeEndMs;
        const eligibleMs = data.attempt.eligibleSubmitAt
          ? new Date(data.attempt.eligibleSubmitAt).getTime()
          : !data.exam.isPractice && data.exam.startTime && data.exam.endTime
          ? globalSubmitEligibleAt(new Date(data.exam.startTime).getTime(), new Date(data.exam.endTime).getTime())
          : submitEligibleAt(new Date(data.attempt.startedAt).getTime(), data.exam.durationMinutes);
        eligibleSubmitAtRef.current = data.exam.isPractice ? 0 : eligibleMs;
        setRemainingSec(countdownSeconds(expiresAtRef.current, data.serverTime));
        setHalfTimeRemainingSec(
          data.exam.isPractice ? 0 : countdownSeconds(eligibleMs, data.serverTime)
        );
        // Skip the 30s preparation wait on very short remaining exam windows (< 60s)
        if (countdownSeconds(expiresAtRef.current, data.serverTime) < 60) {
          setPrepSkipWaiting(true);
        }

        let storedSessionLang: SupportedLanguage | null = null;
        try {
          storedSessionLang = window.sessionStorage.getItem(`examforge_lang_${data.attempt.id}`) as SupportedLanguage | null;
        } catch { /* Browser privacy/storage restrictions must not prevent exam startup. */ }
        const initialExamLang = (data.attempt.selectedLanguage ||
          storedSessionLang ||
          data.exam.allowedLanguages?.[0] ||
          data.questions[0]?.allowedLanguages?.[0] ||
          "python") as SupportedLanguage;
        setExamLanguage(initialExamLang);

        const map: Record<string, AnswerState> = {};
        for (const q of data.questions as ExamQuestionItem[]) {
          const saved = (data.answers as AnswerState[]).find((a) => a.questionId === q.id);
          const allowed = q.allowedLanguages.length > 0 ? q.allowedLanguages : data.exam.allowedLanguages || ["python"];
          const effectiveLang = (
            saved?.code && saved.code.trim().length > 0 && saved.language
              ? saved.language
              : allowed.includes(initialExamLang)
              ? initialExamLang
              : allowed[0] || "python"
          ) as SupportedLanguage;
          const defaultCode = saved?.code ?? q.templates[effectiveLang]?.bodyCode ?? "";
          map[q.id] = {
            questionId: q.id,
            code: defaultCode,
            language: effectiveLang,
            selectedOptionIds: saved?.selectedOptionIds ?? [],
            textAnswer: saved?.textAnswer ?? "",
            visited: saved?.visited ?? false,
            answered: saved?.answered ?? false,
            flaggedForReview: saved?.flaggedForReview ?? false,
          };
        }
        setCurrentIdx(0);
        setAnswers(map);
        setPrepStatus((s) => ({ ...s, exam: true, session: true }));
        setPrepActive(false);
        preloadBrowserRuntimes(["python", "cpp", "c", "java"]).catch(() => {});
        setAttemptId(data.attempt.id);
        setLoading(false);
        // Never poll internal evaluation jobs from the student browser.
        // Background evaluation remains completely invisible to students during the exam.
      } catch (e) {
        if (cancelled) return;
        setError(controller.signal.aborted
          ? "The server is taking too long to respond. Retry to resume your existing attempt."
          : e instanceof Error ? e.message : "Failed to load exam. Please retry.");
        setLoading(false);
      } finally {
        window.clearTimeout(requestTimer);
      }
    }
    void init();
    return () => { cancelled = true; window.clearTimeout(requestTimer); controller.abort(); };
  }, [examId, startRetry, router]);

  // One request updates connectivity and the server clock. Countdown ticks locally.
  useEffect(() => {
    let active = true;
    let probing = false;
    const controller = new AbortController();
    async function probe() {
      if (!active || probing) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        if (active) setNetStatus((prev) => ({ ...prev, state: "offline" }));
        return;
      }
      probing = true;
      const t0 = performance.now();
      try {
        const res = await fetch("/api/time", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) });
        const ms = Math.round(performance.now() - t0);
        const conn = (navigator as unknown as { connection?: { downlink?: number } }).connection;
        const estMbps = typeof conn?.downlink === "number" ? conn.downlink : null;
        if (active && res.ok) {
          const data = await res.json();
          if (!active) return;
          if (typeof data?.ts === "number" && Number.isFinite(data.ts)) {
            const serverNow = data.ts + ms / 2;
            clockOffsetRef.current = serverNow - Date.now();
            serverSyncRef.current = { serverMs: serverNow, perfMs: performance.now() };
          }
          setNetStatus({
            state: ms > 800 ? "slow" : "online",
            latencyMs: ms,
            downlinkMbps: estMbps,
            lastSyncAt: Date.now(),
          });
        } else if (active) {
          setNetStatus((prev) => ({ ...prev, state: "reconnecting" }));
        }
      } catch {
        if (active) setNetStatus((prev) => ({ ...prev, state: navigator.onLine ? "reconnecting" : "offline" }));
      } finally {
        probing = false;
      }
    }
    void probe();
    const id = setInterval(probe, 20000 + Math.random() * 5000);
    const onOffline = () => active && setNetStatus((prev) => ({ ...prev, state: "offline" }));
    const onOnline = () => {
      if (active) setNetStatus((prev) => ({ ...prev, state: "reconnecting" }));
      probe();
    };
    const onVisible = () => { if (document.visibilityState === "visible") void probe(); };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      controller.abort();
      clearInterval(id);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [attemptId]);

  // Battery monitoring (<5% alert) active only during an active exam
  useEffect(() => {
    if (!attemptId || timeExpiredAutoSubmitted || finalSubmitDone) return;
    let active = true;
    let batteryObj: {
      level: number;
      charging: boolean;
      addEventListener: (ev: string, fn: () => void) => void;
      removeEventListener: (ev: string, fn: () => void) => void;
    } | null = null;

    const handleBatteryReading = async (pct: number, charging = false) => {
      if (!active) return;
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      if (clamped < 5) {
        setBatteryLowMsg("Battery Low! Your device battery is below 5%. Please connect your charger immediately.");
        if (!batteryAlertedRef.current) {
          batteryAlertedRef.current = true;
          await fetch(`/api/student/attempts/${attemptId}/battery-status`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ batteryLevel: clamped, charging }),
          }).catch(() => {});
        }
      } else {
        setBatteryLowMsg(null);
        if (batteryAlertedRef.current) {
          batteryAlertedRef.current = false;
          await fetch(`/api/student/attempts/${attemptId}/battery-status`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ batteryLevel: clamped, charging }),
          }).catch(() => {});
        }
      }
    };

    (window as unknown as Record<string, unknown>).__examBatterySimulate = (pct: number, charging = false) =>
      handleBatteryReading(pct, charging);

    const onBatteryChange = () => {
      if (batteryObj) {
        void handleBatteryReading(batteryObj.level * 100, batteryObj.charging);
      }
    };

    const navAny = navigator as unknown as { getBattery?: () => Promise<typeof batteryObj> };
    if (typeof navigator !== "undefined" && typeof navAny.getBattery === "function") {
      navAny
        .getBattery()
        .then((bat) => {
          if (!active || !bat) return;
          batteryObj = bat;
          void handleBatteryReading(bat.level * 100, bat.charging);
          bat.addEventListener("levelchange", onBatteryChange);
          bat.addEventListener("chargingchange", onBatteryChange);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      delete (window as unknown as Record<string, unknown>).__examBatterySimulate;
      if (batteryObj) {
        batteryObj.removeEventListener("levelchange", onBatteryChange);
        batteryObj.removeEventListener("chargingchange", onBatteryChange);
      }
    };
  }, [attemptId, timeExpiredAutoSubmitted, finalSubmitDone]);

  // Server-synced monotonic countdown timer; the shared network probe resyncs it.
  useEffect(() => {
    if (!attemptId || finalSubmitDone || timeExpiredAutoSubmitted) return;
    const tick = () => {
      const sync = serverSyncRef.current;
      const serverNow = sync
        ? sync.serverMs + (performance.now() - sync.perfMs)
        : Date.now() + clockOffsetRef.current;
      const diff = countdownSeconds(expiresAtRef.current, serverNow);
      const halfDiff = eligibleSubmitAtRef.current
        ? countdownSeconds(eligibleSubmitAtRef.current, serverNow)
        : 0;
      setRemainingSec(diff);
      setHalfTimeRemainingSec(halfDiff);
      setDeadlineReached(diff === 0);
      if (diff === 0 && !timeoutRequestRef.current && Date.now() >= timeoutRetryAtRef.current) {
        timeoutRequestRef.current = true;
        Object.values(browserRunsRef.current).forEach(ctrl => ctrl.abort());
        setTimeoutMessage("Submitting your saved answers…");
        fetch(`/api/student/attempts/${attemptId}/final-submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "TIMEOUT" }),
          signal: AbortSignal.timeout(15000),
        }).then(async res => {
          if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            if (typeof d.serverTime === "number") {
              serverSyncRef.current = { serverMs: d.serverTime, perfMs: performance.now() };
              if (d.expiresAt) expiresAtRef.current = new Date(d.expiresAt).getTime();
            }
            throw new Error(d.error || "Unable to confirm submission.");
          }
          setTimeExpiredAutoSubmitted(true);
          clearInterval(interval);
          setTimeout(() => router.push("/student"), 2500);
        }).catch(() => {
          setTimeoutMessage("Waiting for the server to confirm submission. Reconnecting automatically…");
          timeoutRetryAtRef.current = Date.now() + 5000;
          timeoutRequestRef.current = false;
        });
      }
    };
    const interval = setInterval(tick, 1000);
    tick();
    return () => { clearInterval(interval); };
  }, [attemptId, router, finalSubmitDone, timeExpiredAutoSubmitted]);

  const questionIndexRef = useRef(currentIdx);
  useEffect(() => { questionIndexRef.current = currentIdx; }, [currentIdx]);

  // Socket.IO realtime connection
  useEffect(() => {
    if (!attemptId || !exam) return;
    const rtUrl = getRealtimeUrl();
    const s = io(rtUrl, {
      withCredentials: true,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 15000,
      reconnectionAttempts: 8,
      timeout: 10000,
    });
    socketRef.current = s;

    s.on("connect", () => {
      s.emit("exam:join", { examId: exam.id, attemptId });
    });

    s.on("job:result", (payload) => {
      const targetQId = typeof payload?.questionId === "string" ? payload.questionId : null;
      if (!targetQId) return;
      // Ignore late events for older jobs, or events that arrive before the POST
      // has returned its job ID. The polling path retrieves the latter result.
      if (!payload?.jobId || activeJobByQRef.current[targetQId] !== String(payload.jobId)) return;
      activeJobByQRef.current[targetQId] = null;
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: { running: false, mode: null, stage: "Completed" },
      }));
      setJobOutputByQ((prev) => ({ ...prev, [targetQId]: payload }));
      if (payload.type === "SUBMIT" && payload.submissionId) {
        setSubmissions((prev) =>
          prev.some((x) => x.id === payload.submissionId)
            ? prev.map(x => x.id === payload.submissionId ? { ...x, ...payload, id: payload.submissionId } : x)
            : [{ ...payload, id: payload.submissionId }, ...prev]
        );
      }
    });

    s.on("exam:announcement", (data: { message: string }) => setAnnouncement(data.message));
    s.on("admin:warn", (data: { message: string }) => setWarningMsg(data.message));
    s.on("admin:extend_time", (data: { expiresAt: string }) => {
      expiresAtRef.current = new Date(data.expiresAt).getTime();
    });
    s.on("admin:force_end", (data?: { reason?: string }) => {
      if (data?.reason === "TERMINATED_VIOLATION") {
        router.push(`/student/exam/${examId}/terminated`);
      } else {
        router.push("/student");
      }
    });
    s.on("attempt:finalized", (data?: { reason?: string }) => {
      if (data?.reason === "TIMEOUT") {
        setTimeExpiredAutoSubmitted(true);
        setTimeout(() => router.push("/student"), 2500);
      } else {
        setFinalSubmitDone(true);
        setConfirmFinal(true);
        setTimeout(() => router.push("/student"), 2000);
      }
    });

    const hb = setInterval(() => {
      const answeredCount = Object.values(answersRef.current).filter((a) => a.answered).length;
      s.volatile.emit("student:heartbeat", {
        examId: exam.id,
        attemptId,
        currentQuestionIndex: questionIndexRef.current,
        answeredCount,
      });
    }, 10_000);

    return () => {
      clearInterval(hb);
      s.disconnect();
    };
  }, [attemptId, exam, examId, router]);

  // Autosave every 5 seconds
  const saveAnswer = useCallback(
    async (qId: string, state: AnswerState, timeDelta = 0) => {
      if (!attemptId || timeExpiredAutoSubmitted) return;
      setSaveStatus("saving");
      try {
        const res = await fetch(`/api/student/attempts/${attemptId}/autosave`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            questionId: qId,
            code: state.code,
            language: state.language,
            selectedOptionIds: state.selectedOptionIds,
            textAnswer: state.textAnswer,
            visited: true,
            answered: state.answered,
            flaggedForReview: state.flaggedForReview,
            timeSpentDeltaSec: timeDelta,
          }),
        });
        if (res.ok) {
          setSaveStatus("saved");
          return;
        }
        const d = await res.json().catch(() => ({}));
        if (res.status === 409 && d?.expired) {
          setTimeExpiredAutoSubmitted(true);
          setSaveStatus("saved");
          return;
        }
        setSaveStatus("error");
      } catch {
        setSaveStatus("error");
      }
    },
    [attemptId, timeExpiredAutoSubmitted]
  );

  const navigateToQuestion = useCallback(
    (nextIdx: number) => {
      if (currentQ && answersRef.current[currentQ.id]) {
        void saveAnswer(currentQ.id, answersRef.current[currentQ.id], 0);
      }
      setCurrentIdx(nextIdx);
    },
    [currentQ, saveAnswer]
  );

  useEffect(() => {
    if (!attemptId || !currentQ) return;
    let t: ReturnType<typeof setInterval> | undefined;
    const start = setTimeout(() => {
      t = setInterval(() => {
        if (isSuspendedSecurityState(securityStateRef.current)) return;
        const st = answersRef.current[currentQ.id];
        if (st) saveAnswer(currentQ.id, st, 5);
      }, 5000);
    }, Math.random() * 1000);
    return () => { clearTimeout(start); if (t) clearInterval(t); };
  }, [attemptId, currentQ, saveAnswer]);

  const suspendExam = useCallback(
    async (nextState: ExamSecurityState, reason?: string) => {
      if (!attemptId || exam?.isPractice) return;
      const resolvedReason = reason || SECURITY_SUSPENSION_REASONS[nextState] || "Security verification is required.";
      setSecurityState(nextState);
      setSecurityReason(resolvedReason);
      setResumeError(null);
      if (nextState === "SUSPENDED_CAMERA") setCameraRecoveryRequired(true);
      if (nextState === "SUSPENDED_FULLSCREEN") setFullscreenBlocked(true);
      if (nextState === "SUSPENDED_TAB_SWITCH" || nextState === "SUSPENDED_WINDOW_BLUR") {
        setEditorLockedByFocus(true);
      }
      await fetch(`/api/student/attempts/${attemptId}/security-state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ securityState: nextState, reason: resolvedReason, detectedFaceCount }),
      }).catch(() => {});
    },
    [attemptId, exam?.isPractice, detectedFaceCount]
  );

  const updateCameraStatus = useCallback(
    async (cameraStatus: "Active" | "Disconnected" | "Recovery in progress" | "Validation failed" | "Recovered", reason?: string) => {
      if (!attemptId || exam?.isPractice) return;
      await fetch(`/api/student/attempts/${attemptId}/camera-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cameraStatus, reason, detectedFaceCount }),
      }).catch(() => {});
    },
    [attemptId, exam?.isPractice, detectedFaceCount]
  );

  const reactivateCamera = useCallback(async () => {
    setCameraRecovering(true);
    setCameraError(null);
    await updateCameraStatus("Recovery in progress");
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== "live") {
        setCameraError("Camera track inactive.");
        await updateCameraStatus("Validation failed", "track_inactive");
        setCameraRecovering(false);
        return;
      }
      streamRef.current = stream;
      const vid = videoRef.current;
      if (vid) {
        vid.srcObject = stream;
        await vid.play().catch(() => {});
      }
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 48;
      const ctx = canvas.getContext("2d");
      const frames: Uint8ClampedArray[] = [];
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 350));
        if (vid && ctx && vid.videoWidth > 0 && vid.videoHeight > 0) {
          ctx.drawImage(vid, 0, 0, 64, 48);
          frames.push(ctx.getImageData(0, 0, 64, 48).data);
        }
      }
      const check = assessFrameSequence(frames);
      if (!check.passed) {
        setCameraError(check.reason || "Camera validation failed.");
        await updateCameraStatus("Validation failed", check.reason || "invalid_frames");
        setCameraRecovering(false);
        return false;
      }
      track.onended = () => {
        setCameraError("Camera disconnected during exam.");
        setCameraRecoveryRequired(true);
        updateCameraStatus("Disconnected", "track_ended");
        suspendExam("SUSPENDED_CAMERA", "Your camera was interrupted.");
        logViolation("camera_disconnected");
      };
      setCameraRecoveryRequired(false);
      await updateCameraStatus("Recovered");
      return true;
    } catch {
      setCameraError("Camera permission required to continue exam.");
      await updateCameraStatus("Validation failed", "permission_denied");
      return false;
    } finally {
      setCameraRecovering(false);
    }
  }, [logViolation, updateCameraStatus, suspendExam]);

  const verifyAndResume = useCallback(async () => {
    if (!attemptId || !exam) return;
    setVerifyingResume(true);
    setResumeError(null);
    const cfg = normalizeProctoringConfig(exam.proctoringConfig);
    try {
      if (cfg.requireFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.().catch(() => {});
      }
      let camOk = !cameraRecoveryRequired;
      const track = streamRef.current?.getVideoTracks()[0];
      if (!exam.isPractice && (!track || track.readyState !== "live" || !track.enabled || cameraRecoveryRequired)) {
        camOk = Boolean(await reactivateCamera());
      }
      const liveTrack = streamRef.current?.getVideoTracks()[0];
      const checks = {
        tabVisible: !document.hidden,
        windowFocused: document.hasFocus(),
        fullscreenOk: !cfg.requireFullscreen || Boolean(document.fullscreenElement),
        cameraActive: exam.isPractice || Boolean(liveTrack && liveTrack.readyState === "live" && liveTrack.enabled),
        cameraUsable: exam.isPractice || camOk,
        faceCountOk: exam.isPractice || evaluateFaceMonitoringState(detectedFaceCount).validSingleStudentState,
      };
      if (!allSecurityChecksPassed(checks)) {
        const missing: string[] = [];
        if (!checks.tabVisible) missing.push("exam tab visible");
        if (!checks.windowFocused) missing.push("browser window focused");
        if (!checks.fullscreenOk) missing.push("fullscreen mode");
        if (!checks.cameraActive || !checks.cameraUsable) missing.push("active usable camera");
        if (!checks.faceCountOk) missing.push("exactly 1 face visible (multiple faces not permitted)");
        setResumeError(`Verification incomplete: please ensure ${missing.join(", ")}.`);
        return;
      }
      const res = await fetch(`/api/student/attempts/${attemptId}/security-state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ securityState: "ACTIVE", detectedFaceCount, checks }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setResumeError(d.error || "Server rejected resume verification.");
        return;
      }
      setSecurityState("ACTIVE");
      setSecurityReason(null);
      setEditorLockedByFocus(false);
      setFullscreenBlocked(false);
      setCameraRecoveryRequired(false);
    } finally {
      setVerifyingResume(false);
    }
  }, [attemptId, exam, cameraRecoveryRequired, reactivateCamera, detectedFaceCount]);

  // On-device camera monitoring + COCO-SSD phone/person detection
  useEffect(() => {
    if (!attemptId || !exam || exam.isPractice) return;
    let active = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    let detectionInFlight = false;
    let model: { detect: (el: HTMLVideoElement) => Promise<{ class: string; score: number }[]> } | null = null;
    const recentFrames: Uint8ClampedArray[] = [];

    const processDetections = (preds: { class: string; score: number }[]) => {
      const phones = preds.filter((p) => p.class === "cell phone" && p.score >= 0.5);
      const persons = preds.filter((p) => p.class === "person" && p.score >= 0.5);
      setDetectedFaceCount(persons.length);
      if (phones.length > 0) {
        const conf = Math.round(phones[0].score * 100) / 100;
        setPhoneWarning(`Possible mobile phone detected in camera frame (confidence ${Math.round(conf * 100)}%).`);
        logViolation("phone_detected", { confidence: conf, source: "on_device_ai" });
      }
      const faceEval = evaluateFaceMonitoringState(persons.length);
      if (persons.length === 0) {
        overMaxFacesStreakRef.current = 0;
        logViolation("face_not_found", { count: 0, source: "on_device_ai" });
      } else if (faceEval.validSingleStudentState) {
        overMaxFacesStreakRef.current = 0;
      } else {
        // Multiple faces (> 1) are NOT accepted as a valid single-student monitoring state.
        overMaxFacesStreakRef.current += 1;
        // TODO(next-update): Strict single-face enforcement deferred:
        // - Automatic warning when multiple faces are detected
        // - Automatic exam termination for multiple faces
        // - Strict continuous single-face verification & configurable thresholds
        // - Advanced identity verification
      }
    };

    (window as unknown as Record<string, unknown>).__examProctorSimulate = processDetections;

    async function startCam() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setCameraError("Camera API unavailable");
          setCameraRecoveryRequired(true);
          updateCameraStatus("Disconnected", "api_unavailable");
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        stream.getVideoTracks().forEach((track) => {
          track.onended = () => {
            setCameraError("Camera disconnected during exam");
            setCameraRecoveryRequired(true);
            updateCameraStatus("Disconnected", "track_ended");
            suspendExam("SUSPENDED_CAMERA", "Your camera was interrupted.");
            logViolation("camera_disconnected");
          };
          track.onmute = () => {
            setCameraError("Camera feed muted/interrupted");
            setCameraRecoveryRequired(true);
            updateCameraStatus("Disconnected", "track_muted");
            suspendExam("SUSPENDED_CAMERA", "Your camera was interrupted.");
          };
        });

        try {
          await import("@tensorflow/tfjs");
          const coco = await import("@tensorflow-models/coco-ssd");
          model = await coco.load();
        } catch {
          // Model load fallback: keep camera stream active without crashing
        }

        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");

        timer = setInterval(async () => {
          if (!active || !videoRef.current) return;
          const track = streamRef.current?.getVideoTracks()[0];
          if (!track || track.readyState !== "live" || !track.enabled) {
            setCameraError("Camera track stopped or disabled");
            setCameraRecoveryRequired(true);
            updateCameraStatus("Disconnected", "track_inactive");
            suspendExam("SUSPENDED_CAMERA", "Your camera was interrupted.");
            return;
          }
          if (ctx && videoRef.current.readyState >= 2 && !videoRef.current.paused && videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0) {
            ctx.drawImage(videoRef.current, 0, 0, 64, 48);
            recentFrames.push(ctx.getImageData(0, 0, 64, 48).data);
            if (recentFrames.length > 5) recentFrames.shift();
            if (recentFrames.length >= 5) {
              const q = assessFrameSequence(recentFrames);
              if (!q.passed) {
                setCameraError(q.reason || "Camera quality invalid");
                setCameraRecoveryRequired(true);
                updateCameraStatus("Validation failed", q.reason || "black_or_frozen");
                suspendExam("SUSPENDED_CAMERA", "Your camera was interrupted.");
                return;
              }
            }
          }
          if (model && videoRef.current.readyState >= 2 && !detectionInFlight) {
            detectionInFlight = true;
            try {
              const preds = await model.detect(videoRef.current).catch(() => []);
              if (active) processDetections(preds);
            } finally {
              detectionInFlight = false;
            }
          }
        }, 5300);
      } catch {
        setCameraError("Camera permission denied or unavailable");
        setCameraRecoveryRequired(true);
        updateCameraStatus("Disconnected", "permission_denied");
        suspendExam("SUSPENDED_CAMERA", "Your camera was interrupted.");
        logViolation("camera_disconnected", { reason: "permission_denied" });
      }
    }

    startCam();
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      delete (window as unknown as Record<string, unknown>).__examProctorSimulate;
    };
  }, [attemptId, exam, logViolation, updateCameraStatus, suspendExam]);

  // Proctoring & Central Security State Machine listeners
  useEffect(() => {
    if (!attemptId || !exam || exam.isPractice) return;
    const cfg = normalizeProctoringConfig(exam.proctoringConfig);
    const disableCopyPaste = cfg.disableCopyPaste;
    const lockOnBlur = cfg.lockOnBlur;

    const onFsChange = () => {
      if (!document.fullscreenElement && cfg.requireFullscreen) {
        setFullscreenBlocked(true);
        suspendExam("SUSPENDED_FULLSCREEN", "Fullscreen was exited.");
        logViolation("fullscreen_exit");
      } else {
        setFullscreenBlocked(false);
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (lockOnBlur) setEditorLockedByFocus(true);
        suspendExam("SUSPENDED_TAB_SWITCH", "You switched away from the examination.");
        if (!isUnfocusedRef.current) {
          isUnfocusedRef.current = true;
          logViolation("tab_switch");
        }
      } else if (document.hasFocus()) {
        // Do NOT auto-unlock editor on return; student must complete verification checks.
        isUnfocusedRef.current = false;
      }
    };

    const onBlur = () => {
      // Grace period (default 250ms) and verify document.hasFocus() is genuinely false so
      // internal clicks (Monaco textarea, placeholder, <select>, buttons) never trigger a false violation.
      if (blurVerifyTimerRef.current) clearTimeout(blurVerifyTimerRef.current);
      blurVerifyTimerRef.current = setTimeout(() => {
        if (document.hasFocus()) return;
        if (lockOnBlur) setEditorLockedByFocus(true);
        suspendExam("SUSPENDED_WINDOW_BLUR", "Window focus was lost.");
        if (!isUnfocusedRef.current) {
          isUnfocusedRef.current = true;
          logViolation("focus_loss", { source: "window_blur" });
        }
      }, cfg.blurGraceMs);
    };

    const onFocus = () => {
      if (blurVerifyTimerRef.current) {
        clearTimeout(blurVerifyTimerRef.current);
        blurVerifyTimerRef.current = null;
      }
      if (!document.hidden && document.hasFocus()) {
        // Do NOT auto-unlock editor on focus return; verification is required.
        isUnfocusedRef.current = false;
      }
    };

    const onPageHide = () => {
      suspendExam("SUSPENDED_TAB_SWITCH", "You switched away from the examination.");
    };

    const onCopyPaste = (e: ClipboardEvent) => {
      if (!disableCopyPaste) return;
      e.preventDefault();
      e.stopPropagation();
      logViolation("copy_paste", { action: e.type });
    };

    const onContextMenu = (e: MouseEvent) => {
      if (!disableCopyPaste) return;
      e.preventDefault();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "F12" ||
        (e.ctrlKey && e.shiftKey && ["I", "J", "C"].includes(e.key.toUpperCase())) ||
        (e.ctrlKey && ["U", "P", "S"].includes(e.key.toUpperCase()))
      ) {
        e.preventDefault();
        logViolation("devtools_attempt", { key: e.key });
      }
      if (disableCopyPaste && (e.ctrlKey || e.metaKey) && ["C", "V", "X"].includes(e.key.toUpperCase())) {
        e.preventDefault();
        e.stopPropagation();
        logViolation("copy_paste", { shortcut: e.key.toUpperCase() });
      }
    };

    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("copy", onCopyPaste, true);
    document.addEventListener("paste", onCopyPaste, true);
    document.addEventListener("cut", onCopyPaste, true);
    document.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("copy", onCopyPaste, true);
      document.removeEventListener("paste", onCopyPaste, true);
      document.removeEventListener("cut", onCopyPaste, true);
      document.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("keydown", onKeyDown, true);
      if (blurVerifyTimerRef.current) clearTimeout(blurVerifyTimerRef.current);
    };
  }, [attemptId, exam, logViolation, suspendExam]);

  const handleMonacoMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    const disableCopyPaste = !exam?.isPractice && exam?.proctoringConfig?.disableCopyPaste !== false;
    if (disableCopyPaste) {
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyC, () => logViolation("copy_paste", { monaco: "C" }));
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyV, () => logViolation("copy_paste", { monaco: "V" }));
      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyX, () => logViolation("copy_paste", { monaco: "X" }));
    }
  };

  async function pollJob(jobId: string, mode: "run" | "submit", targetQId: string, background = false) {
    activeJobByQRef.current[targetQId] = jobId;
    if (!background) {
      setExecStateByQ(prev => ({
        ...prev,
        [targetQId]: { running: true, mode, stage: mode === "run" ? "Queued" : "Submitting Code" },
      }));
    }
    let delayMs = background ? 4000 : 1500;
    const isCurrent = () => activeJobByQRef.current[targetQId] === jobId;
    const stage = (label: string) => {
      if (isCurrent() && !background) setExecStateByQ(prev => ({
        ...prev, [targetQId]: { running: true, mode, stage: label },
      }));
    };
    const fail = (message: string) => {
      if (!isCurrent()) return;
      activeJobByQRef.current[targetQId] = null;
      if (background) return;
      setJobOutputByQ(prev => ({ ...prev, [targetQId]: { questionId: targetQId, error: message } }));
      setExecStateByQ(prev => ({ ...prev, [targetQId]: { running: false, mode: null, stage: "Failed" } }));
    };
    // A queue can outlive a transient connection failure. Never resubmit automatically.
    while (isCurrent()) {
      await new Promise(resolve => setTimeout(resolve, delayMs + Math.random() * 1000));
      if (!isCurrent()) return;
      try {
        const res = await fetch(`/api/student/jobs/${encodeURIComponent(jobId)}`, {
          cache: "no-store", signal: AbortSignal.timeout(8000),
        });
        if (!isCurrent()) return;
        if (!res.ok) {
          if ([401, 403, 404].includes(res.status)) {
            const errData = await res.json().catch(() => ({}));
            fail(errData?.error || "Execution job is no longer accessible.");
            return;
          }
          delayMs = Math.min(15000, Math.max(4000, delayMs * 2));
          stage("Reconnecting — checking the existing job");
          continue;
        }
        const d = await res.json();
        if (!isCurrent()) return;
        if (d.status === "waiting" || d.status === "delayed" || d.status === "prioritized") {
          delayMs = Math.min(10000, Math.max(3500, delayMs * 1.5));
          stage(mode === "run" ? "Running sample cases..." : "Submitting...");
        } else if (d.status === "active") {
          delayMs = socketRef.current?.connected ? 7000 : 3500;
          stage(mode === "run" ? "Running code" : "Running hidden test cases");
        } else if (d.status === "completed" && d.result) {
          activeJobByQRef.current[targetQId] = null;
          setExecStateByQ(prev => ({
            ...prev, [targetQId]: { running: false, mode: null, stage: mode === "run" ? "Completed" : "Submission Completed" },
          }));
          setJobOutputByQ(prev => ({ ...prev, [targetQId]: d.result }));
          if (d.result.type === "SUBMIT" && d.result.submissionId) {
            setSubmissions(prev => prev.some(x => x.id === d.result.submissionId)
              ? prev.map(x => x.id === d.result.submissionId ? { ...x, ...d.result, id: d.result.submissionId } : x)
              : [{ ...d.result, id: d.result.submissionId }, ...prev]);
          }
          return;
        } else if (d.status === "failed") {
          fail(d.failedReason || "Execution failed");
          return;
        } else {
          delayMs = 8000;
          stage("Waiting for execution status");
        }
      } catch {
        delayMs = Math.min(15000, Math.max(4000, delayMs * 2));
        stage("Reconnecting — checking the existing job");
      }
    }
  }

  async function handleRun(useCustom: boolean) {
    if (!currentQ || !currentAns || execStateByQ[currentQ.id]?.running || editorReadOnly) return;
    const targetQId = currentQ.id;
    setOutputTab("output");
    setSelectedCaseIdx(0);
    setExecStateByQ((prev) => ({
      ...prev,
      [targetQId]: { running: true, mode: "run", stage: "Queued" },
    }));
    setJobOutputByQ((prev) => ({ ...prev, [targetQId]: null }));
    // Native C/C++/Java require a real compiler. Do not silently use a partial interpreter.
    // Other visible samples may execute in a separate static origin; hidden grading stays server-side.
    const controller = new AbortController();
    let browserError = "";
    browserRunsRef.current[targetQId] = controller;
    try {
      const cases = useCustom ? [{ id: "custom", input: customInput }] : currentQ.sampleCases;
      if (!cases.length) throw new Error("No sample cases were supplied. Try custom input.");
      setExecStateByQ(prev => ({ ...prev, [targetQId]: { running: true, mode: "run", stage: `Running ${currentAns.language.toUpperCase()} in browser…` } }));
      const isFunctionMode = currentQ.questionSpec?.executionMode === "FUNCTION";
      const assembled = isFunctionMode
        ? currentAns.code
        : assembleExecutionCode(currentAns.language, currentAns.code, currentQ.templates[currentAns.language]);
      const res = await runBrowserSampleCases({
        language: currentAns.language,
        code: assembled,
        cases: cases.map((c, idx) => ({ id: String((c as { id?: string }).id || `sample-${idx + 1}`), input: c.input, expectedOutput: (c as { expectedOutput?: string }).expectedOutput })),
        timeLimitMs: currentQ.timeLimitMs,
        checkerMode: currentQ.checkerMode,
        floatTolerance: currentQ.floatTolerance,
        questionSpec: isFunctionMode ? currentQ.questionSpec : undefined,
      });
      if (!res.supported || res.error) {
        throw new Error(res.error || "Browser runtime unavailable for this language.");
      }
      const mapped = res.results.map((r) => ({
        caseNumber: r.caseNumber,
        isHidden: false,
        verdict: r.verdict === "Sample Passed" ? "Accepted" : r.verdict === "Sample Failed" ? "Wrong Answer" : r.verdict,
        input: r.input,
        expectedOutput: r.expectedOutput,
        actualOutput: r.actualOutput,
        stderr: r.stderr,
        runtimeMs: r.runtimeMs,
      }));
      setJobOutputByQ(prev => ({
        ...prev,
        [targetQId]: {
          questionId: targetQId,
          type: "RUN",
          browserPreview: true,
          verdict: res.verdict === "Sample Tests Passed" ? "Accepted" : res.verdict === "Sample Tests Failed" ? "Wrong Answer" : res.verdict,
          results: mapped,
          passedTests: mapped.filter((r) => r.verdict === "Accepted").length,
          totalTests: mapped.length,
        },
      }));
      setExecStateByQ(prev => ({ ...prev, [targetQId]: { running: false, mode: null, stage: "Completed" } }));
      return;
    } catch (err) {
      if (controller.signal.aborted) {
        setExecStateByQ(prev => ({ ...prev, [targetQId]: { running: false, mode: null, stage: "Cancelled" } }));
        return;
      }
      // A missing/failed browser runtime may still be served by a verified native worker.
      setExecStateByQ(prev => ({ ...prev, [targetQId]: { running: true, mode: "run", stage: "Checking server fallback…" } }));
      browserError = err instanceof Error ? err.message : "Browser runtime unavailable";
      setJobOutputByQ(prev => ({ ...prev, [targetQId]: { error: browserError } }));
    } finally {
      delete browserRunsRef.current[targetQId];
    }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(`/api/student/attempts/${attemptId}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          questionId: targetQId,
          language: currentAns.language,
          code: currentAns.code,
          ...(useCustom ? { customInput } : {}),
        }),
      });
      clearTimeout(timer);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.jobId) {
        setExecStateByQ((prev) => ({
          ...prev,
          [targetQId]: { running: false, mode: null, stage: "Failed" },
        }));
        setJobOutputByQ((prev) => ({
          ...prev,
          [targetQId]: { questionId: targetQId, error: [browserError, data?.error || `Execution service unavailable (HTTP ${res.status})`].filter(Boolean).join(" — ") },
        }));
        return;
      }
      void pollJob(data.jobId, "run", targetQId);
    } catch {
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: { running: false, mode: null, stage: "Failed" },
      }));
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: { questionId: targetQId, error: [browserError, "Network timeout or connection error while starting execution."].filter(Boolean).join(" — ") },
      }));
    }
  }

  useEffect(() => () => {
    activeJobByQRef.current = {};
    Object.values(browserRunsRef.current).forEach(ctrl => ctrl.abort());
  }, []);
  useEffect(() => { if (isSuspendedSecurityState(securityState) || deadlineReached) Object.values(browserRunsRef.current).forEach(ctrl => ctrl.abort()); }, [securityState, deadlineReached]);

  async function handleSubmitCode() {
    if (!currentQ || !currentAns || execStateByQ[currentQ.id]?.running) return;
    const targetQId = currentQ.id;
    const priorRequest = submitRequestByQRef.current[targetQId];
    const requestId = priorRequest?.code === currentAns.code && priorRequest.language === currentAns.language
      ? priorRequest.id : crypto.randomUUID();
    submitRequestByQRef.current[targetQId] = { id: requestId, code: currentAns.code, language: currentAns.language };
    setOutputTab("output");
    setSelectedCaseIdx(0);
    setExecStateByQ((prev) => ({
      ...prev,
      [targetQId]: { running: true, mode: "submit", stage: "Submitting Code" },
    }));
    setJobOutputByQ((prev) => ({ ...prev, [targetQId]: null }));
    try {
      localStorage.setItem(
        `exam-draft-${attemptId}-${targetQId}`,
        JSON.stringify({ requestId, language: currentAns.language, code: currentAns.code, savedAt: Date.now() })
      );
    } catch {
      // Ignore storage quota errors
    }
    try {
      let res: Response | null = null;
      let data: Record<string, unknown> = {};
      for (let attempt = 0; attempt < 3; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          res = await fetch(`/api/student/attempts/${attemptId}/submit-code`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: ctrl.signal,
            body: JSON.stringify({
              questionId: targetQId,
              requestId,
              language: currentAns.language,
              code: currentAns.code,
            }),
          });
          clearTimeout(timer);
          data = await res.json().catch(() => ({}));
          if (res.ok || (res.status >= 400 && res.status < 500)) break;
        } catch {
          clearTimeout(timer);
          if (attempt === 2) throw new Error("Network timeout");
        }
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
      if (!res || !res.ok || !data?.jobId) {
        setExecStateByQ((prev) => ({
          ...prev,
          [targetQId]: { running: false, mode: null, stage: "Failed" },
        }));
        setJobOutputByQ((prev) => ({
          ...prev,
          [targetQId]: { questionId: targetQId, error: typeof data?.error === "string" ? data.error : `Submission service unavailable (HTTP ${res?.status ?? 0}). Your draft is saved locally.` },
        }));
        return;
      }
      delete submitRequestByQRef.current[targetQId];
      const ackJobId = String(data.jobId);
      const qSubsCount = submissions.filter((x) => x.questionId === targetQId).length;
      const ackRecord = {
        id: ackJobId,
        questionId: targetQId,
        language: currentAns.language,
        verdict: "Submitted",
        passedTests: 0,
        totalTests: 0,
        score: 0,
        runtimeMs: 0,
        submissionSeq: qSubsCount + 1,
        submittedAt: new Date().toISOString(),
      };
      // Release the Submit Code button immediately after confirmed DB persistence
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: { running: false, mode: null, stage: "Submitted" },
      }));
      // Immediately update Submissions (0) -> Submissions (1)
      const wasAlreadySubmitted = submissions.some((x) => x.questionId === targetQId);
      setSubmissions((prev) =>
        prev.some((x) => x.id === ackJobId)
          ? prev
          : [ackRecord, ...prev]
      );
      if (!wasAlreadySubmitted) {
        setAnswers((prev) =>
          prev[targetQId] ? { ...prev, [targetQId]: { ...prev[targetQId], answered: true } } : prev
        );
      }
      const msg = "Problem Successfully Submitted!";
      setJustCompletedQId(targetQId);
      setCompletionToast(msg);
      window.setTimeout(() => setJustCompletedQId((id) => (id === targetQId ? null : id)), 680);
      window.setTimeout(() => setCompletionToast((t) => (t === msg ? null : t)), 3000);
      // Confirm durable save cleanly without exposing any internal evaluation statuses
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: {
          questionId: targetQId,
          type: "SUBMIT",
          submissionId: ackJobId,
          verdict: "Submitted",
          message: "Problem Successfully Submitted!",
          results: [],
        },
      }));
    } catch {
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: { running: false, mode: null, stage: "Failed" },
      }));
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: { questionId: targetQId, error: "Submission confirmation was interrupted. Your draft is saved locally — retry with the same code to check the existing submission safely." },
      }));
    }
  }

  async function handleFinalSubmit() {
    if (submittingFinal || halfTimeRemainingSec > 0 || deadlineReached) return;
    setSubmittingFinal(true);
    setFinalSubmitError(null);
    try {
    if (currentQ && currentAns) {
      const saved = await fetch(`/api/student/attempts/${attemptId}/autosave`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: currentQ.id, code: currentAns.code, language: currentAns.language,
          selectedOptionIds: currentAns.selectedOptionIds, textAnswer: currentAns.textAnswer,
          visited: true, answered: currentAns.answered, flaggedForReview: currentAns.flaggedForReview }),
        signal: AbortSignal.timeout(10000),
      });
      if (!saved.ok && saved.status !== 403 && saved.status !== 409) throw new Error("Current answer could not be saved.");
    }
    const res = await fetch(`/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "MANUAL" }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      setFinalSubmitDone(true);
      window.dispatchEvent(new Event("exam-state-changed"));
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      setTimeout(() => {
        router.push("/student");
        router.refresh();
      }, 1100);
    } else {
      const errData = await res.json().catch(() => ({}));
      if (errData?.eligibleAt) {
        eligibleSubmitAtRef.current = new Date(errData.eligibleAt).getTime();
      }
      setFinalSubmitError(errData?.error || "Unable to submit exam right now.");
      setSubmittingFinal(false);
    }
    } catch {
      setFinalSubmitError("Connection interrupted. Submission was not confirmed; please retry.");
      setSubmittingFinal(false);
    }
  }

  const jumpToEditorLine = (line: number, column = 1) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column });
    editor.focus();
  };

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const model = editor.getModel();
    if (!model) return;
    const qOut = currentQ ? jobOutputByQ[currentQ.id] : null;
    const diags: ExecutionDiagnostic[] = (() => {
      if (!qOut) return [];
      if (Array.isArray(qOut.diagnostics) && qOut.diagnostics.length > 0) {
        return qOut.diagnostics as ExecutionDiagnostic[];
      }
      if (Array.isArray(qOut.results)) {
        for (const r of qOut.results as { isHidden?: boolean; diagnostics?: ExecutionDiagnostic[] }[]) {
          if (!r.isHidden && Array.isArray(r.diagnostics) && r.diagnostics.length > 0) {
            return r.diagnostics;
          }
        }
      }
      return [];
    })();
    const markers = diags
      .filter((d) => typeof d.line === "number" && d.line > 0)
      .map((d) => ({
        startLineNumber: d.line!,
        startColumn: d.column ?? 1,
        endLineNumber: d.line!,
        endColumn: (d.column ?? 1) + 20,
        message: d.errorType ? `${d.errorType}: ${d.message}` : d.message,
        severity: d.severity === "warning" ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
      }));
    monaco.editor.setModelMarkers(model, "examforge-compiler", markers);
  }, [currentQ?.id, jobOutputByQ]);

  if (loading && !prepSkipWaiting) {
    if (prepActive) {
      return (
        <ExamPrepScreen
          isNewAttempt={true}
          maxSeconds={30}
          mandatoryReady={prepStatus.monaco && prepStatus.exam && prepStatus.session}
          onEnterExam={() => {
            setPrepActive(false);
            setPrepSkipWaiting(true);
          }}
          onRetry={() => {
            setPrepActive(true);
            setStartRetry((v) => v + 1);
          }}
          steps={[
            { id: "monaco", label: "Preloading code editor (Monaco)", done: prepStatus.monaco },
            { id: "runtimes", label: "Warming browser compiler runtimes (Python / C / C++ / Java)", done: prepStatus.runtimes, optional: true },
            { id: "exam", label: "Loading authorized exam & saved answers", done: prepStatus.exam },
            { id: "session", label: "Securing session & proctoring state", done: prepStatus.session },
          ]}
        />
      );
    }
    return (
      <div data-testid="exam-start-loading" className="fixed inset-0 z-40 bg-background text-foreground flex items-center justify-center p-6">
        <div role="status" className="max-w-md text-center space-y-3">
          <Loader2 className="h-8 w-8 mx-auto animate-spin text-primary" />
          <h2 className="text-lg font-semibold">Loading exam environment…</h2>
          <p className="text-sm text-muted-foreground">Connecting to the exam server and retrieving your questions and saved answers.</p>
        </div>
      </div>
    );
  }
  if (timeExpiredAutoSubmitted && (!currentQ || !currentAns)) {
    return (
      <div className="fixed inset-0 z-50 bg-background flex items-center justify-center p-6">
        <div
          data-testid="auto-submit-expired-modal"
          className="bg-card border border-border rounded-xl p-6 max-w-md w-full text-center space-y-4"
        >
          <CheckCircle2 className="h-12 w-12 text-emerald-500 mx-auto" />
          <h2 className="text-xl font-bold">Exam Time Expired</h2>
          <p className="text-sm text-muted-foreground">
            Time is up! Your exam has been automatically submitted successfully.
          </p>
          <Button onClick={() => router.push("/student")}>Return to Student Portal</Button>
        </div>
      </div>
    );
  }
  if (error || !currentQ || !currentAns) return (
    <div className="fixed inset-0 z-40 bg-background text-foreground flex items-center justify-center p-6">
      <div role="alert" data-testid="exam-start-error" className="bg-card border border-border rounded-xl p-6 max-w-md w-full text-center space-y-4">
        <AlertTriangle className="h-10 w-10 mx-auto text-destructive" />
        <h2 className="text-xl font-bold">Unable to load exam</h2>
        <p className="text-sm text-muted-foreground">{error || "The questions or saved answers are not ready. Please retry."}</p>
        <p className="text-xs text-muted-foreground">Retrying does not reset your exam timer or delete your saved answers.</p>
        <Button onClick={() => { setLoading(true); setStartRetry(v => v + 1); }}>Retry / Resume exam</Button>
      </div>
    </div>
  );

  const qExecState = execStateByQ[currentQ.id];
  const runningJob = qExecState?.running ?? false;
  const runningMode = qExecState?.mode ?? null;
  const execStage = qExecState?.stage ?? null;
  const jobOutput = jobOutputByQ[currentQ.id] ?? null;

  const hrs = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  const monacoLang = currentAns.language === "c" ? "c" : currentAns.language === "cpp" ? "cpp" : currentAns.language;
  const activeDiagnostics: ExecutionDiagnostic[] = (() => {
    if (!jobOutput) return [];
    if (Array.isArray(jobOutput.diagnostics) && jobOutput.diagnostics.length > 0) {
      return jobOutput.diagnostics as ExecutionDiagnostic[];
    }
    if (Array.isArray(jobOutput.results)) {
      for (const r of jobOutput.results as { isHidden?: boolean; diagnostics?: ExecutionDiagnostic[] }[]) {
        if (!r.isHidden && Array.isArray(r.diagnostics) && r.diagnostics.length > 0) {
          return r.diagnostics;
        }
      }
    }
    return [];
  })();
  const proctorCfg = normalizeProctoringConfig(exam?.proctoringConfig);
  const disableCopyPaste = !exam?.isPractice && proctorCfg.disableCopyPaste;
  const disableWordWrap = proctorCfg.disableWordWrap;
  const isSuspended = !exam?.isPractice && (isSuspendedSecurityState(securityState) || cameraRecoveryRequired || fullscreenBlocked || editorLockedByFocus);
  const editorReadOnly = isSuspended || deadlineReached || timeExpiredAutoSubmitted || finalSubmitDone;

  return (
    <div className="fixed inset-0 z-40 bg-background text-foreground flex flex-col select-none">
      {/* Hidden/small camera preview for on-device AI monitoring */}
      {!exam?.isPractice && (
        <video ref={videoRef} autoPlay muted playsInline className="fixed bottom-2 right-2 w-24 h-18 rounded border border-border opacity-80 pointer-events-none z-40 bg-black object-cover" />
      )}

      {/* Unified Examination Suspended / Security Verification Overlay */}
      {isSuspended && (
        <div
          data-testid="exam-suspended-overlay"
          className="fixed inset-0 z-50 bg-background/95 flex flex-col items-center justify-center gap-4 p-6 text-center"
        >
          <ShieldAlert className="h-12 w-12 text-destructive" />
          <h2 className="text-xl font-bold tracking-wide uppercase">EXAMINATION SUSPENDED</h2>
          <p className="text-sm font-medium text-foreground max-w-md" data-testid="suspension-reason">
            {securityReason || cameraError || SECURITY_SUSPENSION_REASONS[securityState] || "Security verification is required."}
          </p>
          <p className="text-xs text-muted-foreground max-w-md">
            Return to the examination and complete the required verification checks to continue. Your code and answers are preserved.
          </p>
          <div className="border border-border rounded-lg p-3 text-xs text-left space-y-1 bg-card w-full max-w-sm">
            <div>Tab Visible: {typeof document !== "undefined" && !document.hidden ? "Pass" : "Required"}</div>
            <div>Window Focused: {typeof document !== "undefined" && document.hasFocus() ? "Pass" : "Required"}</div>
            {proctorCfg.requireFullscreen && (
              <div>Fullscreen Active: {typeof document !== "undefined" && document.fullscreenElement ? "Pass" : "Required"}</div>
            )}
            <div>Camera Active: {!cameraRecoveryRequired ? "Pass" : "Recovery Required"}</div>
            <div>Single Face Visible (1 required): {detectedFaceCount === 1 ? "Pass" : detectedFaceCount === 0 ? "No face" : "Multiple faces not permitted"}</div>
          </div>
          {resumeError && <p className="text-xs text-destructive max-w-md">{resumeError}</p>}
          <div className="flex flex-wrap gap-2 justify-center">
            {cameraRecoveryRequired && (
              <Button variant="outline" onClick={reactivateCamera} disabled={cameraRecovering}>
                {cameraRecovering ? "Revalidating Camera..." : "Reactivate Camera"}
              </Button>
            )}
            <Button data-testid="verify-resume-btn" onClick={verifyAndResume} disabled={verifyingResume || cameraRecovering}>
              {verifyingResume ? "Verifying..." : "Verify & Resume Examination"}
            </Button>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="h-13 border-b border-border px-4 flex items-center justify-between bg-card shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-semibold text-sm">{exam?.title}</span>
          {!exam?.isPractice && (
            <Badge variant={violations > 0 ? "destructive" : "outline"}>
              Violations: {violations}/{exam?.maxViolations}
            </Badge>
          )}
          {cameraError && <Badge variant="warning">{cameraError}</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle compact />
          <Button size="sm" variant="ghost" onClick={resetLayout} title="Reset Panel Layout">
            Reset Layout
          </Button>
          <span
            data-testid="network-status-indicator"
            title={
              netStatus.lastSyncAt
                ? `Last server sync: ${new Date(netStatus.lastSyncAt).toLocaleTimeString()}${netStatus.downlinkMbps !== null ? ` • Est. downlink: ${netStatus.downlinkMbps} Mbps` : ""}`
                : "Checking server connection"
            }
            className={`hidden sm:inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded border ${
              netStatus.state === "online"
                ? "border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                : netStatus.state === "slow" || netStatus.state === "reconnecting"
                ? "border-amber-500/30 text-amber-600 dark:text-amber-400"
                : "border-destructive/40 text-destructive"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                netStatus.state === "online"
                  ? "bg-emerald-500"
                  : netStatus.state === "slow" || netStatus.state === "reconnecting"
                  ? "bg-amber-500"
                  : "bg-destructive"
              }`}
            />
            {netStatus.state === "online"
              ? `Connected${netStatus.latencyMs !== null ? ` (${netStatus.latencyMs}ms)` : ""}`
              : netStatus.state === "slow"
              ? `Slow (${netStatus.latencyMs ?? "--"}ms)`
              : netStatus.state === "reconnecting"
              ? "Reconnecting..."
              : "Offline"}
          </span>
          <span
            data-testid="autosave-status"
            className={`text-xs px-2 py-0.5 rounded border ${
              saveStatus === "saved"
                ? "border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                : saveStatus === "saving"
                ? "border-amber-500/30 text-amber-600 dark:text-amber-400"
                : "border-destructive/40 text-destructive"
            }`}
          >
            {saveStatus === "saved" ? "Saved" : saveStatus === "saving" ? "Saving..." : "Save Failed"}
          </span>
          <div
            data-testid="exam-timer"
            className={`flex items-center gap-1.5 font-mono text-sm font-semibold px-3 py-1 rounded border transition-colors duration-300 ${
              remainingSec <= 60
                ? "bg-red-500/20 text-red-600 dark:text-red-400 border-red-500/60 motion-safe:animate-pulse"
                : remainingSec <= 300
                ? "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/40"
                : remainingSec <= 600
                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/40"
                : "bg-muted border-transparent"
            }`}
          >
            <Clock className="h-4 w-4" />
            {hrs > 0
              ? `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
              : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`}
          </div>
          <Button
            data-testid="final-submit-btn"
            size="sm"
            variant={halfTimeRemainingSec > 0 ? "secondary" : "destructive"}
            disabled={!attemptId || editorReadOnly || halfTimeRemainingSec > 0}
            title={
              halfTimeRemainingSec > 0
                ? "Final Submit unlocks after 50% of the scheduled exam duration has elapsed"
                : "Submit your exam"
            }
            onClick={() => {
              if (halfTimeRemainingSec > 0) return;
              setFinalSubmitError(null);
              setConfirmFinal(true);
            }}
            className={`gap-1.5 ${halfTimeRemainingSec > 0 ? "opacity-65 cursor-not-allowed" : ""}`}
          >
            {halfTimeRemainingSec > 0 ? (
              <>
                <Lock className="h-3.5 w-3.5" />
                <span>
                  Final Submit ({(() => {
                    const h = Math.floor(halfTimeRemainingSec / 3600);
                    const m = Math.floor((halfTimeRemainingSec % 3600) / 60);
                    const s = halfTimeRemainingSec % 60;
                    return h > 0
                      ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
                      : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
                  })()})
                </span>
              </>
            ) : (
              <span>Final Submit</span>
            )}
          </Button>
        </div>
      </header>

      {editorLockedByFocus && (
        <div className="bg-destructive text-destructive-foreground px-4 py-2 text-xs font-medium flex items-center gap-2">
          <ShieldAlert className="h-4 w-4" />
          Editing temporarily locked while exam window is unfocused. Return to the exam window to resume.
        </div>
      )}

      {violationBanner && (
        <div className="bg-amber-500/90 text-black px-4 py-2 text-xs flex items-center justify-between">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> {violationBanner}</span>
          <button onClick={() => setViolationBanner(null)} className="underline">Dismiss</button>
        </div>
      )}

      {phoneWarning && (
        <div className="bg-amber-500 text-black px-4 py-2 text-xs flex items-center justify-between">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> {phoneWarning}</span>
          <button onClick={() => setPhoneWarning(null)} className="underline">Dismiss</button>
        </div>
      )}

      {announcement && (
        <div className="bg-primary text-primary-foreground px-4 py-2 text-xs flex items-center justify-between">
          <span>Announcement: {announcement}</span>
          <button onClick={() => setAnnouncement(null)} className="underline">Dismiss</button>
        </div>
      )}

      {warningMsg && (
        <div className="bg-amber-500 text-black px-4 py-2 text-xs flex items-center justify-between">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> Proctor Warning: {warningMsg}</span>
          <button onClick={() => setWarningMsg(null)} className="underline">Dismiss</button>
        </div>
      )}
      {batteryLowMsg && (
        <div
          data-testid="battery-low-banner"
          className="bg-destructive/15 border-b border-destructive/40 px-4 py-2 text-xs text-destructive flex items-center justify-between font-medium"
        >
          <span>{batteryLowMsg}</span>
          <button onClick={() => setBatteryLowMsg(null)} className="underline">Dismiss</button>
        </div>
      )}

      {/* Main Resizable Split Pane */}
      <div ref={containerRef} className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Left: Navigator + Problem */}
        <div
          data-testid="problem-panel"
          style={{ width: layoutMode === "normal" ? `${leftPct}%` : "32%" }}
          className="border-r border-border flex flex-col overflow-hidden min-w-[240px]"
        >
          <div className="p-2 border-b border-border bg-muted/30 space-y-2">
            {(() => {
              const submittedSet = new Set(submissions.map((s) => s.questionId));
              const doneCount = questions.filter((q) => submittedSet.has(q.id) || answers[q.id]?.answered).length;
              const totalCount = Math.max(1, questions.length);
              const pct = Math.round((doneCount / totalCount) * 100);
              const ringR = 11;
              const ringC = 2 * Math.PI * ringR;
              const ringOffset = ringC * (1 - doneCount / totalCount);
              return (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {questions.map((q, idx) => {
                      const a = answers[q.id];
                      const isCurr = idx === currentIdx;
                      const isDone = submittedSet.has(q.id) || Boolean(a?.answered);
                      const isBurst = justCompletedQId === q.id;
                      return (
                        <button
                          key={q.id}
                          onClick={() => navigateToQuestion(idx)}
                          className={`relative h-8 w-8 rounded-md text-xs font-semibold border cursor-pointer transition-all duration-200 ${
                            isCurr && isDone
                              ? "bg-gradient-to-br from-emerald-500 to-teal-600 text-white border-emerald-400 ring-2 ring-primary/50"
                              : isCurr
                              ? "bg-primary text-primary-foreground border-primary"
                              : a?.flaggedForReview
                              ? "bg-amber-500/20 border-amber-500 text-amber-600"
                              : isDone
                              ? "bg-gradient-to-br from-emerald-500 to-teal-600 border-emerald-400/70 text-white shadow-sm"
                              : "bg-background border-border hover:border-primary/50"
                          } ${isBurst ? "ef-tile-complete" : ""}`}
                          title={isDone ? `Question ${idx + 1} — Submitted` : `Question ${idx + 1}`}
                        >
                          <span>{idx + 1}</span>
                          {isDone && (
                            <span
                              aria-hidden="true"
                              className={`absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full bg-white text-emerald-600 flex items-center justify-center shadow text-[9px] font-bold ${isBurst ? "ef-check-spring" : ""}`}
                            >
                              ✓
                            </span>
                          )}
                          {isBurst && (
                            <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
                              <span className="ef-spark-dot absolute top-0 left-1/2 h-1.5 w-1.5 rounded-full bg-emerald-400" style={{ ["--tx" as string]: "-10px", ["--ty" as string]: "-12px" }} />
                              <span className="ef-spark-dot absolute top-0 left-1/2 h-1.5 w-1.5 rounded-full bg-teal-300" style={{ ["--tx" as string]: "10px", ["--ty" as string]: "-12px" }} />
                              <span className="ef-spark-dot absolute bottom-0 left-1/2 h-1 w-1 rounded-full bg-amber-300" style={{ ["--tx" as string]: "-12px", ["--ty" as string]: "8px" }} />
                              <span className="ef-spark-dot absolute bottom-0 left-1/2 h-1 w-1 rounded-full bg-emerald-300" style={{ ["--tx" as string]: "12px", ["--ty" as string]: "8px" }} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2 pt-0.5">
                    <div className="relative h-7 w-7 shrink-0 flex items-center justify-center">
                      <svg className="h-7 w-7 -rotate-90" viewBox="0 0 28 28">
                        <circle cx="14" cy="14" r={ringR} fill="none" stroke="currentColor" strokeWidth="2.5" className="text-muted/60" />
                        <circle
                          cx="14"
                          cy="14"
                          r={ringR}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeDasharray={ringC}
                          strokeDashoffset={ringOffset}
                          className="text-emerald-500 transition-all duration-500 ease-out"
                        />
                      </svg>
                      <span className="absolute text-[8px] font-bold tabular-nums">{pct}%</span>
                    </div>
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground font-medium">
                        <span>{doneCount} / {questions.length} submitted</span>
                        <span className="tabular-nums text-emerald-600 dark:text-emerald-400">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-500 transition-all duration-500 ease-out"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  {completionToast && (
                    <div
                      role="status"
                      aria-live="polite"
                      data-testid="completion-toast"
                      className="ef-toast-in pointer-events-none fixed top-14 left-1/2 z-50 inline-flex items-center gap-2 rounded-full border border-emerald-400/60 bg-gradient-to-r from-emerald-600 via-teal-500 to-emerald-600 px-4 py-1.5 text-xs font-semibold text-white shadow-[0_8px_24px_-4px_rgba(16,185,129,0.55)]"
                    >
                      <CheckCircle2 className="ef-pop-check h-4 w-4 shrink-0" />
                      <span>{completionToast}</span>
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <CodingQuestionView
              question={currentQ}
              questionNumber={currentIdx + 1}
              flaggedForReview={currentAns.flaggedForReview}
              onToggleFlag={() => {
                const next = { ...currentAns, flaggedForReview: !currentAns.flaggedForReview };
                setAnswers((p) => ({ ...p, [currentQ.id]: next }));
                saveAnswer(currentQ.id, next);
              }}
              disableCopyPaste={disableCopyPaste}
              onUseCustomInput={(inp) => {
                setCustomInput(inp);
                setOutputTab("custom");
              }}
            />

            <div className="flex justify-between pt-4 border-t border-border">
              <Button size="sm" variant="outline" disabled={currentIdx === 0} onClick={() => navigateToQuestion(currentIdx - 1)}>
                Previous
              </Button>
              <Button size="sm" variant="outline" disabled={currentIdx === questions.length - 1} onClick={() => navigateToQuestion(currentIdx + 1)}>
                Next
              </Button>
            </div>
          </div>
        </div>

        {/* Horizontal Draggable Splitter */}
        <div
          data-testid="splitter-horizontal"
          onMouseDown={startHorizontalDrag}
          className="hidden lg:block w-1.5 bg-border hover:bg-primary/50 cursor-col-resize shrink-0"
          title="Drag to resize problem and editor"
        />

        {/* Right: Editor / MCQ + Vertical Splitter + Output */}
        <div ref={rightPaneRef} className="flex-1 flex flex-col overflow-hidden min-w-[300px]">
          {exam?.examMode !== "MCQ_ONLY" && (currentQ.type === "CODING" || currentQ.type === "SQL") ? (
            <>
              <div className="h-11 border-b border-border px-3 flex items-center justify-between bg-muted/20 shrink-0">
                <div className="flex items-center gap-2">
                  <select
                    data-testid="language-selector"
                    className="h-8 rounded border border-input bg-background px-2 text-xs"
                    value={
                      (currentQ.allowedLanguages.length ? currentQ.allowedLanguages : exam?.allowedLanguages || ["python"]).includes(examLanguage)
                        ? examLanguage
                        : currentAns.language
                    }
                    onChange={(e) => {
                      const lang = e.target.value as SupportedLanguage;
                      const currentTplBody = (currentQ.templates[currentAns.language]?.bodyCode ?? "").trim();
                      const curCode = currentAns.code.trim();
                      const isModified = curCode.length > 0 && curCode !== currentTplBody;

                      const persistSessionLang = (replaceCurrent: boolean) => {
                        setExamLanguage(lang);
                        if (typeof window !== "undefined" && attemptId) {
                          window.sessionStorage.setItem(`examforge_lang_${attemptId}`, lang);
                        }
                        setAnswers((prev) => {
                          const next = { ...prev };
                          for (const qItem of questions) {
                            if (qItem.type !== "CODING") continue;
                            const allowed = qItem.allowedLanguages.length ? qItem.allowedLanguages : exam?.allowedLanguages || ["python"];
                            if (!allowed.includes(lang)) continue;
                            const st = next[qItem.id];
                            if (!st) continue;
                            const stTpl = (qItem.templates[st.language]?.bodyCode ?? "").trim();
                            const stUntouched = st.code.trim().length === 0 || st.code.trim() === stTpl;
                            if (qItem.id === currentQ.id) {
                              next[qItem.id] = {
                                ...st,
                                language: lang,
                                code: replaceCurrent ? (qItem.templates[lang]?.bodyCode ?? "") : st.code,
                              };
                            } else if (stUntouched) {
                              next[qItem.id] = {
                                ...st,
                                language: lang,
                                code: qItem.templates[lang]?.bodyCode ?? "",
                              };
                            }
                          }
                          return next;
                        });
                        if (attemptId) {
                          fetch(`/api/student/attempts/${attemptId}/autosave`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              questionId: currentQ.id,
                              language: lang,
                              selectedLanguage: lang,
                            }),
                          }).catch(() => {});
                        }
                      };

                      if (!isModified) {
                        persistSessionLang(true);
                      } else {
                        setPendingLangSwitch({ questionId: currentQ.id, targetLang: lang });
                      }
                    }}
                  >
                    {(currentQ.allowedLanguages.length ? currentQ.allowedLanguages : exam?.allowedLanguages || ["python"]).map((l) => (
                      <option key={l} value={l}>{LANGUAGE_LABELS[l] || l}</option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const body = currentQ.templates[currentAns.language]?.bodyCode ?? "";
                      setAnswers((p) => ({ ...p, [currentQ.id]: { ...currentAns, code: body } }));
                    }}
                    title="Reset to starter template"
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reset
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-testid="format-code-btn"
                    onClick={() => {
                      const formatted = formatSourceCode(currentAns.code, currentAns.language);
                      setAnswers((p) => ({ ...p, [currentQ.id]: { ...currentAns, code: formatted } }));
                    }}
                    title="Format Code"
                  >
                    <Wand2 className="h-3.5 w-3.5 mr-1" /> Format
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setLayoutMode(layoutMode === "editor_expanded" ? "normal" : "editor_expanded")}
                    title={layoutMode === "editor_expanded" ? "Restore Editor" : "Expand Editor"}
                  >
                    {layoutMode === "editor_expanded" ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" disabled={runningJob || editorReadOnly} onClick={() => handleRun(false)}>
                    {runningJob && runningMode === "run" ? (
                      <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin mr-1" />
                    ) : (
                      <Play className="h-3.5 w-3.5 mr-1" />
                    )}
                    {runningJob && runningMode === "run" ? (execStage || "Running...") : "Run Samples"}
                  </Button>
                  <Button size="sm" disabled={runningJob || editorReadOnly} onClick={handleSubmitCode}>
                    {runningJob && runningMode === "submit" ? (
                      <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin mr-1" />
                    ) : (
                      <Send className="h-3.5 w-3.5 mr-1" />
                    )}
                    {runningJob && runningMode === "submit" ? "Submitting..." : "Submit Code"}
                  </Button>
                </div>
              </div>

              <div
                data-testid="editor-panel"
                style={{
                  height:
                    layoutMode === "editor_expanded"
                      ? "85%"
                      : layoutMode === "output_expanded"
                      ? "20%"
                      : `${editorPct}%`,
                }}
                className="min-h-0 shrink-0 flex flex-col"
              >
                {currentQ.questionSpec?.executionMode === "FUNCTION" && (
                  <div
                    data-testid="function-mode-banner"
                    className="shrink-0 px-3 py-1.5 text-[11px] bg-primary/10 border-b border-primary/20 text-foreground flex items-center justify-between gap-2"
                  >
                    <span>
                      Complete the function below. Input handling and data structure construction are provided automatically.
                    </span>
                    <span className="font-mono text-[10px] text-primary shrink-0">
                      {currentQ.questionSpec.functionName}(...)
                    </span>
                  </div>
                )}
                <div className="flex-1 min-h-0">
                <Editor
                  height="100%"
                  theme={resolvedTheme === "dark" ? "vs-dark" : "light"}
                  language={monacoLang}
                  value={currentAns.code}
                  onMount={handleMonacoMount}
                  onChange={(v) =>
                    setAnswers((p) => ({
                      ...p,
                      [currentQ.id]: { ...currentAns, code: v ?? "" },
                    }))
                  }
                  options={{
                    automaticLayout: true,
                    minimap: { enabled: false },
                    quickSuggestions: false,
                    suggestOnTriggerCharacters: false,
                    inlineSuggest: { enabled: false },
                    contextmenu: !disableCopyPaste,
                    dragAndDrop: !disableCopyPaste,
                    wordWrap: disableWordWrap ? "off" : "on",
                    readOnly: editorReadOnly,
                    domReadOnly: editorReadOnly,
                    fontSize: 13,
                    tabSize: 4,
                    autoIndent: "full",
                    matchBrackets: "always",
                    autoClosingBrackets: "always",
                    scrollBeyondLastLine: false,
                    smoothScrolling: true,
                  }}
                />
                </div>
              </div>

              {/* Vertical Draggable Splitter */}
              <div
                data-testid="splitter-vertical"
                onMouseDown={startVerticalDrag}
                className="h-1.5 bg-border hover:bg-primary/50 cursor-row-resize shrink-0"
                title="Drag to resize editor and output"
              />

              <div data-testid="output-panel" className="flex-1 p-3 overflow-y-auto bg-muted/10 min-h-[100px]">
                <Tabs value={outputTab} onValueChange={(v) => setOutputTab(v as "output" | "custom" | "history")}>
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <TabsList className="h-8">
                      <TabsTrigger value="output" className="text-xs">Test Result</TabsTrigger>
                      <TabsTrigger value="custom" className="text-xs">Custom Input</TabsTrigger>
                      <TabsTrigger value="history" className="text-xs">Submissions ({submissions.filter((s) => s.questionId === currentQ.id).length})</TabsTrigger>
                    </TabsList>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setLayoutMode(layoutMode === "output_expanded" ? "normal" : "output_expanded")}
                    >
                      {layoutMode === "output_expanded" ? "Restore Output" : "Expand Output"}
                    </Button>
                  </div>
                  <TabsContent value="output">
                    {runningJob ? (
                      <div data-testid="execution-progress" className="flex items-center gap-2.5 text-xs text-muted-foreground p-3 rounded-lg border border-border bg-muted/40">
                        <Loader2 className="h-4 w-4 motion-safe:animate-spin text-primary shrink-0" />
                        <div>
                          <div className="font-medium text-foreground">
                            {qExecState?.mode === "submit" ? "Submitting..." : execStage || "Preparing Environment"}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {qExecState?.mode === "submit"
                              ? "Saving your code securely..."
                              : "Executing sample test cases..."}
                          </div>
                        </div>
                      </div>
                    ) : !jobOutput ? (
                      <p className="text-xs text-muted-foreground py-2">Click <strong>Run Samples</strong> to test against visible examples or <strong>Submit Code</strong> to evaluate all test cases.</p>
                    ) : jobOutput.error ? (
                      <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 p-3 rounded-lg">{String(jobOutput.error)}</div>
                    ) : (
                      <div className="space-y-3 text-xs" data-testid="execution-result-panel">
                        {(() => {
                          const rawResults = (Array.isArray(jobOutput.results) ? jobOutput.results : []) as {
                            caseNumber?: number;
                            isHidden?: boolean;
                            verdict: string;
                            runtimeMs?: number;
                            memoryMb?: number;
                            input?: string;
                            expectedOutput?: string;
                            actualOutput?: string;
                            stderr?: string;
                            errorCategory?: string;
                          }[];
                          const summaryVerdict =
                            (jobOutput.verdict as string | undefined) ||
                            (jobOutput.compileError ? "Compilation Error" : undefined) ||
                            rawResults.find((r) => r.verdict !== "Accepted")?.verdict ||
                            (rawResults.length > 0 ? "Accepted" : "Completed");
                          const isAccepted = summaryVerdict === "Accepted";
                          const isSubmitAck =
                            jobOutput.type === "SUBMIT" ||
                            summaryVerdict === "Submitted" ||
                            summaryVerdict === "Pending Evaluation" ||
                            summaryVerdict === "Queued";
                          const activeCase = rawResults[Math.min(selectedCaseIdx, Math.max(0, rawResults.length - 1))];

                          return (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    data-testid="execution-verdict"
                                    className={`ef-pop-check inline-flex items-center gap-1.5 text-sm font-bold ${
                                      isAccepted || isSubmitAck
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-destructive"
                                    }`}
                                  >
                                    {isAccepted || isSubmitAck ? (
                                      <CheckCircle2 className="h-4 w-4" />
                                    ) : (
                                      <XCircle className="h-4 w-4" />
                                    )}
                                    {isSubmitAck
                                      ? "Problem Successfully Submitted!"
                                      : summaryVerdict}
                                  </span>
                                  {!isSubmitAck && jobOutput.browserPreview === true && <Badge variant="outline">Browser preview · not an official grade</Badge>}
                                  {!isSubmitAck && typeof jobOutput.passedTests === "number" && (
                                    <Badge variant="outline">
                                      {jobOutput.passedTests}/{String(jobOutput.totalTests)} passed
                                    </Badge>
                                  )}
                                  {!isSubmitAck && typeof jobOutput.score === "number" && (
                                    <Badge variant="secondary">
                                      Score: {jobOutput.score}/{String(jobOutput.maxMarks ?? "")}
                                    </Badge>
                                  )}
                                </div>
                                {!isSubmitAck && typeof jobOutput.runtimeMs === "number" && (
                                  <span className="text-[11px] text-muted-foreground">Runtime: {jobOutput.runtimeMs} ms</span>
                                )}
                              </div>

                              {activeDiagnostics.length > 0 && (
                                <div className="space-y-1.5" data-testid="compiler-diagnostics">
                                  {activeDiagnostics.map((d, di) => (
                                    <div
                                      key={di}
                                      className="flex items-start justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-destructive"
                                    >
                                      <div className="space-y-0.5">
                                        <div className="font-semibold">
                                          {d.errorType || "Error"}
                                          {d.file ? ` in ${d.file}` : ""}
                                        </div>
                                        <div className="font-mono text-[11px] whitespace-pre-wrap">{d.message}</div>
                                      </div>
                                      {typeof d.line === "number" && (
                                        <button
                                          type="button"
                                          onClick={() => jumpToEditorLine(d.line!, d.column ?? 1)}
                                          className="shrink-0 rounded bg-destructive text-destructive-foreground px-2 py-0.5 text-[11px] font-mono hover:opacity-90"
                                        >
                                          Line {d.line}{d.column ? `:${d.column}` : ""}
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {jobOutput.compileError ? (
                                <pre
                                  data-testid="compile-error-raw"
                                  className="font-mono text-[11px] text-destructive bg-destructive/10 border border-destructive/20 p-2.5 rounded-md whitespace-pre-wrap overflow-x-auto"
                                >
                                  {String(jobOutput.compileError)}
                                </pre>
                              ) : null}

                              {rawResults.length > 0 && (
                                <div className="space-y-2.5">
                                  <div className="flex flex-wrap gap-1.5">
                                    {rawResults.map((r, idx) => {
                                      const ok = r.verdict === "Accepted";
                                      const active = idx === Math.min(selectedCaseIdx, rawResults.length - 1);
                                      return (
                                        <button
                                          key={idx}
                                          type="button"
                                          onClick={() => setSelectedCaseIdx(idx)}
                                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                                            active
                                              ? "border-primary bg-primary/10 text-foreground"
                                              : "border-border bg-background hover:bg-muted/50 text-muted-foreground"
                                          }`}
                                        >
                                          <span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-emerald-500" : "bg-destructive"}`} />
                                          {r.isHidden ? `Hidden #${r.caseNumber ?? idx + 1}` : `Case ${r.caseNumber ?? idx + 1}`}
                                        </button>
                                      );
                                    })}
                                  </div>

                                  {activeCase && (
                                    <div className="border border-border rounded-lg p-3 bg-background space-y-2.5">
                                      <div className="flex items-center justify-between">
                                        <span className="font-semibold">
                                          {activeCase.isHidden
                                            ? `Hidden Test #${activeCase.caseNumber ?? selectedCaseIdx + 1}`
                                            : activeCase.expectedOutput === undefined ? "Custom Input" : `Sample Test #${activeCase.caseNumber ?? selectedCaseIdx + 1}`}
                                        </span>
                                        <div className="flex items-center gap-2">
                                          {activeCase.errorCategory && (
                                            <Badge variant="outline" className="text-destructive border-destructive/40">
                                              {activeCase.errorCategory}
                                            </Badge>
                                          )}
                                          <span className="text-muted-foreground">{activeCase.runtimeMs ?? 0} ms</span>
                                          <Badge variant={activeCase.verdict === "Accepted" ? "success" : "destructive"}>
                                            {activeCase.verdict}
                                          </Badge>
                                        </div>
                                      </div>

                                      {activeCase.isHidden ? (
                                        <p className="text-[11px] text-muted-foreground">
                                          Hidden test case inputs and expected outputs are protected and evaluated securely on the server.
                                        </p>
                                      ) : (
                                        <div className="space-y-2">
                                          {activeCase.input !== undefined && (
                                            <div>
                                              <div className="text-[11px] font-medium text-muted-foreground mb-0.5">Input</div>
                                              <pre className="font-mono bg-muted/60 p-2 rounded border border-border/60 whitespace-pre overflow-x-auto">
                                                {activeCase.input || "(empty)"}
                                              </pre>
                                            </div>
                                          )}
                                          <div className={activeCase.expectedOutput !== undefined ? "grid md:grid-cols-2 gap-2" : ""}>
                                            {activeCase.actualOutput !== undefined && (
                                              <div>
                                                <div className="text-[11px] font-medium text-muted-foreground mb-0.5">Your Output</div>
                                                <pre className="font-mono bg-muted/60 p-2 rounded border border-border/60 whitespace-pre-wrap overflow-x-auto">
                                                  {activeCase.actualOutput || "(empty output)"}
                                                </pre>
                                              </div>
                                            )}
                                            {activeCase.expectedOutput !== undefined && (
                                              <div>
                                                <div className="text-[11px] font-medium text-muted-foreground mb-0.5">Expected Output</div>
                                                <pre className="font-mono bg-muted/60 p-2 rounded border border-border/60 whitespace-pre-wrap overflow-x-auto">
                                                  {activeCase.expectedOutput || "(empty)"}
                                                </pre>
                                              </div>
                                            )}
                                          </div>
                                          {activeCase.stderr && (
                                            <div>
                                              <div className="text-[11px] font-medium text-destructive mb-0.5">Standard Error</div>
                                              <pre className="font-mono text-destructive bg-destructive/10 p-2 rounded border border-destructive/20 whitespace-pre overflow-x-auto">
                                                {activeCase.stderr}
                                              </pre>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    )}
                  </TabsContent>
                  <TabsContent value="custom" className="space-y-2">
                    <p className="text-xs text-muted-foreground">Enter input exactly as the question requires. Spaces and blank lines are preserved.</p>
                    <Textarea rows={5} wrap="off" spellCheck={false} className="font-mono text-xs whitespace-pre overflow-x-auto" placeholder="Enter custom stdin..." value={customInput} onChange={(e) => setCustomInput(e.target.value)} />
                    <Button size="sm" variant="outline" disabled={runningJob || editorReadOnly || currentAns.language === "sql"} onClick={() => handleRun(true)}>
                      Run Custom Input
                    </Button>
                  </TabsContent>
                  <TabsContent value="history">
                    <div className="space-y-1.5" data-testid="submission-history-list">
                      {(() => {
                        const qSubs = submissions.filter((s) => s.questionId === currentQ.id);
                        if (qSubs.length === 0) {
                          return <p className="text-xs text-muted-foreground py-2">No submissions yet for this question.</p>;
                        }
                        return qSubs.map((s, i) => {
                          const num = s.submissionSeq ?? qSubs.length - i;
                          const ts = s.submittedAt ? new Date(s.submittedAt).toLocaleTimeString() : "";
                          return (
                            <div key={s.id || i} className="flex items-center justify-between text-xs border border-border rounded px-2.5 py-1.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-semibold text-muted-foreground">#{num}</span>
                                <span className="font-medium uppercase">{s.language}</span>
                                {ts && <span className="text-[11px] text-muted-foreground font-mono">{ts}</span>}
                              </div>
                              <Badge variant="outline" className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                                Submitted
                              </Badge>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </TabsContent>
                </Tabs>
              </div>
            </>
          ) : (
            <div className="p-6 space-y-4 overflow-y-auto">
              {currentQ.type === "SHORT_ANSWER" ? (
                <Textarea
                  rows={5}
                  placeholder="Type your answer..."
                  value={currentAns.textAnswer}
                  onChange={(e) => {
                    const next = { ...currentAns, textAnswer: e.target.value, answered: e.target.value.trim().length > 0 };
                    setAnswers((p) => ({ ...p, [currentQ.id]: next }));
                  }}
                />
              ) : (
                <div className="space-y-2">
                  {currentQ.mcqOptions.map((opt) => {
                    const checked = currentAns.selectedOptionIds.includes(opt.id);
                    return (
                      <label key={opt.id} className="flex items-center gap-3 border border-border rounded-lg p-3 cursor-pointer hover:bg-muted/40">
                        <input
                          type={currentQ.type === "MCQ_SINGLE" ? "radio" : "checkbox"}
                          name={`mcq-${currentQ.id}`}
                          checked={checked}
                          onChange={() => {
                            const nextIds =
                              currentQ.type === "MCQ_SINGLE"
                                ? [opt.id]
                                : checked
                                ? currentAns.selectedOptionIds.filter((id) => id !== opt.id)
                                : [...currentAns.selectedOptionIds, opt.id];
                            const next = { ...currentAns, selectedOptionIds: nextIds, answered: nextIds.length > 0 };
                            setAnswers((p) => ({ ...p, [currentQ.id]: next }));
                            saveAnswer(currentQ.id, next);
                          }}
                        />
                        <span className="text-sm">{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
              <Button size="sm" variant="outline" onClick={() => saveAnswer(currentQ.id, currentAns)}>
                <Check className="h-4 w-4" /> Save Answer
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Final Submit Confirmation Modal */}
      {pendingLangSwitch && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" data-testid="lang-switch-modal">
          <div className="bg-card border border-border rounded-lg p-6 max-w-md w-full space-y-4">
            <h3 className="text-lg font-bold">Switch Programming Language?</h3>
            <p className="text-sm text-muted-foreground">
              You have custom code in the editor. Switching to {LANGUAGE_LABELS[pendingLangSwitch.targetLang] || pendingLangSwitch.targetLang} can replace your code with the starter template.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setPendingLangSwitch(null)}>Cancel</Button>
              <Button
                variant="secondary"
                onClick={() => {
                  const { questionId, targetLang } = pendingLangSwitch;
                  setExamLanguage(targetLang);
                  if (typeof window !== "undefined" && attemptId) {
                    window.sessionStorage.setItem(`examforge_lang_${attemptId}`, targetLang);
                  }
                  setAnswers((p) => {
                    const next = { ...p, [questionId]: { ...p[questionId], language: targetLang } };
                    for (const qItem of questions) {
                      if (qItem.id !== questionId && qItem.type === "CODING" && next[qItem.id]) {
                        const st = next[qItem.id];
                        const stTpl = (qItem.templates[st.language]?.bodyCode ?? "").trim();
                        if (st.code.trim().length === 0 || st.code.trim() === stTpl) {
                          next[qItem.id] = { ...st, language: targetLang, code: qItem.templates[targetLang]?.bodyCode ?? "" };
                        }
                      }
                    }
                    return next;
                  });
                  if (attemptId) {
                    fetch(`/api/student/attempts/${attemptId}/autosave`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ questionId, language: targetLang, selectedLanguage: targetLang }),
                    }).catch(() => {});
                  }
                  setPendingLangSwitch(null);
                }}
              >
                Keep Current Code
              </Button>
              <Button
                variant="destructive"
                data-testid="confirm-replace-template-btn"
                onClick={() => {
                  const { questionId, targetLang } = pendingLangSwitch;
                  const body = currentQ?.templates[targetLang]?.bodyCode ?? "";
                  setExamLanguage(targetLang);
                  if (typeof window !== "undefined" && attemptId) {
                    window.sessionStorage.setItem(`examforge_lang_${attemptId}`, targetLang);
                  }
                  setAnswers((p) => {
                    const next = { ...p, [questionId]: { ...p[questionId], language: targetLang, code: body } };
                    for (const qItem of questions) {
                      if (qItem.id !== questionId && qItem.type === "CODING" && next[qItem.id]) {
                        const st = next[qItem.id];
                        const stTpl = (qItem.templates[st.language]?.bodyCode ?? "").trim();
                        if (st.code.trim().length === 0 || st.code.trim() === stTpl) {
                          next[qItem.id] = { ...st, language: targetLang, code: qItem.templates[targetLang]?.bodyCode ?? "" };
                        }
                      }
                    }
                    return next;
                  });
                  if (attemptId) {
                    fetch(`/api/student/attempts/${attemptId}/autosave`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ questionId, language: targetLang, selectedLanguage: targetLang, code: body }),
                    }).catch(() => {});
                  }
                  setPendingLangSwitch(null);
                }}
              >
                Replace with Template
              </Button>
            </div>
          </div>
        </div>
      )}

      {deadlineReached && !timeExpiredAutoSubmitted && !finalSubmitDone && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-6">
          <div className="bg-card border border-border rounded-xl p-6 max-w-md w-full text-center space-y-3">
            <Loader2 className="h-8 w-8 mx-auto animate-spin" />
            <h3 className="text-lg font-bold">Exam time expired</h3><p className="text-sm">{timeoutMessage}</p>
          </div>
        </div>
      )}
      {timeExpiredAutoSubmitted && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div
            data-testid="auto-submit-expired-modal"
            className="bg-card border border-border rounded-xl p-6 max-w-md w-full text-center space-y-4"
          >
            <CheckCircle2 className="h-12 w-12 text-emerald-500 mx-auto" />
            <h3 className="text-lg font-bold">Exam Time Expired</h3>
            <p className="text-sm text-muted-foreground">
              Time is up! Your exam has been automatically submitted successfully.
            </p>
            <Button onClick={() => router.push("/student")}>Return to Student Portal</Button>
          </div>
        </div>
      )}

      {confirmFinal && (!deadlineReached || finalSubmitDone) && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-lg p-6 max-w-md w-full space-y-4">
            {finalSubmitDone ? (
              <div className="text-center space-y-3 py-4">
                <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto motion-safe:animate-bounce" />
                <h3 className="text-lg font-bold">Exam Submitted</h3>
                <p className="text-sm text-muted-foreground">
                  Your final submission has been locked and recorded. Redirecting to Student Portal...
                </p>
              </div>
            ) : (
              <>
                <h3 className="text-lg font-bold">Confirm Final Submission</h3>
                <p className="text-sm text-muted-foreground">
                  Once submitted, your exam attempt will be locked. Results will be visible once published by your instructor.
                </p>
                {finalSubmitError && (
                  <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded p-2.5">
                    {finalSubmitError}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="outline" disabled={submittingFinal} onClick={() => setConfirmFinal(false)}>Cancel</Button>
                  <Button variant="destructive" disabled={submittingFinal} onClick={handleFinalSubmit}>
                    {submittingFinal ? (
                      <><Loader2 className="h-4 w-4 motion-safe:animate-spin mr-1.5" /> Submitting Exam...</>
                    ) : (
                      "Submit Exam"
                    )}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

