import { z } from "zod";

export const ROLES = ["ADMIN", "TEACHER", "STUDENT"] as const;
export type Role = (typeof ROLES)[number];

export const LANGUAGES = ["python", "java", "c", "cpp", "javascript", "sql"] as const;
export type SupportedLanguage = (typeof LANGUAGES)[number];

export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  python: "Python 3",
  java: "Java 17+",
  c: "C (GCC)",
  cpp: "C++17 (G++)",
  javascript: "JavaScript (Node.js)",
  sql: "SQL (PostgreSQL / SQLite)",
};

export const QUESTION_TYPES = ["CODING", "MCQ_SINGLE", "MCQ_MULTI", "SHORT_ANSWER", "SQL"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const DIFFICULTIES = ["Easy", "Medium", "Hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const CHECKER_MODES = ["exact", "ignore_whitespace", "float_tolerance"] as const;
export type CheckerMode = (typeof CHECKER_MODES)[number];

export const EXAM_TYPES = ["Weekly Quiz", "Mid-term", "Placement Drill", "Mock Test"] as const;
export const EXAM_MODES = ["MCQ_ONLY", "CODING_ONLY", "MIXED"] as const;
export type ExamMode = (typeof EXAM_MODES)[number];
export const EXAM_STATUSES = ["DRAFT", "SCHEDULED", "LIVE", "ENDED", "EVALUATED"] as const;

export const DEFAULT_STARTER_TEMPLATES: Record<string, { headCode: string; bodyCode: string; tailCode: string }> = {
  cpp: {
    headCode: "",
    bodyCode: "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n\n    return 0;\n}\n",
    tailCode: "",
  },
  java: {
    headCode: "",
    bodyCode: "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n\n    }\n}\n",
    tailCode: "",
  },
  python: {
    headCode: "",
    bodyCode: "def main():\n    pass\n\nif __name__ == \"__main__\":\n    main()\n",
    tailCode: "",
  },
  c: {
    headCode: "",
    bodyCode: "#include <stdio.h>\n\nint main(void) {\n\n    return 0;\n}\n",
    tailCode: "",
  },
  javascript: {
    headCode: "",
    bodyCode: "'use strict';\nconst fs = require('fs');\n\nfunction main() {\n  const input = fs.readFileSync(0, 'utf8').trim();\n}\n\nmain();\n",
    tailCode: "",
  },
  sql: {
    headCode: "",
    bodyCode: "-- Write your SQL query below\nSELECT 1;\n",
    tailCode: "",
  },
};

export interface ExecutionDiagnostic {
  file?: string;
  line?: number;
  column?: number;
  severity: "error" | "warning";
  message: string;
  errorType?: string;
}

export const PROCTOR_EVENT_SEVERITY = {
  tab_switch: "medium",
  fullscreen_exit: "high",
  copy_paste: "medium",
  face_not_found: "low",
  multiple_faces: "high",
  network_disconnect: "low",
  devtools_attempt: "high",
  phone_detected: "high",
  camera_disconnected: "medium",
  focus_loss: "medium",
} as const;

export type ProctorEventType = keyof typeof PROCTOR_EVENT_SEVERITY;
export type ProctorSeverity = (typeof PROCTOR_EVENT_SEVERITY)[ProctorEventType];

export const loginSchema = z.object({
  email: z.string().email().optional(),
  accessCode: z.string().min(4).optional(),
  password: z.string().min(1).optional(),
  deviceFingerprint: z.string().optional(),
});

export const testCaseInputSchema = z.object({
  input: z.string(),
  expectedOutput: z.string(),
  isSample: z.boolean().default(false),
  isHidden: z.boolean().default(true),
  groupName: z.string().default("default"),
  weight: z.number().min(0).default(1),
  explanation: z.string().optional().nullable(),
});

export const mcqOptionInputSchema = z.object({
  label: z.string().min(1),
  isCorrect: z.boolean().default(false),
  position: z.number().int().min(0).default(0),
});

export const createQuestionSchema = z.object({
  type: z.enum(QUESTION_TYPES),
  title: z.string().min(3).max(200),
  statement: z.string().min(5),
  constraints: z.string().optional().nullable(),
  ioFormat: z.string().optional().nullable(),
  difficulty: z.enum(DIFFICULTIES).default("Medium"),
  subject: z.string().min(1).max(100).default("General"),
  topic: z.string().min(1).max(100),
  tags: z.array(z.string()).default([]),
  marks: z.number().positive().default(10),
  negativeMarks: z.number().min(0).default(0),
  partialScoring: z.boolean().default(true),
  timeLimitMs: z.number().int().min(100).max(30000).default(2000),
  memoryLimitMb: z.number().int().min(16).max(1024).default(256),
  allowedLanguages: z.array(z.enum(LANGUAGES)).default([...LANGUAGES]),
  checkerMode: z.enum(CHECKER_MODES).default("ignore_whitespace"),
  floatTolerance: z.number().positive().default(1e-6),
  customCheckerConfig: z
    .object({
      caseSensitive: z.boolean().default(true),
      ignoreExtraNewlines: z.boolean().default(false),
    })
    .optional()
    .nullable(),
  shuffleOptions: z.boolean().default(false),
  referenceSolution: z.string().optional().nullable(),
  referenceLanguage: z.enum(LANGUAGES).optional().nullable(),
  functionName: z.string().optional().nullable(),
  sqlDialect: z.string().optional().nullable(),
  sqlSchema: z.string().optional().nullable(),
  sqlSeedData: z.string().optional().nullable(),
  sqlOrderSensitive: z.boolean().default(false),
  isPublic: z.boolean().default(true),
  testCases: z.array(testCaseInputSchema).optional(),
  mcqOptions: z.array(mcqOptionInputSchema).optional(),
  expectedShortAnswer: z.string().optional().nullable(),
});

export const createTemplateSchema = z.object({
  scope: z.enum(["GLOBAL", "EXAM", "QUESTION"]),
  examId: z.string().optional().nullable(),
  questionId: z.string().optional().nullable(),
  language: z.enum(LANGUAGES),
  headCode: z.string().default(""),
  bodyCode: z.string().default(""),
  tailCode: z.string().default(""),
});

export const createExamSchema = z.object({
  title: z.string().min(3).max(200),
  examType: z.enum(EXAM_TYPES).default("Weekly Quiz"),
  examMode: z.enum(EXAM_MODES).default("MIXED"),
  instructions: z.string().default(""),
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  durationMinutes: z.number().int().min(1).max(43200),
  isPractice: z.boolean().default(false),
  shuffleQuestions: z.boolean().default(false),
  shuffleOptions: z.boolean().default(false),
  negativeMarking: z.boolean().default(false),
  allowedLanguages: z.array(z.enum(LANGUAGES)).default([...LANGUAGES]),
  maxViolations: z.number().int().min(1).max(50).default(5),
  proctoringConfig: z
    .object({
      requireFullscreen: z.boolean().default(true),
      requireCamera: z.boolean().default(true),
      detectTabSwitch: z.boolean().default(true),
      detectCopyPaste: z.boolean().default(true),
      snapshotIntervalSec: z.number().int().min(10).max(300).default(45),
      gradingPolicy: z.enum(["BEST_SUBMISSION", "LATEST_SUBMISSION"]).default("BEST_SUBMISSION"),
    })
    .default({}),
  resultVisibility: z.enum(["IMMEDIATE", "AFTER_PUBLISH", "HIDDEN"]).default("AFTER_PUBLISH"),
  passPercentage: z.number().min(0).max(100).default(40),
  status: z.enum(["DRAFT", "SCHEDULED", "LIVE"]).optional(),
  studentIds: z.array(z.string().min(1)).optional(),
  targetAllStudents: z.boolean().optional(),
  targetDepartment: z.string().optional().nullable(),
  targetYear: z.number().int().min(1).max(6).optional().nullable(),
  targetSection: z.string().optional().nullable(),
  sections: z
    .array(
      z.object({
        title: z.string().min(1),
        instructions: z.string().default(""),
        durationMinutes: z.number().int().min(1).optional().nullable(),
        marks: z.number().min(0).default(0),
        negativeMarking: z.boolean().optional().nullable(),
        allowSkip: z.boolean().default(true),
        allowRevisit: z.boolean().default(true),
        position: z.number().int().min(0),
      })
    )
    .optional(),
  questions: z
    .array(
      z.object({
        questionId: z.string(),
        sectionIndex: z.number().int().min(0).optional().nullable(),
        position: z.number().int().min(0),
        marks: z.number().positive(),
      })
    )
    .default([]),
});

export function normalizeLineEndings(s: string): string {
  return s.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/[ \t]+$/gm, "").trimEnd();
}

export function renderTemplate(
  tpl: { headCode: string; bodyCode: string; tailCode: string },
  vars: Record<string, string>
) {
  const apply = (str: string) =>
    Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{{${k}}}`, v), str);
  return {
    headCode: apply(tpl.headCode),
    bodyCode: apply(tpl.bodyCode),
    tailCode: apply(tpl.tailCode),
  };
}

export * from "./testcase-generator";
export * from "./platform-importers";
export * from "./security-state";
export * from "./content-blocks";
export * from "./tech-news";
export * from "./exam-io";
