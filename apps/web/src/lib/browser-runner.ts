import { normalizeLineEndings, type SupportedLanguage } from "@exam/shared";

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
  return {
    supported: false,
    runtimeName: "Unsupported in Browser",
    reason: `Local browser execution is not available for ${language.toUpperCase()} without a dedicated compiler. You can still write and submit your ${language.toUpperCase()} code for post-exam evaluation.`,
  };
}

function runSingleInWorker(
  workerPath: string,
  code: string,
  stdin: string,
  timeoutMs: number
): Promise<{ ok: boolean; timedOut?: boolean; stdout: string; stderr: string; runtimeMs: number }> {
  return new Promise((resolve) => {
    let settled = false;
    const worker = new Worker(workerPath);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate();
      resolve({
        ok: false,
        timedOut: true,
        stdout: "",
        stderr: `Time Limit Exceeded (${timeoutMs} ms)`,
        runtimeMs: timeoutMs,
      });
    }, timeoutMs);

    worker.onmessage = (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      resolve({
        ok: Boolean(e.data?.ok),
        stdout: String(e.data?.stdout ?? ""),
        stderr: String(e.data?.stderr ?? ""),
        runtimeMs: Number(e.data?.runtimeMs ?? 1),
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      resolve({
        ok: false,
        stdout: "",
        stderr: err?.message || "Worker execution error",
        runtimeMs: 0,
      });
    };

    worker.postMessage({ code, stdin });
  });
}

export async function runBrowserSampleCases(params: {
  language: SupportedLanguage | string;
  code: string;
  cases: BrowserSampleCase[];
  timeLimitMs?: number;
}): Promise<BrowserRunResponse> {
  const cap = getBrowserRuntimeCapability(params.language);
  if (!cap.supported) {
    return {
      supported: false,
      verdict: "Unsupported Runtime",
      results: [],
      error: cap.reason,
    };
  }

  const workerPath =
    params.language === "python"
      ? "/workers/py-runner.worker.js"
      : "/workers/js-runner.worker.js";
  // Pyodide first cold-load needs extra initialization budget, subsequent runs use timeLimitMs
  const timeoutMs =
    params.language === "python"
      ? Math.max(12000, (params.timeLimitMs ?? 2000) + 4000)
      : Math.max(2500, params.timeLimitMs ?? 2000);

  const results: BrowserCaseResult[] = [];
  for (let idx = 0; idx < params.cases.length; idx++) {
    const tc = params.cases[idx];
    const exec = await runSingleInWorker(workerPath, params.code, tc.input ?? "", timeoutMs);
    const actualNorm = normalizeLineEndings(exec.stdout);
    const expectedNorm = tc.expectedOutput !== undefined ? normalizeLineEndings(tc.expectedOutput) : undefined;

    let verdict: BrowserCaseResult["verdict"] = "Sample Passed";
    if (exec.timedOut) {
      verdict = "Time Limit Exceeded";
    } else if (!exec.ok) {
      verdict = "Runtime Error";
    } else if (expectedNorm !== undefined && actualNorm !== expectedNorm) {
      verdict = "Sample Failed";
    }

    results.push({
      caseNumber: idx + 1,
      isHidden: false,
      verdict,
      runtimeMs: exec.runtimeMs,
      memoryMb: 0,
      input: tc.input,
      expectedOutput: tc.expectedOutput,
      actualOutput: exec.stdout,
      stderr: exec.stderr,
    });
  }

  const allPassed = results.length > 0 && results.every((r) => r.verdict === "Sample Passed");
  const firstFail = results.find((r) => r.verdict !== "Sample Passed");
  return {
    supported: true,
    verdict: allPassed
      ? params.cases[0]?.id === "custom"
        ? "Custom Input Executed"
        : "Sample Tests Passed"
      : firstFail?.verdict || "Sample Failed",
    results,
  };
}
