import { normalizeLineEndings, type SupportedLanguage } from "@exam/shared";
import { generateHarnessForLanguage } from "./coding-engine/harness-generator";
import { compareStructuredOutput } from "./coding-engine/output-comparator";
import type { CanonicalQuestionSpec, CodingLanguage } from "./coding-engine/types";

export interface BrowserSampleCase {
  id: string;
  input: string;
  expectedOutput?: string;
}

export interface BrowserCaseResult {
  caseNumber: number;
  isHidden: false;
  verdict: "Sample Passed" | "Sample Failed" | "Runtime Error" | "Time Limit Exceeded";
  runtimeMs: number;
  memoryMb: number;
  input: string;
  expectedOutput?: string;
  actualOutput: string;
  stderr: string;
}

export interface BrowserRunResponse {
  supported: boolean;
  verdict: string;
  results: BrowserCaseResult[];
  error?: string;
}

export function getBrowserRuntimeCapability(language: SupportedLanguage | string): {
  supported: boolean;
  runtimeName: string;
  reason?: string;
} {
  if (language === "python") {
    return { supported: true, runtimeName: "Pyodide Python 3.12 (Web Worker)" };
  }
  if (language === "javascript") {
    return { supported: true, runtimeName: "Isolated JavaScript Web Worker" };
  }
  if (language === "c") {
    return { supported: true, runtimeName: "Clang-WASM C11 Compiler (Web Worker)" };
  }
  if (language === "cpp") {
    return { supported: true, runtimeName: "Clang-WASM C++17 Compiler (Web Worker)" };
  }
  if (language === "java") {
    return { supported: true, runtimeName: "CheerpJ 5.0 OpenJDK WASM (Browser)" };
  }
  return {
    supported: false,
    runtimeName: `${language} (Unsupported)`,
    reason: `No browser runtime configured for ${language}.`,
  };
}

const workerPool = new Map<string, Worker>();
const warmWorkers = new Set<string>();

function runWorkerOnce(params: {
  workerPath: string;
  payload: Record<string, unknown>;
  timeoutMs: number;
  workerType?: "classic" | "module";
}): Promise<{ ok: boolean; stdout: string; stderr: string; runtimeMs: number; timedOut?: boolean }> {
  return new Promise((resolve) => {
    let worker = workerPool.get(params.workerPath);
    if (!worker) {
      worker = new Worker(params.workerPath, params.workerType ? { type: params.workerType } : undefined);
      workerPool.set(params.workerPath, worker);
    }
    const id = Math.random().toString(36).slice(2);
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker!.terminate();
      workerPool.delete(params.workerPath);
      warmWorkers.delete(params.workerPath);
      resolve({
        ok: false,
        stdout: "",
        stderr: `Execution timed out after ${params.timeoutMs}ms (worker terminated).`,
        runtimeMs: params.timeoutMs,
        timedOut: true,
      });
    }, params.timeoutMs);

    const onMessage = (e: MessageEvent) => {
      if (settled || e.data?.id !== id) return;
      settled = true;
      clearTimeout(timer);
      warmWorkers.add(params.workerPath);
      worker!.removeEventListener("message", onMessage);
      worker!.removeEventListener("error", onError);
      resolve({
        ok: Boolean(e.data.ok),
        stdout: String(e.data.stdout ?? ""),
        stderr: String(e.data.stderr ?? ""),
        runtimeMs: Number(e.data.runtimeMs ?? 0),
      });
    };

    const onError = (err: ErrorEvent) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker!.terminate();
      workerPool.delete(params.workerPath);
      warmWorkers.delete(params.workerPath);
      resolve({
        ok: false,
        stdout: "",
        stderr: err.message || "Worker execution error",
        runtimeMs: 0,
      });
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({ id, ...params.payload });
  });
}

let cheerpjInitPromise: Promise<void> | null = null;
let pooledJavaCrossOriginIframe: HTMLIFrameElement | null = null;
let pooledJavaLoadPromise: Promise<void> | null = null;
let pooledJavaReadyPromise: Promise<boolean> | null = null;

function ensureJavaSandboxIframe(): { iframe: HTMLIFrameElement; sandboxOrigin: string; loadPromise: Promise<void> } | null {
  const sandboxOrigin = resolveJavaSandboxOrigin();
  if (!sandboxOrigin || typeof document === "undefined") return null;

  if (!pooledJavaCrossOriginIframe || !pooledJavaCrossOriginIframe.isConnected) {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
    iframe.style.display = "none";
    iframe.src = `${sandboxOrigin}/java-sandbox.html`;
    pooledJavaLoadPromise = new Promise<void>((resolve) => {
      iframe.addEventListener("load", () => resolve(), { once: true });
    });
    document.body.appendChild(iframe);
    pooledJavaCrossOriginIframe = iframe;
    pooledJavaReadyPromise = null;
  }
  return {
    iframe: pooledJavaCrossOriginIframe,
    sandboxOrigin,
    loadPromise: pooledJavaLoadPromise || Promise.resolve(),
  };
}

