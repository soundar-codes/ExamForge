import type { SupportedLanguage } from "@exam/shared";
import { compareOutputs } from "./checker";
import type { ExecutionCaseResult, ExecutionRequest, ExecutionResponse, ExecutionService } from "./types";

const JUDGE0_LANG_IDS: Record<SupportedLanguage, number> = {
  c: 50,
  cpp: 54,
  java: 62,
  javascript: 63,
  python: 71,
  sql: 82,
};

export class Judge0Driver implements ExecutionService {
  readonly driverName = "judge0" as const;
  private baseUrl: string;

  constructor(baseUrl = process.env.JUDGE0_URL || "http://localhost:2358") {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async execute(req: ExecutionRequest): Promise<ExecutionResponse> {
    const languageId = JUDGE0_LANG_IDS[req.language];
    const results: ExecutionCaseResult[] = [];

    for (const tc of req.cases) {
      const resp = await fetch(`${this.baseUrl}/submissions?base64_encoded=true&wait=true`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_code: Buffer.from(req.code).toString("base64"),
          language_id: languageId,
          stdin: Buffer.from(tc.input).toString("base64"),
          cpu_time_limit: req.timeLimitMs / 1000,
          memory_limit: req.memoryLimitMb * 1024,
        }),
      });

      if (!resp.ok) {
        throw new Error(`Judge0 error: ${resp.status}`);
      }

      const data = (await resp.json()) as {
        status?: { id: number; description: string };
        stdout?: string | null;
        stderr?: string | null;
        compile_output?: string | null;
        time?: string | null;
        memory?: number | null;
      };

      const stdout = data.stdout ? Buffer.from(data.stdout, "base64").toString("utf8") : "";
      const stderr = data.stderr ? Buffer.from(data.stderr, "base64").toString("utf8") : "";
      const compileOut = data.compile_output ? Buffer.from(data.compile_output, "base64").toString("utf8") : "";
      const statusId = data.status?.id ?? 3;

      let verdict: ExecutionCaseResult["verdict"] = "Accepted";
      if (statusId === 6) {
        return {
          compileError: compileOut || "Compilation Error",
          results: req.cases.map((c) => ({
            caseId: c.id,
            verdict: "Compilation Error",
            runtimeMs: 0,
            memoryMb: 0,
            stderr: compileOut,
          })),
        };
      } else if (statusId === 5) {
        verdict = "Time Limit Exceeded";
      } else if (statusId >= 7) {
        verdict = "Runtime Error";
      } else if (tc.expectedOutput !== undefined) {
        verdict = compareOutputs(stdout, tc.expectedOutput, req.checkerMode, req.floatTolerance)
          ? "Accepted"
          : "Wrong Answer";
      }

      results.push({
        caseId: tc.id,
        verdict,
        runtimeMs: Math.round(Number(data.time ?? 0) * 1000),
        memoryMb: Math.round((data.memory ?? 0) / 1024),
        actualOutput: stdout,
        stderr,
      });
    }

    return { results };
  }
}
