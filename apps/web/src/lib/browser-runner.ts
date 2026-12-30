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
let pooledJavaCrossOriginReady = false;

export async function preloadBrowserRuntimes(languages: string[]): Promise<void> {
  if (typeof window === "undefined") return;
  if (languages.includes("python") && !workerPool.has("/workers/py-runner.worker.js")) {
    runWorkerOnce({
      workerPath: "/workers/py-runner.worker.js",
      payload: { code: "print(1)", stdin: "" },
      timeoutMs: 25000,
    }).catch(() => {});
  }
  if ((languages.includes("c") || languages.includes("cpp")) && !workerPool.has("/workers/cpp-runner.worker.js")) {
    runWorkerOnce({
      workerPath: "/workers/cpp-runner.worker.js",
      payload: { language: "cpp", code: "int main(){return 0;}", stdin: "" },
      timeoutMs: 25000,
      workerType: "module",
    }).catch(() => {});
  }
  if (languages.includes("java") && !pooledJavaCrossOriginIframe) {
    runJavaInBrowser("public class Main { public static void main(String[] args) {} }", "", 75000).catch(() => {});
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

async function runJavaInBrowser(code: string, stdin: string, timeoutMs: number): Promise<{
  ok: boolean;
  stdout: string;
  stderr: string;
  runtimeMs: number;
  timedOut?: boolean;
}> {
  const crossOrigin =
    process.env.NEXT_PUBLIC_JAVA_SANDBOX_ORIGIN ||
    (typeof window !== "undefined" && window.location.hostname === "127.0.0.1"
      ? `${window.location.protocol}//localhost:${window.location.port || "80"}`
      : "");

  if (crossOrigin && typeof window !== "undefined" && crossOrigin !== window.location.origin) {
    const effectiveTimeout = Math.max(timeoutMs, 75000);
    return new Promise((resolve) => {
      let iframe = pooledJavaCrossOriginIframe;
      if (!iframe || !iframe.isConnected) {
        iframe = document.createElement("iframe");
        iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
        iframe.style.display = "none";
        iframe.src = `${crossOrigin.replace(/\/+$/, "")}/java-sandbox.html`;
        document.body.appendChild(iframe);
        pooledJavaCrossOriginIframe = iframe;
        pooledJavaCrossOriginReady = false;
      }
      const id = Math.random().toString(36).slice(2);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener("message", onMessage);
        if (iframe?.parentNode) iframe.parentNode.removeChild(iframe);
        pooledJavaCrossOriginIframe = null;
        pooledJavaCrossOriginReady = false;
        resolve({ ok: false, stdout: "", stderr: `Java execution timed out after ${effectiveTimeout}ms`, runtimeMs: effectiveTimeout, timedOut: true });
      }, effectiveTimeout);
      function onMessage(e: MessageEvent) {
        if (settled || e.data?.id !== id) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve({ ok: Boolean(e.data.ok), stdout: String(e.data.stdout ?? ""), stderr: String(e.data.stderr ?? ""), runtimeMs: Number(e.data.runtimeMs ?? 0) });
      }
      window.addEventListener("message", onMessage);
      if (pooledJavaCrossOriginReady) {
        iframe.contentWindow?.postMessage({ id, code, stdin }, "*");
      } else {
        iframe.addEventListener("load", () => {
          pooledJavaCrossOriginReady = true;
          iframe?.contentWindow?.postMessage({ id, code, stdin }, "*");
        }, { once: true });
      }
    });
  }

  const t0 = performance.now();
  const effectiveTimeout = Math.max(timeoutMs, 45000);
  try {
    await ensureCheerpJ();
    const w = window as unknown as Record<string, unknown>;
    const cheerpOSAddStringFile = w.cheerpOSAddStringFile as ((path: string, data: string) => void) | undefined;
    const cheerpjRunMain = w.cheerpjRunMain as ((cls: string, cp: string, ...args: string[]) => Promise<number>) | undefined;
    if (!cheerpOSAddStringFile || !cheerpjRunMain) {
      return {
        ok: false,
        stdout: "",
        stderr: "CheerpJ 5.0 APIs unavailable.",
        runtimeMs: Math.round(performance.now() - t0),
      };
    }

    cheerpOSAddStringFile("/str/Main.java", code);
    cheerpOSAddStringFile("/str/input.txt", stdin || "");

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...args: unknown[]) => stdoutChunks.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) => stderrChunks.push(args.map(String).join(" "));

    try {
      const exitCompile = await Promise.race([
        cheerpjRunMain("com.sun.tools.javac.Main", "", "-d", "/files/", "/str/Main.java"),
        new Promise<number>((_, rej) => setTimeout(() => rej(new Error("Java compilation timed out")), effectiveTimeout)),
      ]);
      if (exitCompile !== 0) {
        return {
          ok: false,
          stdout: stdoutChunks.join("\n"),
          stderr: stderrChunks.join("\n") || `javac exited with code ${exitCompile}`,
          runtimeMs: Math.round(performance.now() - t0),
        };
      }

      stdoutChunks.length = 0;
      const exitRun = await Promise.race([
        cheerpjRunMain("Main", "/files/"),
        new Promise<number>((_, rej) => setTimeout(() => rej(new Error("Java execution timed out")), effectiveTimeout)),
      ]);
      return {
        ok: exitRun === 0,
        stdout: stdoutChunks.join("\n"),
        stderr: stderrChunks.join("\n"),
        runtimeMs: Math.round(performance.now() - t0),
      };
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      stdout: "",
      stderr: msg,
      runtimeMs: Math.round(performance.now() - t0),
      timedOut: msg.toLowerCase().includes("timed out"),
    };
  }
}

export async function runBrowserSampleCases(params: {
  language: SupportedLanguage | string;
  code: string;
  cases: BrowserSampleCase[];
  timeLimitMs?: number;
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

  const effectiveCode =
    params.questionSpec &&
    params.questionSpec.executionMode === "FUNCTION" &&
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

  for (let i = 0; i < params.cases.length; i++) {
    const tc = params.cases[i];
    let exec: { ok: boolean; stdout: string; stderr: string; runtimeMs: number; timedOut?: boolean };

    if (params.language === "python") {
      exec = await runWorkerOnce({
        workerPath: "/workers/py-runner.worker.js",
        payload: { code: effectiveCode, stdin: tc.input },
        timeoutMs: Math.max(timeoutMs, 25000),
      });
    } else if (params.language === "javascript") {
      exec = await runWorkerOnce({
        workerPath: "/workers/js-runner.worker.js",
        payload: { code: effectiveCode, stdin: tc.input },
        timeoutMs,
      });
    } else if (params.language === "c" || params.language === "cpp") {
      exec = await runWorkerOnce({
        workerPath: "/workers/cpp-runner.worker.js",
        payload: { language: params.language, code: effectiveCode, stdin: tc.input },
        timeoutMs: Math.max(timeoutMs, 25000),
        workerType: "module",
      });
    } else {
      exec = await runJavaInBrowser(effectiveCode, tc.input, timeoutMs);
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
