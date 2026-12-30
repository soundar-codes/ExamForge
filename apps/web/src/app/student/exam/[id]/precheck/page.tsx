"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { io } from "socket.io-client";
import { CheckCircle2, AlertTriangle, RefreshCw, Camera, Wifi, Monitor } from "lucide-react";
import { assessFrameSequence } from "@/lib/camera-quality";
import { preloadBrowserRuntimes } from "@/lib/browser-runner";
import { getRealtimeUrl } from "@/lib/env";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface ExamMeta {
  id: string;
  title: string;
  isPractice: boolean;
  durationMinutes: number;
  instructions: string;
}

export default function PrecheckPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const examId = params.id;

  const [exam, setExam] = useState<ExamMeta | null>(null);
  const [netStatus, setNetStatus] = useState<"idle" | "checking" | "pass" | "fail">("idle");
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [downloadMbps, setDownloadMbps] = useState<number>(0);
  const [wsOk, setWsOk] = useState(false);

  const [camStatus, setCamStatus] = useState<"idle" | "checking" | "pass" | "fail">("idle");
  const [camError, setCamError] = useState<string | null>(null);
  const [camConsent, setCamConsent] = useState(false);
  const [browserOk, setBrowserOk] = useState(false);
  const [workerSupported, setWorkerSupported] = useState(false);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [starting, setStarting] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  async function runNetworkCheck() {
    const rulesRes = await fetch("/api/student/rules", { cache: "no-store" }).catch(() => null);
    if (rulesRes && rulesRes.ok) {
      const rj = await rulesRes.json();
      if (!rj.accepted) {
        router.replace(`/rules?next=/student/exam/${examId}/precheck`);
        return;
      }
    }
    setNetStatus("checking");
    try {
      const rtts: number[] = [];
      let payloadBytes = 32768;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        const res = await fetch(`/api/student/exams/${examId}/precheck`, { cache: "no-store" });
        const dt = performance.now() - t0;
        rtts.push(dt);
        if (i === 0 && res.ok) {
          const data = await res.json();
          setExam(data.exam);
          payloadBytes = data.pingPayload?.length || 32768;
        }
      }
      const avgRtt = Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length);
      const mbps = Math.round(((payloadBytes * 8) / (Math.max(1, avgRtt) / 1000) / 1_000_000) * 100) / 100;
      setLatencyMs(avgRtt);
      setDownloadMbps(mbps);

      // Check Socket.IO connectivity
      const rtUrl = getRealtimeUrl();
      const wsConnected = await new Promise<boolean>((resolve) => {
        const s = io(rtUrl, { withCredentials: true, timeout: 3000, transports: ["websocket", "polling"] });
        const timer = setTimeout(() => {
          s.disconnect();
          resolve(false);
        }, 3000);
        s.on("connect", () => {
          clearTimeout(timer);
          s.disconnect();
          resolve(true);
        });
        s.on("connect_error", () => {
          clearTimeout(timer);
          s.disconnect();
          resolve(false);
        });
      });

      setWsOk(wsConnected);
      setWorkerSupported(typeof window !== "undefined" && typeof Worker !== "undefined");
      preloadBrowserRuntimes(["python", "cpp", "c", "java"]);
      setNetStatus(avgRtt < 1500 ? "pass" : "fail");
    } catch {
      setNetStatus("fail");
    }
  }

  async function runCameraCheck() {
    setCamStatus("checking");
    setCamError(null);
    try {
      const fixture = (window as unknown as Record<string, string | undefined>).__examPrecheckCameraFixture;
      if (fixture === "disconnected") {
        setCamError("Camera disconnected.");
        setCamStatus("fail");
        return;
      }
      if (fixture === "black") {
        const black = new Uint8ClampedArray(64 * 48 * 4).fill(0);
        const res = assessFrameSequence([black, black, black, black, black]);
        setCamError(res.reason || "Camera screen appears black.");
        setCamStatus("fail");
        return;
      }
      if (fixture === "frozen") {
        const frame = new Uint8ClampedArray(64 * 48 * 4).fill(120);
        const res = assessFrameSequence([frame, frame, frame, frame, frame]);
        setCamError(res.reason || "Camera feed appears frozen.");
        setCamStatus("fail");
        return;
      }
      if (fixture === "no_face") {
        setCamError("No face detected. Please position your face in front of the camera.");
        setCamStatus("fail");
        return;
      }
      if (fixture === "multiple_faces") {
        setCamError("Multiple faces detected. Only a single student is permitted.");
        setCamStatus("fail");
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setCamError("Camera permission required or MediaDevices unavailable.");
        setCamStatus("fail");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== "live") {
        setCamError("Camera disconnected.");
        setCamStatus("fail");
        return;
      }
      track.onended = () => {
        setCamError("Camera disconnected.");
        setCamStatus("fail");
      };

      streamRef.current = stream;
      const vid = videoRef.current;
      if (vid) {
        vid.srcObject = stream;
        await vid.play().catch(() => {});
      }

      // Wait for valid video dimensions and sample 5 frames (~2.0s)
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 48;
      const ctx = canvas.getContext("2d");
      const frames: Uint8ClampedArray[] = [];

      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setTimeout(r, 400));
        if (vid && ctx && vid.videoWidth > 0 && vid.videoHeight > 0) {
          ctx.drawImage(vid, 0, 0, 64, 48);
          frames.push(ctx.getImageData(0, 0, 64, 48).data);
        }
      }

      if (frames.length === 0) {
        setCamError("Camera feed unavailable (no video frames received).");
        setCamStatus("fail");
        return;
      }

      const assessment = assessFrameSequence(frames);
      if (!assessment.passed) {
        setCamError(assessment.reason);
        setCamStatus("fail");
        return;
      }

      setCamStatus("pass");
    } catch {
      setCamError("Camera permission required.");
      setCamStatus("fail");
    }
  }

  useEffect(() => {
    runNetworkCheck();
    setBrowserOk(Boolean(document.documentElement.requestFullscreen));
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [examId]);

  const isPractice = exam?.isPractice ?? false;
  const allReady =
    netStatus === "pass" &&
    browserOk &&
    rulesAccepted &&
    (isPractice || (camStatus === "pass" && camConsent));

  async function handleStart() {
    setStarting(true);
    try {
      await fetch(`/api/student/exams/${examId}/precheck`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          latencyMs,
          downloadMbps,
          wsConnected: wsOk,
          cameraOk: isPractice ? true : camStatus === "pass",
          browserOk,
          passed: true,
        }),
      });

      if (!isPractice && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen().catch(() => {});
      }

      streamRef.current?.getTracks().forEach((t) => t.stop());
      router.push(`/student/exam/${examId}/take`);
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{exam?.title || "Pre-Exam System Check"}</CardTitle>
          <CardDescription>
            {isPractice
              ? "Practice Mode — proctoring is disabled."
              : "Complete all system checks before starting your proctored exam."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* 1. Network */}
          <div className="flex items-center justify-between border border-border rounded-lg p-4">
            <div className="flex items-center gap-3">
              <Wifi className="h-5 w-5 text-muted-foreground" />
              <div>
                <div className="font-medium text-sm">Network & Realtime Connectivity</div>
                <div className="text-xs text-muted-foreground">
                  Latency: {latencyMs} ms • Est. Bandwidth: {downloadMbps} Mbps • WebSocket: {wsOk ? "Connected" : "Fallback Polling"}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={netStatus === "pass" ? "success" : netStatus === "fail" ? "destructive" : "secondary"}>
                {netStatus === "pass" ? "Passed" : netStatus === "checking" ? "Checking..." : "Retry"}
              </Badge>
              <Button size="sm" variant="ghost" onClick={runNetworkCheck}>
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* 2. Camera */}
          {!isPractice && (
            <div className="border border-border rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Camera className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <div className="font-medium text-sm">Camera & Proctoring Disclosure</div>
                    <div className="text-xs text-muted-foreground">
                      Periodic snapshots are captured only with your consent during this exam.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={camStatus === "pass" ? "success" : camStatus === "fail" ? "destructive" : "secondary"}>
                    {camStatus === "pass" ? "Ready" : camStatus === "fail" ? "Blocked/Missing" : "Not Checked"}
                  </Badge>
                  <Button size="sm" variant="outline" onClick={runCameraCheck}>
                    Check Camera
                  </Button>
                </div>
              </div>
              <video ref={videoRef} autoPlay muted playsInline className="w-48 h-32 rounded bg-black object-cover" />
              {camError && <p className="text-xs text-destructive font-medium">{camError}</p>}
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={camConsent} onChange={(e) => setCamConsent(e.target.checked)} />
                I consent to periodic camera snapshots and browser proctoring during this exam.
              </label>
            </div>
          )}

          {/* 3. Browser */}
          <div className="flex items-center justify-between border border-border rounded-lg p-4">
            <div className="flex items-center gap-3">
              <Monitor className="h-5 w-5 text-muted-foreground" />
              <div>
                <div className="font-medium text-sm">Browser & Fullscreen Support</div>
                <div className="text-xs text-muted-foreground">
                  Fullscreen API: {browserOk ? "Supported" : "Unsupported"}
                </div>
              </div>
            </div>
            <Badge variant={browserOk ? "success" : "destructive"}>
              {browserOk ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            </Badge>
          </div>

          {/* 3b. Browser Code Execution Readiness */}
          <div className="border border-border rounded-lg p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="font-medium text-sm">Browser Sample Code Runner</div>
              <Badge variant={workerSupported ? "success" : "secondary"}>
                {workerSupported ? "Web Worker Ready" : "Limited"}
              </Badge>
            </div>
            <div className="text-xs text-muted-foreground">
              JavaScript &amp; Python 3 (Pyodide) run public sample tests directly in your browser.
              C / C++ / Java sample execution is not supported in-browser; you can write code and click{" "}
              <strong>Submit Code</strong> for post-exam evaluation.
            </div>
          </div>

          {/* 4. Rules */}
          {exam?.instructions && (
            <div className="bg-muted/40 border border-border rounded-lg p-4 text-xs whitespace-pre-wrap">
              {exam.instructions}
            </div>
          )}

          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={rulesAccepted} onChange={(e) => setRulesAccepted(e.target.checked)} />
            I have read and agree to follow the exam rules.
          </label>

          <Button className="w-full" disabled={!allReady || starting} onClick={handleStart}>
            {starting ? "Starting Exam..." : isPractice ? "Start Practice" : "Enter Fullscreen & Start Exam"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
