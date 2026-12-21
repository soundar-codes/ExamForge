import { spawn } from "child_process";
import fs from "fs/promises";
import path from "path";
import os from "os";
import type { SupportedLanguage } from "@exam/shared";
import { compareOutputs } from "./checker";
import { classifyRuntimeError, parseCompilerDiagnostics } from "./diagnostics";
import type { ExecutionCaseResult, ExecutionRequest, ExecutionResponse, ExecutionService } from "./types";

const MAX_OUTPUT_BYTES = 64 * 1024; // 64 KB output cap

interface SpawnResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  durationMs: number;
}

function runProcess(
  cmd: string,
  args: string[],
  stdinData: string,
  timeoutMs: number
): Promise<SpawnResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });

    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdoutBytes < MAX_OUTPUT_BYTES) {
        const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stdoutBytes);
        stdoutChunks.push(slice);
        stdoutBytes += slice.length;
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrBytes < MAX_OUTPUT_BYTES) {
        const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stderrBytes);
        stderrChunks.push(slice);
        stderrBytes += slice.length;
      }
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        exitCode: code,
        signal,
        timedOut,
        durationMs: Date.now() - start,
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        stdout: "",
        stderr: err.message,
        exitCode: 1,
        signal: null,
        timedOut: false,
        durationMs: Date.now() - start,
      });
    });

    if (stdinData) {
      child.stdin.write(stdinData);
    }
    child.stdin.end();
  });
}

function bwrapArgs(workdir: string, cpuSec: number, innerCmd: string[]): string[] {
  return [
    "--ro-bind", "/", "/",
    "--dev", "/dev",
    "--proc", "/proc",
    "--tmpfs", "/tmp",
    "--bind", workdir, "/tmp/work",
    "--chdir", "/tmp/work",
    "--unshare-net",
    "--unshare-pid",
    "--die-with-parent",
    "prlimit",
    `--cpu=${cpuSec}`,
    "--fsize=10485760", // 10 MB max file size
    ...innerCmd,
  ];
}

export class LocalBwrapDriver implements ExecutionService {
  readonly driverName = "local" as const;