async function ensureJavaSandboxReady(initTimeoutMs = 120000): Promise<{ ok: boolean; error?: string }> {
  const ctx = ensureJavaSandboxIframe();
  if (!ctx) {
    return {
      ok: false,
      error: "Java execution blocked: NEXT_PUBLIC_JAVA_SANDBOX_ORIGIN must be configured on a separate credential-free origin.",
    };
  }
  if (!pooledJavaReadyPromise) {
    pooledJavaReadyPromise = (async () => {
      await ctx.loadPromise;
      return new Promise<boolean>((resolve) => {
        const id = `init-${Math.random().toString(36).slice(2)}`;
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          window.removeEventListener("message", onInitMsg);
          resolve(false);
        }, initTimeoutMs);

        function onInitMsg(e: MessageEvent) {
          if (settled || e.origin !== ctx!.sandboxOrigin || e.source !== ctx!.iframe.contentWindow || e.data?.id !== id) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          window.removeEventListener("message", onInitMsg);
          resolve(Boolean(e.data.ok));
        }

        window.addEventListener("message", onInitMsg);
        ctx.iframe.contentWindow?.postMessage({ id, action: "init" }, ctx.sandboxOrigin);
      });
    })();
  }
  const ok = await pooledJavaReadyPromise;
  if (!ok) {
    // Reset failed init so a retry can re-attempt CDN load
    if (pooledJavaCrossOriginIframe?.parentNode) {
      pooledJavaCrossOriginIframe.parentNode.removeChild(pooledJavaCrossOriginIframe);
    }
    pooledJavaCrossOriginIframe = null;
    pooledJavaLoadPromise = null;
    pooledJavaReadyPromise = null;
    return {
      ok: false,
      error: "Java runtime failed to initialize from CDN (infrastructure/network issue, not a student code timeout).",
    };
  }
  return { ok: true };
}

export async function preloadBrowserRuntimes(languages: string[]): Promise<void> {
  if (typeof window === "undefined") return;
  if (languages.includes("python") && !workerPool.has("/workers/py-runner.worker.js")) {
    runWorkerOnce({
      workerPath: "/workers/py-runner.worker.js",
      payload: { code: "print(1)", stdin: "" },
      timeoutMs: 30000,
    }).catch(() => {});
  }
  if ((languages.includes("c") || languages.includes("cpp")) && !workerPool.has("/workers/cpp-runner.worker.js")) {
    runWorkerOnce({
      workerPath: "/workers/cpp-runner.worker.js",
      payload: { language: "cpp", code: "int main(){return 0;}", stdin: "" },
      timeoutMs: 30000,
      workerType: "module",
    }).catch(() => {});
  }
  if (languages.includes("java")) {
    ensureJavaSandboxReady(120000).catch(() => {});
  }
}

async function ensureCheerpJ(): Promise<void> {
  if (typeof window === "undefined") throw new Error("CheerpJ requires a browser window");
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.cheerpjRunMain === "function") return;
  if (!cheerpjInitPromise) {
    cheerpjInitPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cjrtnc.leaningtech.com/5.0/loader.js";
      script.async = true;
      script.onload = async () => {
        try {
          const initFn = w.cheerpjInit as ((opts?: Record<string, unknown>) => Promise<void>) | undefined;
          if (!initFn) throw new Error("cheerpjInit missing after loader");
          await initFn({ version: 17, status: "none" });
          resolve();
        } catch (e) {
          reject(e);
        }
      };
      script.onerror = () => reject(new Error("Failed to load CheerpJ 5.0 runtime from CDN"));
      document.head.appendChild(script);
    });
  }
  return cheerpjInitPromise;
}

function resolveJavaSandboxOrigin(): string | null {
  if (typeof window === "undefined") return null;
  const configured = process.env.NEXT_PUBLIC_JAVA_SANDBOX_ORIGIN?.trim().replace(/\/+$/, "");
  if (configured && configured !== window.location.origin) {
    return configured;
  }
  if (window.location.hostname === "127.0.0.1") {
    return `${window.location.protocol}//localhost:${window.location.port || "80"}`;
  }
  if (window.location.hostname === "localhost") {
    return `${window.location.protocol}//127.0.0.1:${window.location.port || "80"}`;
  }
  return null;
}

