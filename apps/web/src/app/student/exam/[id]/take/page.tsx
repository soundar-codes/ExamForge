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
import { generateDiagramFromSample } from "@/lib/coding-engine/diagram-generator";
import type { CanonicalQuestionSpec } from "@/lib/coding-engine/types";
import { AlgorithmAnimator, GifMediaCard, type QuestionMediaItem } from "@/components/AlgorithmAnimator";
import type { AnimationConfig } from "@/lib/coding-engine/animation-engine";
import { HintPanel } from "@/components/HintPanel";
import type { QuestionHintConfig } from "@/lib/coding-engine/hint-generator";
import {
  LANGUAGE_LABELS,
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
  constraints?: string;
  ioFormat?: string;
  difficulty: string;
  topic: string;
  marks: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  allowedLanguages: SupportedLanguage[];
  executionMode?: "FUNCTION" | "STDIO";
  schemaVersion?: number;
  harnessVersion?: string;
  questionCategory?: string;
  dataStructures?: string[];
  functionName?: string | null;
  parametersJson?: CanonicalQuestionSpec["parameters"];
  returnType?: CanonicalQuestionSpec["returnType"];
  comparisonMode?: CanonicalQuestionSpec["comparisonMode"];
  floatTolerance?: number;
  diagramConfig?: CanonicalQuestionSpec["diagramConfig"];
  customCheckerConfig?: { designMethods?: CanonicalQuestionSpec["designMethods"] } | null;
  animationConfig?: AnimationConfig | null;
  hintConfig?: QuestionHintConfig | null;
  mediaAssets?: QuestionMediaItem[];
  customInputAllowed?: boolean;
  sqlDialect?: string | null;
  sqlSchema?: string | null;
  sqlSeedData?: string | null;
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
  const [error, setError] = useState("");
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
  const [hintOpenByQ, setHintOpenByQ] = useState<Record<string, boolean>>({});
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [customInput, setCustomInput] = useState("");
  const [outputTab, setOutputTab] = useState<"output" | "custom" | "history">("output");
  const [selectedCaseIdx, setSelectedCaseIdx] = useState(0);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const monacoRef = useRef<Parameters<OnMount>[1] | null>(null);
  const [execStateByQ, setExecStateByQ] = useState<
    Record<string, { running: boolean; mode: "run" | "submit" | null; stage: string | null }>
  >({});
  const [jobOutputByQ, setJobOutputByQ] = useState<Record<string, Record<string, unknown> | null>>({});
  const [submissions, setSubmissions] = useState<
    { id: string; questionId: string; language: string; verdict: string; passedTests: number; totalTests: number; score: number; runtimeMs: number }[]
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
  const activeJobByQRef = useRef<Record<string, string | null>>({});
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

  // Initialize attempt
  useEffect(() => {
    async function init() {
      try {
        const res = await fetch(`/api/student/exams/${examId}/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            deviceFingerprint: `${navigator.platform}:${screen.width}x${screen.height}`,
          }),
        });
        const data = await res.json();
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
          setError(data.error || "Unable to start exam");
          setLoading(false);
          return;
        }

        setExam(data.exam);
        setAttemptId(data.attempt.id);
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
        expiresAtRef.current = new Date(data.attempt.expiresAt).getTime();
        const eligibleMs = data.attempt.eligibleSubmitAt
          ? new Date(data.attempt.eligibleSubmitAt).getTime()
          : new Date(data.attempt.startedAt).getTime() + (data.exam.durationMinutes * 60 * 1000) / 2;
        eligibleSubmitAtRef.current = eligibleMs;
        setRemainingSec(Math.max(0, Math.floor((expiresAtRef.current - data.serverTime) / 1000)));
        setHalfTimeRemainingSec(Math.max(0, Math.ceil((eligibleMs - data.serverTime) / 1000)));

        const storedSessionLang =
          typeof window !== "undefined"
            ? (window.sessionStorage.getItem(`examforge_lang_${data.attempt.id}`) as SupportedLanguage | null)
            : null;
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
        setAnswers(map);
        setLoading(false);
        const langsToWarm = Array.isArray(data?.exam?.allowedLanguages) && data.exam.allowedLanguages.length > 0
          ? data.exam.allowedLanguages
          : ["python", "cpp", "c", "java"];
        preloadBrowserRuntimes(langsToWarm).catch(() => {});
      } catch {
        setError("Failed to load exam");
        setLoading(false);
      }
    }
    init();
  }, [examId]);

  // Lightweight live network status monitor (never touches timer/autosave/proctoring)
  useEffect(() => {
    let active = true;
    async function probe() {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        if (active) setNetStatus((prev) => ({ ...prev, state: "offline" }));
        return;
      }
      if (typeof document !== "undefined" && document.hidden) return;
      const t0 = performance.now();
      const ctrl = new AbortController();
      const tId = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch("/api/ping", { cache: "no-store", signal: ctrl.signal });
        clearTimeout(tId);
        const ms = Math.round(performance.now() - t0);
        const conn = (navigator as unknown as { connection?: { downlink?: number } }).connection;
        const estMbps = typeof conn?.downlink === "number" ? conn.downlink : null;
        if (active && res.ok) {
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
        clearTimeout(tId);
        if (active) setNetStatus((prev) => ({ ...prev, state: navigator.onLine ? "reconnecting" : "offline" }));
      }
    }
    probe();
    const id = setInterval(probe, 20000);
    const onOffline = () => active && setNetStatus((prev) => ({ ...prev, state: "offline" }));
    const onOnline = () => {
      if (active) setNetStatus((prev) => ({ ...prev, state: "reconnecting" }));
      probe();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      active = false;
      clearInterval(id);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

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

  // Server-synced monotonic countdown timer (re-syncs on visibility/reconnect/30s)
  useEffect(() => {
    if (!attemptId) return;
    const syncServerClock = async () => {
      try {
        const t0 = Date.now();
        const res = await fetch("/api/health", { cache: "no-store" });
        if (!res.ok) return;
        const d = await res.json();
        if (typeof d?.ts === "number") {
          const rttHalf = Math.round((Date.now() - t0) / 2);
          const serverNow = d.ts + rttHalf;
          clockOffsetRef.current = serverNow - Date.now();
          serverSyncRef.current = { serverMs: serverNow, perfMs: performance.now() };
        }
      } catch {
        // Keep existing offset if offline
      }
    };
    const tick = () => {
      const sync = serverSyncRef.current;
      const serverNow = sync
        ? sync.serverMs + (performance.now() - sync.perfMs)
        : Date.now() + clockOffsetRef.current;
      const diff = Math.max(0, Math.floor((expiresAtRef.current - serverNow) / 1000));
      const halfDiff = eligibleSubmitAtRef.current
        ? Math.max(0, Math.ceil((eligibleSubmitAtRef.current - serverNow) / 1000))
        : 0;
      setRemainingSec(diff);
      setHalfTimeRemainingSec(halfDiff);
      if (diff <= 0) {
        clearInterval(interval);
        setTimeExpiredAutoSubmitted(true);
        fetch(`/api/student/attempts/${attemptId}/final-submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "TIMEOUT" }),
        }).finally(() => {
          setTimeout(() => router.push("/student"), 2500);
        });
      }
    };
    const interval = setInterval(tick, 1000);
    const syncInterval = setInterval(syncServerClock, 30000);
    const onVisOrOnline = () => {
      if (document.visibilityState === "visible") {
        void syncServerClock().then(tick);
      }
    };
    document.addEventListener("visibilitychange", onVisOrOnline);
    window.addEventListener("online", onVisOrOnline);
    return () => {
      clearInterval(interval);
      clearInterval(syncInterval);
      document.removeEventListener("visibilitychange", onVisOrOnline);
      window.removeEventListener("online", onVisOrOnline);
    };
  }, [attemptId, router]);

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
      if (payload?.jobId && activeJobByQRef.current[targetQId] === String(payload.jobId)) {
        activeJobByQRef.current[targetQId] = null;
      }
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: { running: false, mode: null, stage: "Completed" },
      }));
      setJobOutputByQ((prev) => ({ ...prev, [targetQId]: payload }));
      if (payload.type === "SUBMIT" && payload.submissionId) {
        setSubmissions((prev) =>
          prev.some((x) => x.id === payload.submissionId) ? prev : [payload, ...prev]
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
      s.emit("student:heartbeat", {
        examId: exam.id,
        attemptId,
        currentQuestionIndex: currentIdx,
        answeredCount,
      });
    }, 10_000);

    return () => {
      clearInterval(hb);
      s.disconnect();
    };
  }, [attemptId, exam, currentIdx, router]);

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
          const okData = await res.json().catch(() => null);
          if (typeof okData?.serverTime === "number") {
            serverSyncRef.current = { serverMs: okData.serverTime, perfMs: performance.now() };
            clockOffsetRef.current = okData.serverTime - Date.now();
          }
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
    const t = setInterval(() => {
      if (isSuspendedSecurityState(securityStateRef.current)) return;
      const st = answersRef.current[currentQ.id];
      if (st) saveAnswer(currentQ.id, st, 5);
    }, 5000);
    return () => clearInterval(t);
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
          if (model && videoRef.current.readyState >= 2) {
            const preds = await model.detect(videoRef.current).catch(() => []);
            processDetections(preds);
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

  async function pollJob(jobId: string, mode: "run" | "submit", targetQId: string) {
    activeJobByQRef.current[targetQId] = jobId;
    setExecStateByQ((prev) => ({
      ...prev,
      [targetQId]: { running: true, mode, stage: mode === "run" ? "Queued" : "Submitting Code" },
    }));
    let consecutiveErrors = 0;
    try {
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 700));
        if (activeJobByQRef.current[targetQId] !== jobId) return;
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 8000);
          const res = await fetch(`/api/student/jobs/${jobId}`, { signal: ctrl.signal });
          clearTimeout(timer);
          if (activeJobByQRef.current[targetQId] !== jobId) return;

          if (!res.ok) {
            consecutiveErrors++;
            if (res.status === 404 || consecutiveErrors >= 3) {
              const errData = await res.json().catch(() => ({}));
              setJobOutputByQ((prev) => ({
                ...prev,
                [targetQId]: { questionId: targetQId, error: errData?.error || "Execution job unavailable. Please try again." },
              }));
              return;
            }
            continue;
          }
          consecutiveErrors = 0;
          const d = await res.json();
          if (d.status === "waiting" || d.status === "delayed") {
            setExecStateByQ((prev) => ({
              ...prev,
              [targetQId]: { running: true, mode, stage: mode === "run" ? "Queued" : "Queued for Evaluation" },
            }));
          } else if (d.status === "active") {
            setExecStateByQ((prev) => ({
              ...prev,
              [targetQId]: {
                running: true,
                mode,
                stage: mode === "run" ? "Preparing Environment & Running" : "Running Hidden Test Cases",
              },
            }));
          } else if (d.status === "completed" && d.result) {
            activeJobByQRef.current[targetQId] = null;
            setExecStateByQ((prev) => ({
              ...prev,
              [targetQId]: { running: false, mode: null, stage: mode === "run" ? "Completed" : "Submission Completed" },
            }));
            setJobOutputByQ((prev) => ({ ...prev, [targetQId]: d.result }));
            if (d.result.type === "SUBMIT" && d.result.submissionId) {
              setSubmissions((prev) =>
                prev.some((x) => x.id === d.result.submissionId) ? prev : [d.result, ...prev]
              );
            }
            return;
          } else if (d.status === "failed") {
            activeJobByQRef.current[targetQId] = null;
            setJobOutputByQ((prev) => ({
              ...prev,
              [targetQId]: { questionId: targetQId, error: d.failedReason || "Execution failed" },
            }));
            return;
          }
        } catch {
          consecutiveErrors++;
          if (consecutiveErrors >= 4) {
            setJobOutputByQ((prev) => ({
              ...prev,
              [targetQId]: { questionId: targetQId, error: "Network error while checking execution status." },
            }));
            return;
          }
        }
      }
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: { questionId: targetQId, error: "Execution timed out waiting for worker response. Please try again." },
      }));
    } finally {
      if (activeJobByQRef.current[targetQId] === jobId) {
        activeJobByQRef.current[targetQId] = null;
      }
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: {
          running: false,
          mode: null,
          stage:
            prev[targetQId]?.stage === "Completed" || prev[targetQId]?.stage === "Submission Completed"
              ? prev[targetQId].stage
              : "Failed",
        },
      }));
    }
  }

  async function handleRun(useCustom: boolean) {
    if (!currentQ || !currentAns || execStateByQ[currentQ.id]?.running) return;
    const targetQId = currentQ.id;
    setOutputTab("output");
    setSelectedCaseIdx(0);
    setExecStateByQ((prev) => ({
      ...prev,
      [targetQId]: { running: true, mode: "run", stage: "Running in Browser" },
    }));
    setJobOutputByQ((prev) => ({ ...prev, [targetQId]: null }));
    try {
      const casesToRun = useCustom
        ? [{ id: "custom", input: customInput }]
        : (currentQ.sampleCases ?? []).map((sc, i) => ({
            id: sc.id || `sample-${i + 1}`,
            input: sc.input,
            expectedOutput: sc.expectedOutput,
          }));
      if (casesToRun.length === 0) {
        setJobOutputByQ((prev) => ({
          ...prev,
          [targetQId]: { questionId: targetQId, error: "No public sample test cases available. Use Custom Input to test." },
        }));
        setExecStateByQ((prev) => ({
          ...prev,
          [targetQId]: { running: false, mode: null, stage: "Completed" },
        }));
        return;
      }
      const qSpec: CanonicalQuestionSpec | null =
        currentQ.executionMode === "FUNCTION"
          ? {
              id: currentQ.id,
              title: currentQ.title,
              difficulty: currentQ.difficulty as CanonicalQuestionSpec["difficulty"],
              category: currentQ.questionCategory || "Algorithms",
              description: currentQ.statement,
              constraints: currentQ.constraints || "",
              executionMode: "FUNCTION",
              schemaVersion: currentQ.schemaVersion ?? 1,
              harnessVersion: currentQ.harnessVersion ?? "1.0.0",
              functionName: currentQ.functionName || "solve",
              parameters: currentQ.parametersJson || [],
              returnType: currentQ.returnType || "int",
              dataStructures: currentQ.dataStructures || [],
              comparisonMode: currentQ.comparisonMode || "EXACT_INT",
              floatTolerance: currentQ.floatTolerance,
              diagramConfig: currentQ.diagramConfig || { type: "none" },
              designClassName: currentQ.functionName || undefined,
              designMethods: currentQ.customCheckerConfig?.designMethods,
            }
          : null;
      const res = await runBrowserSampleCases({
        language: currentAns.language,
        code: currentAns.code,
        cases: casesToRun,
        timeLimitMs: currentQ.timeLimitMs,
        questionSpec: qSpec,
      });
      if (!res.supported || res.error) {
        setJobOutputByQ((prev) => ({
          ...prev,
          [targetQId]: { questionId: targetQId, error: res.error || "Browser runtime unsupported for this language." },
        }));
        return;
      }
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: {
          questionId: targetQId,
          type: "RUN",
          verdict: res.verdict,
          results: res.results,
        },
      }));
    } catch {
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: { questionId: targetQId, error: "Browser execution error." },
      }));
    } finally {
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: { running: false, mode: null, stage: "Completed" },
      }));
    }
  }

  async function handleSubmitCode() {
    if (!currentQ || !currentAns || execStateByQ[currentQ.id]?.running) return;
    const targetQId = currentQ.id;
    const idempotencyKey = `${attemptId}:${targetQId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    try {
      localStorage.setItem(
        `exam-draft-${attemptId}-${targetQId}`,
        JSON.stringify({ language: currentAns.language, code: currentAns.code, savedAt: Date.now() })
      );
    } catch {
      // Ignore storage quota errors
    }
    setOutputTab("output");
    setSelectedCaseIdx(0);
    setExecStateByQ((prev) => ({
      ...prev,
      [targetQId]: { running: true, mode: "submit", stage: "Saving Submission" },
    }));
    setJobOutputByQ((prev) => ({ ...prev, [targetQId]: null }));
    try {
      let res: Response | null = null;
      let data: Record<string, unknown> = {};
      for (let attempt = 0; attempt < 3; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 12000);
        try {
          res = await fetch(`/api/student/attempts/${attemptId}/submit-code`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: ctrl.signal,
            body: JSON.stringify({
              questionId: targetQId,
              language: currentAns.language,
              code: currentAns.code,
              idempotencyKey,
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
      if (!res || !res.ok || !data?.submissionId) {
        setJobOutputByQ((prev) => ({
          ...prev,
          [targetQId]: {
            questionId: targetQId,
            error: typeof data?.error === "string" ? data.error : `Failed to save submission (HTTP ${res?.status ?? 0}). Draft saved locally.`,
          },
        }));
        return;
      }
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: {
          questionId: targetQId,
          type: "SUBMIT",
          verdict: "Code Submitted — Evaluation Pending",
          submissionId: String(data.submissionId),
          submittedAt: data.submittedAt ? String(data.submittedAt) : undefined,
          message: typeof data.message === "string" ? data.message : "Code submitted successfully — evaluation pending.",
          results: [],
        },
      }));
      setSubmissions((prev) => [
        {
          id: String(data.submissionId),
          questionId: targetQId,
          language: currentAns.language,
          verdict: "PENDING_EVALUATION",
          passedTests: 0,
          totalTests: 0,
          score: 0,
          runtimeMs: 0,
        },
        ...prev,
      ]);
    } catch {
      setJobOutputByQ((prev) => ({
        ...prev,
        [targetQId]: { questionId: targetQId, error: "Network timeout or connection error while submitting code. Your draft is saved locally." },
      }));
    } finally {
      setExecStateByQ((prev) => ({
        ...prev,
        [targetQId]: { running: false, mode: null, stage: "Completed" },
      }));
    }
  }

  async function handleFinalSubmit() {
    if (submittingFinal) return;
    setSubmittingFinal(true);
    setFinalSubmitError(null);
    const res = await fetch(`/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "MANUAL" }),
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

  if (loading) return <div className="p-8 text-sm text-muted-foreground">Loading exam environment...</div>;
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
  if (error) return <div className="p-8 text-sm text-destructive">{error}</div>;
  if (!currentQ || !currentAns) return null;

  const qExecState = execStateByQ[currentQ.id];
  const runningJob = qExecState?.running ?? false;
  const runningMode = qExecState?.mode ?? null;
  const execStage = qExecState?.stage ?? null;
  const jobOutput = jobOutputByQ[currentQ.id] ?? null;

  const mins = Math.floor(remainingSec / 60);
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
  const editorReadOnly = isSuspended || timeExpiredAutoSubmitted || finalSubmitDone;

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
          <div className="flex items-center gap-1.5 font-mono text-sm font-semibold px-3 py-1 rounded bg-muted">
            <Clock className="h-4 w-4" />
            {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
          </div>
          <Button
            data-testid="final-submit-btn"
            size="sm"
            variant="destructive"
            disabled={!attemptId || editorReadOnly || halfTimeRemainingSec > 0}
            title={
              halfTimeRemainingSec > 0
                ? "Final submission unlocks after 50% of the exam duration has elapsed."
                : "Submit your exam"
            }
            onClick={() => {
              setFinalSubmitError(null);
              setConfirmFinal(true);
            }}
            className="gap-1.5"
          >
            <span>Final Submit</span>
            {halfTimeRemainingSec > 0 && (
              <span data-testid="half-time-countdown" className="inline-flex items-center gap-1 font-mono text-xs opacity-90">
                <Lock className="h-3 w-3" />
                {halfTimeRemainingSec >= 3600
                  ? `${Math.floor(halfTimeRemainingSec / 3600)}:${String(Math.floor((halfTimeRemainingSec % 3600) / 60)).padStart(2, "0")}:${String(halfTimeRemainingSec % 60).padStart(2, "0")}`
                  : `${String(Math.floor(halfTimeRemainingSec / 60)).padStart(2, "0")}:${String(halfTimeRemainingSec % 60).padStart(2, "0")}`}
              </span>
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
          <div className="p-2 border-b border-border flex flex-wrap gap-1.5 bg-muted/30">
            {questions.map((q, idx) => {
              const a = answers[q.id];
              const isCurr = idx === currentIdx;
              return (
                <button
                  key={q.id}
                  onClick={() => navigateToQuestion(idx)}
                  className={`h-8 w-8 rounded text-xs font-semibold border cursor-pointer ${
                    isCurr
                      ? "bg-primary text-primary-foreground border-primary"
                      : a?.flaggedForReview
                      ? "bg-amber-500/20 border-amber-500 text-amber-600"
                      : a?.answered
                      ? "bg-emerald-500/20 border-emerald-500 text-emerald-700"
                      : "bg-background border-border"
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {currentQ.hintConfig && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Need help understanding the problem?</span>
                <Button
                  size="sm"
                  variant={hintOpenByQ[currentQ.id] ? "default" : "outline"}
                  data-testid="show-hint-btn"
                  onClick={() => {
                    const nextOpen = !hintOpenByQ[currentQ.id];
                    setHintOpenByQ((p) => ({ ...p, [currentQ.id]: nextOpen }));
                    if (nextOpen && attemptId) {
                      fetch(`/api/student/attempts/${attemptId}/hint-usage`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ questionId: currentQ.id, hintLevel: 1 }),
                      }).catch(() => {});
                    }
                  }}
                >
                  {hintOpenByQ[currentQ.id] ? "Hide Hint" : "Show Hint"}
                </Button>
              </div>
            )}

            {currentQ.hintConfig && (
              <HintPanel
                open={Boolean(hintOpenByQ[currentQ.id])}
                onClose={() => setHintOpenByQ((p) => ({ ...p, [currentQ.id]: false }))}
                hintConfig={currentQ.hintConfig}
                sampleInput={currentQ.sampleCases?.[0]?.input}
                mediaAssets={currentQ.mediaAssets}
                onLogHintLevel={(level) => {
                  if (!attemptId) return;
                  fetch(`/api/student/attempts/${attemptId}/hint-usage`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ questionId: currentQ.id, hintLevel: level }),
                  }).catch(() => {});
                }}
              />
            )}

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

            {currentQ.diagramConfig && currentQ.diagramConfig.type !== "none" && currentQ.sampleCases?.[0] && (() => {
              const diag = generateDiagramFromSample(currentQ.diagramConfig, currentQ.sampleCases[0].input);
              if (!diag) return null;
              return (
                <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-1.5">
                  <div className="text-xs font-semibold text-muted-foreground">Sample 1 Data Structure Diagram</div>
                  <div
                    role="img"
                    aria-label={diag.altText}
                    dangerouslySetInnerHTML={{ __html: diag.svg }}
                  />
                  <div className="text-[11px] text-muted-foreground font-mono">{diag.altText}</div>
                </div>
              );
            })()}

            {currentQ.animationConfig && currentQ.animationConfig.algorithm !== "none" && (
              <AlgorithmAnimator
                config={currentQ.animationConfig}
                fallbackSampleInput={currentQ.sampleCases?.[0]?.input}
              />
            )}

            {currentQ.mediaAssets && currentQ.mediaAssets.length > 0 && (
              <div className="space-y-3">
                {currentQ.mediaAssets.map((item) => (
                  <GifMediaCard key={item.id} item={item} />
                ))}
              </div>
            )}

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
                    {runningJob && runningMode === "submit" ? (execStage || "Submitting...") : "Submit Code"}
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
                className="min-h-0 shrink-0"
              >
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
                      {(exam?.isPractice || currentQ.customInputAllowed) && (
                        <TabsTrigger value="custom" className="text-xs">Custom Input</TabsTrigger>
                      )}
                      <TabsTrigger value="history" className="text-xs">Submissions ({submissions.filter((s) => s.questionId === currentQ.id).length})</TabsTrigger>
                    </TabsList>
                    {(currentAns.language === "java" || examLanguage === "java") && (
                      <span className="text-[10px] text-muted-foreground px-1.5">Built with CheerpJ</span>
                    )}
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
                          <div className="font-medium text-foreground">{execStage || "Preparing Environment"}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {qExecState?.mode === "submit"
                              ? "Saving submission to server..."
                              : "Executing locally in isolated browser sandbox..."}
                          </div>
                        </div>
                      </div>
                    ) : !jobOutput ? (
                      <p className="text-xs text-muted-foreground py-2">Click <strong>Run Samples</strong> to test against visible examples in your browser or <strong>Submit Code</strong> to save your solution for post-exam evaluation.</p>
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
                          const isAccepted =
                            summaryVerdict === "Accepted" ||
                            summaryVerdict === "Sample Tests Passed" ||
                            summaryVerdict === "Custom Input Executed" ||
                            summaryVerdict === "Code Submitted — Evaluation Pending";
                          const activeCase = rawResults[Math.min(selectedCaseIdx, Math.max(0, rawResults.length - 1))];

                          return (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    data-testid="execution-verdict"
                                    className={`inline-flex items-center gap-1.5 text-sm font-bold ${
                                      isAccepted ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
                                    }`}
                                  >
                                    {isAccepted ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                                    {summaryVerdict}
                                  </span>
                                  {typeof jobOutput.passedTests === "number" && (
                                    <Badge variant="outline">
                                      {jobOutput.passedTests}/{String(jobOutput.totalTests)} passed
                                    </Badge>
                                  )}
                                  {typeof jobOutput.score === "number" && (
                                    <Badge variant="secondary">
                                      Score: {jobOutput.score}/{String(jobOutput.maxMarks ?? "")}
                                    </Badge>
                                  )}
                                </div>
                                {typeof jobOutput.runtimeMs === "number" && (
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
                                            : `Sample Test #${activeCase.caseNumber ?? selectedCaseIdx + 1}`}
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
                                              <pre className="font-mono bg-muted/60 p-2 rounded border border-border/60 whitespace-pre-wrap overflow-x-auto">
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
                                              <pre className="font-mono text-destructive bg-destructive/10 p-2 rounded border border-destructive/20 whitespace-pre-wrap overflow-x-auto">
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
                    <Textarea rows={3} className="font-mono text-xs" placeholder="Enter custom stdin..." value={customInput} onChange={(e) => setCustomInput(e.target.value)} />
                    <Button size="sm" variant="outline" disabled={runningJob} onClick={() => handleRun(true)}>
                      Run Custom Input
                    </Button>
                  </TabsContent>
                  <TabsContent value="history">
                    <div className="space-y-1">
                      {submissions
                        .filter((s) => s.questionId === currentQ.id)
                        .map((s, i) => (
                          <div key={s.id || i} className="flex items-center justify-between text-xs border border-border rounded px-2 py-1">
                            <span>{s.language} • {s.verdict}</span>
                            <span>{s.passedTests}/{s.totalTests} passed • {s.score} pts</span>
                          </div>
                        ))}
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

      {confirmFinal && (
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
