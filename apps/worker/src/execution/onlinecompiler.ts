import type { SupportedLanguage } from "@exam/shared";
import { compareOutputs } from "./checker";
import { parseCompilerDiagnostics } from "./diagnostics";
import type { ExecutionRequest, ExecutionResponse, ExecutionService, ExecutionCaseResult } from "./types";

const COMPILERS = {
  c: "gcc-15", cpp: "g++-15", java: "openjdk-25",
  python: "python-3.14", javascript: "nodejs-24",
} as const;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
type RemoteResult = {
  output: string; error: string; exit_code: number; truncated: boolean;
  time: string | null; memory: string | null;
};

export class OnlineCompilerDriver implements ExecutionService {
  readonly driverName = "onlinecompiler" as const;
  private nextSlot = 0;
  constructor(private readonly key = process.env.ONLINECOMPILER_API_KEY?.trim() || "") {
    if (!key) throw new Error("ONLINECOMPILER_API_KEY is required.");
  }

  // One broker instance per account; leave headroom under the 60 runs/minute limit.
  private async pace() {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + 1100;
    if (slot > now) await sleep(slot - now);
  }

  private async run(compiler: string, code: string, input: string, timeLimitMs: number, memoryLimitMb: number): Promise<RemoteResult> {
    if (!(timeLimitMs > 0 && timeLimitMs <= 30000) ||
        !Number.isInteger(memoryLimitMb) || memoryLimitMb < 16 || memoryLimitMb > 512) {
      throw new Error("Question execution limits are outside the free compiler plan.");
    }
    if (Buffer.byteLength(code) > 100000 || Buffer.byteLength(input) > 5 * 1024 * 1024 ||
        code.includes("\0") || input.includes("\0")) {
      throw new Error("Source or input is outside the compiler API size/encoding limits.");
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.pace();
      let response: Response;
      try {
        response = await fetch("https://api.onlinecompiler.io/api/run-code-sync/", {
          method: "POST", redirect: "error",
          headers: { Authorization: this.key, "Content-Type": "application/json" },
          body: JSON.stringify({ compiler, code, input, time_limit: timeLimitMs / 1000, memory_limit: memoryLimitMb }),
          signal: AbortSignal.timeout(40000),
        });
      } catch {
        // A network failure could have occurred after acceptance. Do not replay it.
        throw new Error("Remote compiler connection failed. Execution status is uncertain.");
      }
      if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After");
        const delay = retryAfter === null ? NaN : Number(retryAfter);
        if (attempt === 0 && Number.isFinite(delay) && delay >= 0 && delay <= 30) {
          await sleep(Math.max(1000, delay * 1000) + Math.random() * 500);
          continue;
        }
        throw new Error("Remote compiler quota or capacity reached. Retry later or notify the administrator.");
      }
      if (!response.ok) throw new Error(`Remote compiler unavailable (HTTP ${response.status}).`);
      const result = await response.json() as RemoteResult;
      if (typeof result.output !== "string" || typeof result.error !== "string" ||
          !Number.isInteger(result.exit_code) || typeof result.truncated !== "boolean") {
        throw new Error("Remote compiler response was incomplete.");
      }
      if (result.truncated) throw new Error("Remote compiler truncated the output; result cannot be graded reliably.");
      return result;
    }
    throw new Error("Remote compiler capacity unavailable.");
  }

  async verifyStartup(): Promise<Record<SupportedLanguage, boolean>> {
    const status: Record<SupportedLanguage, boolean> = { sql: true, c: false, cpp: false, java: false, python: false, javascript: false };
    const probes = {
      c: '#include <stdio.h>\nint main(){puts("42");}',
      cpp: '#include <bits/stdc++.h>\nint main(){std::vector<long long> v(2,21);std::cout<<v[0]+v[1]<<"\\n";}',
      java: 'public class Main { public static void main(String[] a) { System.out.println(42); } }',
      python: 'print(42)',
      javascript: 'console.log(42)',
    };
    for (const language of Object.keys(COMPILERS) as Array<keyof typeof COMPILERS>) {
      try {
        const result = await this.run(COMPILERS[language], probes[language], "", 2000, 512);
        status[language] = result.exit_code === 0 && result.output.trim() === "42";
      } catch { status[language] = false; }
    }
    return status;
  }

  async execute(req: ExecutionRequest): Promise<ExecutionResponse> {
    if (req.language === "sql") throw new Error("Use ExamForge's dedicated SQL runner.");
    if (req.cases.some(tc => tc.isHidden) && process.env.ONLINECOMPILER_ALLOW_HIDDEN_TESTS !== "true") {
      throw new Error("The remote compiler is not approved for hidden test cases.");
    }
    const results: ExecutionCaseResult[] = [];
    for (const tc of req.cases) {
      const result = await this.run(COMPILERS[req.language], req.code, tc.input, req.timeLimitMs, req.memoryLimitMb);
      const runtime = result.time === null || result.time === "" ? NaN : Number(result.time);
      const memory = result.memory === null || result.memory === "" ? NaN : Number(result.memory);
      const diagnostics = result.error
        ? parseCompilerDiagnostics(req.language, result.error, req.headLineOffset ?? 0) : undefined;
      let verdict: ExecutionCaseResult["verdict"];
      if (result.exit_code === 124) verdict = "Time Limit Exceeded";
      else if (result.exit_code === 137) verdict = "Memory Limit Exceeded";
      else if (result.exit_code !== 0) {
        // Provider sync API combines compilation and runtime errors. Use parsed diagnostics
        // for display, not to award marks or short-circuit the remaining tests.
        verdict = diagnostics?.some(d => d.errorType === "Compilation Error") ? "Compilation Error" : "Runtime Error";
      } else if (!Number.isFinite(memory) || memory < 0 || !Number.isFinite(runtime) || runtime < 0) {
        throw new Error("Remote compiler did not report valid resource usage.");
      } else if (memory > req.memoryLimitMb * 1024) verdict = "Memory Limit Exceeded";
      else verdict = tc.expectedOutput === undefined || compareOutputs(result.output, tc.expectedOutput, req.checkerMode, req.floatTolerance, req.customCheckerConfig) ? "Accepted" : "Wrong Answer";
      results.push({
        caseId: tc.id, verdict, runtimeMs: Number.isFinite(runtime) ? Math.round(runtime * 1000) : 0,
        memoryMb: Number.isFinite(memory) ? Math.ceil(memory / 1024) : 0,
        actualOutput: result.output, stderr: result.error, diagnostics,
      });
    }
    return { results };
  }
}