async function runJavaBatchInSandbox(
  code: string,
  cases: string[],
  timeoutMs: number
): Promise<{ ok: boolean; stdout: string; stderr: string; runtimeMs: number; timedOut?: boolean; infraError?: boolean }[]> {
  // Phase 1: Separate runtime initialization from student code execution
  const initRes = await ensureJavaSandboxReady(120000);
  if (!initRes.ok) {
    return cases.map(() => ({
      ok: false,
      stdout: "",
      stderr: initRes.error || "Java runtime unavailable.",
      runtimeMs: 0,
      infraError: true,
    }));
  }

  const ctx = ensureJavaSandboxIframe();
  if (!ctx) {
    return cases.map(() => ({
      ok: false,
      stdout: "",
      stderr: "Java sandbox iframe unavailable.",
      runtimeMs: 0,
      infraError: true,
    }));
  }

  // Phase 2: Compilation + student execution timeout (distinct from CheerpJ init)
  const perCaseTimeout = Math.min(12000, Math.max(5000, timeoutMs));
  const batchTimeout = Math.min(45000, Math.max(20000, perCaseTimeout * cases.length + 15000));

  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      if (ctx.iframe.parentNode) ctx.iframe.parentNode.removeChild(ctx.iframe);
      pooledJavaCrossOriginIframe = null;
      pooledJavaLoadPromise = null;
      pooledJavaReadyPromise = null;
      resolve(
        cases.map(() => ({
          ok: false,
          stdout: "",
          stderr: `Java execution timed out after ${batchTimeout}ms (sandbox destroyed).`,
          runtimeMs: batchTimeout,
          timedOut: true,
        }))
      );
    }, batchTimeout);

    function onMessage(e: MessageEvent) {
      if (settled || e.origin !== ctx!.sandboxOrigin || e.source !== ctx!.iframe.contentWindow || e.data?.id !== id) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (Array.isArray(e.data.batchResults)) {
        resolve(e.data.batchResults);
      } else {
        resolve([
          {
            ok: Boolean(e.data.ok),
            stdout: String(e.data.stdout ?? ""),
            stderr: String(e.data.stderr ?? ""),
            runtimeMs: Number(e.data.runtimeMs ?? 0),
            timedOut: Boolean(e.data.timedOut),
            infraError: Boolean(e.data.infraError),
          },
        ]);
      }
    }

    window.addEventListener("message", onMessage);
    ctx.iframe.contentWindow?.postMessage(
      { id, action: "run", code, cases, execTimeoutMs: perCaseTimeout },
      ctx.sandboxOrigin
    );
  });
}

async function runJavaInBrowser(code: string, stdin: string, timeoutMs: number) {
  const res = await runJavaBatchInSandbox(code, [stdin], timeoutMs);
  return res[0];
}

function normalizeStdinBytes(raw: string, isFunctionMode: boolean): string {
  let s = normalizeLineEndings(raw ?? "");
  if (!isFunctionMode && !s.includes("\n") && s.includes("\\n")) {
    const t = s.trim();
    if (!t.startsWith("{") && !t.startsWith("[")) {
      s = s.replace(/\\n/g, "\n");
    }
  }
  if (s.length > 0 && !s.endsWith("\n")) {
    s += "\n";
  }
  return s;
}