  async execute(req: ExecutionRequest): Promise<ExecutionResponse> {
    const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "exam-run-"));
    try {
      const { compileCmd, runCmd, sourceFile } = this.getCommands(req.language, req.memoryLimitMb);
      await fs.writeFile(path.join(workdir, sourceFile), req.code, "utf8");
      const headLineOffset = req.headLineOffset ?? 0;

      if (compileCmd) {
        const comp = await runProcess(
          "bwrap",
          bwrapArgs(workdir, 10, compileCmd),
          "",
          15_000
        );
        if (comp.exitCode !== 0 || comp.timedOut) {
          const msg = comp.timedOut ? "Compilation timed out" : (comp.stderr || comp.stdout || "Compilation failed");
          const diagnostics = comp.timedOut ? [] : parseCompilerDiagnostics(req.language, msg, headLineOffset);
          return {
            compileError: msg,
            diagnostics,
            results: req.cases.map((c) => ({
              caseId: c.id,
              verdict: "Compilation Error",
              runtimeMs: comp.durationMs,
              memoryMb: 0,
              stderr: msg,
              errorCategory: "Compilation Error",
              diagnostics,
            })),
          };
        }
      }

      const cpuSec = Math.max(1, Math.ceil(req.timeLimitMs / 1000) + 1);
      const results: ExecutionCaseResult[] = [];

      for (const tc of req.cases) {
        const res = await runProcess(
          "bwrap",
          bwrapArgs(workdir, cpuSec, runCmd),
          tc.input,
          req.timeLimitMs + 250
        );

        let verdict: ExecutionCaseResult["verdict"] = "Accepted";
        let errorCategory: string | undefined;
        let diagnostics = undefined;
        if (res.timedOut) {
          verdict = "Time Limit Exceeded";
          errorCategory = "Time Limit Exceeded";
        } else if (res.exitCode !== 0 || res.signal) {
          const classified = classifyRuntimeError(res.stderr, res.exitCode, res.signal);
          errorCategory = classified.errorCategory;
          verdict = classified.isMemoryLimit ? "Memory Limit Exceeded" : "Runtime Error";
          diagnostics = parseCompilerDiagnostics(req.language, res.stderr, headLineOffset);
        } else if (tc.expectedOutput !== undefined) {
          const ok = compareOutputs(res.stdout, tc.expectedOutput, req.checkerMode, req.floatTolerance, req.customCheckerConfig);
          verdict = ok ? "Accepted" : "Wrong Answer";
        }

        results.push({
          caseId: tc.id,
          verdict,
          runtimeMs: res.durationMs,
          memoryMb: 16,
          actualOutput: res.stdout,
          stderr: res.stderr || (res.signal ? `Terminated by signal ${res.signal}` : ""),
          errorCategory,
          diagnostics,
        });
      }

      return { results };
    } finally {
      await fs.rm(workdir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private getCommands(
    lang: SupportedLanguage,
    memoryLimitMb = 256
  ): {
    sourceFile: string;
    compileCmd: string[] | null;
    runCmd: string[];
  } {
    switch (lang) {
      case "python":
        return { sourceFile: "main.py", compileCmd: null, runCmd: ["python3", "main.py"] };
      case "javascript":
        return { sourceFile: "main.js", compileCmd: null, runCmd: ["node", "main.js"] };
      case "c":
        return {
          sourceFile: "main.c",
          compileCmd: ["gcc", "-O2", "main.c", "-o", "main", "-lm"],
          runCmd: ["./main"],
        };
      case "cpp":
        return {
          sourceFile: "main.cpp",
          compileCmd: ["g++", "-std=c++17", "-O2", "main.cpp", "-o", "main"],
          runCmd: ["./main"],
        };
      case "java":
        return {
          sourceFile: "Main.java",
          compileCmd: ["javac", "Main.java"],
          runCmd: ["java", `-Xmx${Math.max(64, Math.min(1024, memoryLimitMb))}m`, "Main"],
        };
      case "sql":
        return {
          sourceFile: "query.sql",
          compileCmd: null,
          runCmd: ["echo", "SQL uses sql-runner"],
        };
    }
  }

  async verifyStartup(): Promise<Record<SupportedLanguage, boolean>> {
    const samples: Record<Exclude<SupportedLanguage, "sql">, string> = {
      python: "print('hello')",
      javascript: "console.log('hello')",
      c: '#include <stdio.h>\nint main(){printf("hello\\n");return 0;}',
      cpp: '#include <iostream>\nint main(){std::cout<<"hello\\n";return 0;}',
      java: 'public class Main { public static void main(String[] a){ System.out.println("hello"); } }',
    };

    const status = {} as Record<SupportedLanguage, boolean>;
    status.sql = true;
    for (const [lang, code] of Object.entries(samples) as [SupportedLanguage, string][]) {
      try {
        const res = await this.execute({
          language: lang,
          code,
          cases: [{ id: "hello", input: "", expectedOutput: "hello" }],
          timeLimitMs: 3000,
          memoryLimitMb: 256,
          checkerMode: "ignore_whitespace",
        });
        status[lang] = res.results[0]?.verdict === "Accepted";
      } catch (err) {
        console.error(`[bwrap] Startup check failed for ${lang}:`, err instanceof Error ? err.message : err);
        status[lang] = false;
      }
    }
    const anyFailed = (["python", "javascript", "c", "cpp", "java"] as const).some((l) => !status[l]);
    if (anyFailed) {
      console.error(
        "[bwrap] WARNING: One or more languages failed bubblewrap sandbox verification. " +
          "Ensure 'bwrap' and compilers (gcc, g++, python3, javac/java) are installed and user namespaces are permitted, " +
          "or switch to EXECUTION_DRIVER=judge0."
      );
    }
    return status;
  }
}
