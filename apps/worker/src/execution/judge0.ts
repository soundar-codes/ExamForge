import type { SupportedLanguage } from "@exam/shared";
import { compareOutputs } from "./checker";
import { parseCompilerDiagnostics } from "./diagnostics";
import type {
  ExecutionCaseResult,
  ExecutionRequest,
  ExecutionResponse,
  ExecutionService,
} from "./types";

const JUDGE0_LANG_IDS: Record<SupportedLanguage, number> = {
  c: 50,
  cpp: 54,
  java: 62,
  javascript: 63,
  python: 71,
  sql: 82,
};

type Judge0Result = {
  token?: string;
  status?: { id: number; description: string };
  stdout?: string | null;
  stderr?: string | null;
  compile_output?: string | null;
  time?: string | null;
  memory?: number | null;
};

function decode(value?: string | null): string {
  return value ? Buffer.from(value, "base64").toString("utf8") : "";
}

export class Judge0Driver implements ExecutionService {
  readonly driverName = "judge0" as const;
  private baseUrl: string;
  private headers: Record<string, string>;

  constructor(baseUrl = process.env.JUDGE0_URL || "") {
    if (!baseUrl.trim()) {
      throw new Error("JUDGE0_URL is required when EXECUTION_DRIVER=judge0");
    }

    this.baseUrl = baseUrl.trim().replace(/\/$/, "");

    const token = process.env.JUDGE0_AUTH_TOKEN?.trim();
    const header = process.env.JUDGE0_AUTH_HEADER?.trim() || "X-Auth-Token";

    this.headers = {
      "Content-Type": "application/json",
      ...(token ? { [header]: token } : {}),
    };
  }

  private async request(
    url: string,
    init: RequestInit = {},
    timeoutMs = 10000,
  ): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);

    try {
      return await fetch(url, {
        ...init,
        headers: { ...this.headers, ...init.headers },
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async verifyStartup(): Promise<Record<SupportedLanguage, boolean>> {
    const status = {
      sql: true,
      python: false,
      javascript: false,
      c: false,
      cpp: false,
      java: false,
    } as Record<SupportedLanguage, boolean>;

    try {
      const response = await this.request(`${this.baseUrl}/languages`);

      if (!response.ok) {
        throw new Error(`Judge0 languages returned HTTP ${response.status}`);
      }

      const languages = (await response.json()) as Array<{ id: number }>;
      const available = new Set(languages.map((language) => language.id));

      status.c = available.has(JUDGE0_LANG_IDS.c);
      status.cpp = available.has(JUDGE0_LANG_IDS.cpp);
      status.java = available.has(JUDGE0_LANG_IDS.java);
      status.javascript = available.has(JUDGE0_LANG_IDS.javascript);
      status.python = available.has(JUDGE0_LANG_IDS.python);
    } catch (err) {
      console.error(
        "[judge0] Startup check failed:",
        err instanceof Error ? err.message : err,
      );
    }

    return status;
  }

  async execute(req: ExecutionRequest): Promise<ExecutionResponse> {
    if (req.language === "sql") {
      throw new Error("SQL must use ExamForge's dedicated SQL runner.");
    }

    const languageId = JUDGE0_LANG_IDS[req.language];
    const results: ExecutionCaseResult[] = [];
    const headLineOffset = req.headLineOffset ?? 0;

    for (const tc of req.cases) {
      const deadline = Date.now() + Math.max(
        30000,
        Math.min(120000, req.timeLimitMs * 10 + 20000),
      );

      const submissionResponse = await this.request(
        `${this.baseUrl}/submissions?base64_encoded=true&wait=false`,
        {
          method: "POST",
          body: JSON.stringify({
            source_code: Buffer.from(req.code).toString("base64"),
            language_id: languageId,
            stdin: Buffer.from(tc.input).toString("base64"),
            cpu_time_limit: req.timeLimitMs / 1000,
            memory_limit: req.memoryLimitMb * 1024,
          }),
        },
      );

      if (!submissionResponse.ok) {
        const detail = await submissionResponse.text();
        throw new Error(
          `Judge0 submission failed: HTTP ${submissionResponse.status}: ${detail.slice(0, 500)}`,
        );
      }

      const submitted = (await submissionResponse.json()) as Judge0Result;

      if (!submitted.token) {
        throw new Error("Judge0 did not return a submission token.");
      }

      let data: Judge0Result | undefined;

      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 750));

        const pollResponse = await this.request(
          `${this.baseUrl}/submissions/${encodeURIComponent(submitted.token)}?base64_encoded=true`,
        );

        if (!pollResponse.ok) {
          const detail = await pollResponse.text();
          throw new Error(
            `Judge0 polling failed: HTTP ${pollResponse.status}: ${detail.slice(0, 500)}`,
          );
        }

        const polled = (await pollResponse.json()) as Judge0Result;
        const statusId = polled.status?.id;

        if (statusId === undefined) {
          throw new Error("Judge0 returned a result without a status.");
        }

        if (statusId !== 1 && statusId !== 2) {
          data = polled;
          break;
        }
      }

      if (!data) {
        throw new Error(
          `Judge0 submission timed out while waiting for case ${tc.id}.`,
        );
      }

      const stdout = decode(data.stdout);
      const stderr = decode(data.stderr);
      const compileOut = decode(data.compile_output);
      const statusId = data.status?.id ?? 0;

      if (statusId === 6) {
        const diagnostics = parseCompilerDiagnostics(
          req.language,
          compileOut,
          headLineOffset,
        );

        return {
          compileError: compileOut || "Compilation Error",
          diagnostics,
          results: req.cases.map((c) => ({
            caseId: c.id,
            verdict: "Compilation Error",
            runtimeMs: 0,
            memoryMb: 0,
            stderr: compileOut,
            errorCategory: "Compilation Error",
            diagnostics,
          })),
        };
      }

      if (statusId === 13) {
        throw new Error("Judge0 reported an internal execution error.");
      }

      let verdict: ExecutionCaseResult["verdict"] = "Accepted";

      if (statusId === 4) {
        verdict = "Wrong Answer";
      } else if (statusId === 5 || statusId === 8) {
        verdict = "Time Limit Exceeded";
      } else if (statusId === 9) {
        verdict = "Memory Limit Exceeded";
      } else if (statusId >= 7) {
        verdict = "Runtime Error";
      } else if (statusId !== 3) {
        throw new Error(
          `Unexpected Judge0 status: ${data.status?.description ?? statusId}`,
        );
      } else if (tc.expectedOutput !== undefined) {
        verdict = compareOutputs(
          stdout,
          tc.expectedOutput,
          req.checkerMode,
          req.floatTolerance,
          req.customCheckerConfig,
        )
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
        diagnostics:
          verdict === "Runtime Error"
            ? parseCompilerDiagnostics(req.language, stderr, headLineOffset)
            : undefined,
      });
    }

    return { results };
  }
}