export async function runBrowserSampleCases(params: {
  language: SupportedLanguage | string;
  code: string;
  cases: BrowserSampleCase[];
  timeLimitMs?: number;
  checkerMode?: string;
  floatTolerance?: number;
  questionSpec?: CanonicalQuestionSpec | null;
}): Promise<BrowserRunResponse> {
  const cap = getBrowserRuntimeCapability(params.language);
  if (!cap.supported) {
    return {
      supported: false,
      verdict: "Browser Execution Unsupported",
      results: [],
      error: cap.reason,
    };
  }

  const isFunctionMode = Boolean(params.questionSpec && params.questionSpec.executionMode === "FUNCTION");
  const normalizedInputs = params.cases.map((c) => normalizeStdinBytes(c.input, isFunctionMode));
  const effectiveCode =
    isFunctionMode &&
    params.questionSpec &&
    (params.language === "c" || params.language === "cpp" || params.language === "python" || params.language === "java")
      ? generateHarnessForLanguage(params.questionSpec, params.code, params.language as CodingLanguage)
      : params.code;

  const baseTimeout = Math.min(12000, Math.max(1500, params.timeLimitMs ?? 3000));
  const timeoutMs =
    params.language === "c" || params.language === "cpp" || params.language === "java"
      ? Math.max(baseTimeout, 10000)
      : baseTimeout;

  const results: BrowserCaseResult[] = [];
  let passedCount = 0;

  const javaBatchExecs =
    params.language === "java"
      ? await runJavaBatchInSandbox(
          effectiveCode,
          normalizedInputs,
          timeoutMs
        )
      : null;

  if (javaBatchExecs && javaBatchExecs.some((x) => x.infraError)) {
    return {
      supported: true,
      verdict: "Runtime Unavailable",
      results: [],
      error: javaBatchExecs[0]?.stderr || "Java runtime failed to initialize. Please retry.",
    };
  }

  for (let i = 0; i < params.cases.length; i++) {
    const tc = params.cases[i];
    const stdinBytes = normalizedInputs[i];
    let exec: { ok: boolean; stdout: string; stderr: string; runtimeMs: number; timedOut?: boolean };

    if (params.language === "python") {
      const pyWarm = warmWorkers.has("/workers/py-runner.worker.js");
      exec = await runWorkerOnce({
        workerPath: "/workers/py-runner.worker.js",
        payload: { code: effectiveCode, stdin: stdinBytes },
        timeoutMs: pyWarm ? timeoutMs : Math.max(timeoutMs, 30000),
      });
    } else if (params.language === "javascript") {
      exec = await runWorkerOnce({
        workerPath: "/workers/js-runner.worker.js",
        payload: { code: effectiveCode, stdin: stdinBytes },
        timeoutMs,
      });
    } else if (params.language === "c" || params.language === "cpp") {
      const cppWarm = warmWorkers.has("/workers/cpp-runner.worker.js");
      exec = await runWorkerOnce({
        workerPath: "/workers/cpp-runner.worker.js",
        payload: { language: params.language, code: effectiveCode, stdin: stdinBytes },
        timeoutMs: cppWarm ? timeoutMs : Math.max(timeoutMs, 30000),
        workerType: "module",
      });
    } else {
      exec = javaBatchExecs![i];
    }

    const actual = normalizeLineEndings(exec.stdout).trimEnd();
    const expected = tc.expectedOutput !== undefined ? normalizeLineEndings(tc.expectedOutput).trimEnd() : undefined;

    let verdict: BrowserCaseResult["verdict"];
    if (exec.timedOut) {
      verdict = "Time Limit Exceeded";
    } else if (!exec.ok) {
      verdict = "Runtime Error";
    } else if (expected === undefined) {
      verdict = "Sample Passed";
      passedCount++;
    } else if (params.questionSpec && params.questionSpec.executionMode === "FUNCTION") {
      const cmp = compareStructuredOutput({
        actualRaw: actual,
        expectedRaw: expected,
        mode: params.questionSpec.comparisonMode,
        floatTolerance: params.questionSpec.floatTolerance,
      });
      if (cmp.passed) {
        verdict = "Sample Passed";
        passedCount++;
      } else {
        verdict = "Sample Failed";
      }
    } else if (actual === expected) {
      verdict = "Sample Passed";
      passedCount++;
    } else if (params.checkerMode !== "exact") {
      const aToks = actual.trim().split(/\s+/).filter(Boolean);
      const eToks = expected.trim().split(/\s+/).filter(Boolean);
      const tol = params.floatTolerance ?? 1e-6;
      const match =
        aToks.length === eToks.length &&
        aToks.every((v, idx) =>
          params.checkerMode === "float_tolerance" && Number.isFinite(Number(v)) && Number.isFinite(Number(eToks[idx]))
            ? Math.abs(Number(v) - Number(eToks[idx])) <= tol
            : v === eToks[idx]
        );
      if (match) {
        verdict = "Sample Passed";
        passedCount++;
      } else {
        verdict = "Sample Failed";
      }
    } else {
      verdict = "Sample Failed";
    }

    results.push({
      caseNumber: i + 1,
      isHidden: false,
      verdict,
      runtimeMs: exec.runtimeMs,
      memoryMb: 0,
      input: tc.input,
      expectedOutput: expected,
      actualOutput: actual,
      stderr: exec.stderr,
    });
  }

  const allPassed = results.length > 0 && passedCount === results.length;
  const hasTle = results.some((r) => r.verdict === "Time Limit Exceeded");
  const hasRe = results.some((r) => r.verdict === "Runtime Error");

  return {
    supported: true,
    verdict: allPassed
      ? "Sample Tests Passed"
      : hasTle
      ? "Time Limit Exceeded"
      : hasRe
      ? "Runtime Error"
      : "Sample Tests Failed",
    results,
  };
}
