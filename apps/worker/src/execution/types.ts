import type { CheckerMode, ExecutionDiagnostic, SupportedLanguage } from "@exam/shared";

export interface ExecutionCaseInput {
  id: string;
  input: string;
  expectedOutput?: string;
  isHidden?: boolean;
  weight?: number;
}

export interface ExecutionRequest {
  language: SupportedLanguage;
  code: string;
  cases: ExecutionCaseInput[];
  timeLimitMs: number;
  memoryLimitMb: number;
  checkerMode: CheckerMode;
  floatTolerance?: number;
  customCheckerConfig?: { caseSensitive?: boolean; ignoreExtraNewlines?: boolean } | null;
  headLineOffset?: number;
}

export interface ExecutionCaseResult {
  caseId: string;
  verdict:
    | "Accepted"
    | "Wrong Answer"
    | "Time Limit Exceeded"
    | "Memory Limit Exceeded"
    | "Runtime Error"
    | "Compilation Error";
  runtimeMs: number;
  memoryMb: number;
  actualOutput?: string;
  stderr?: string;
  errorCategory?: string;
  diagnostics?: ExecutionDiagnostic[];
}

export interface ExecutionResponse {
  compileError?: string;
  diagnostics?: ExecutionDiagnostic[];
  results: ExecutionCaseResult[];
}

export interface ExecutionService {
  readonly driverName: "local" | "judge0" | "onlinecompiler";
  execute(req: ExecutionRequest): Promise<ExecutionResponse>;
  verifyStartup?(): Promise<Record<SupportedLanguage, boolean>>;
}

