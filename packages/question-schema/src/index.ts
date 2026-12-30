import { z } from "zod";

export const DifficultySchema = z.enum(["Easy", "Medium", "Hard"]);
export type QuestionDifficulty = z.infer<typeof DifficultySchema>;

export const ValidationStatusSchema = z.enum([
  "VERIFIED",
  "PARTIALLY_VERIFIED",
  "UNVERIFIED",
  "NEEDS_CORRECTION",
]);
export type ValidationStatus = z.infer<typeof ValidationStatusSchema>;

export const ReviewStatusSchema = z.enum([
  "PENDING_REVIEW",
  "APPROVED",
  "NEEDS_REVISION",
]);
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;

export const TestCaseOriginSchema = z.enum([
  "SOURCE_PDF",
  "STAFF_ADDED",
  "GENERATED_VERIFIED",
  "GENERATED_UNVERIFIED",
]);

export const TestCaseItemSchema = z.object({
  id: z.string().min(1),
  input: z.string(),
  expectedOutput: z.string(),
  explanation: z.string().optional().default(""),
  isSample: z.boolean().default(false),
  isHidden: z.boolean().default(true),
  weight: z.number().min(0).default(10),
  category: z.string().default("basic"),
  origin: TestCaseOriginSchema.default("SOURCE_PDF"),
  verified: z.boolean().default(false),
});
export type TestCaseItem = z.infer<typeof TestCaseItemSchema>;

export const NormalizedQuestionSchema = z.object({
  questionId: z.string().min(1),
  questionNumber: z.number().int().min(1),
  title: z.string().min(1),
  description: z.string(),
  inputFormat: z.string().default(""),
  outputFormat: z.string().default(""),
  constraints: z.string().default(""),
  sampleTestCases: z.array(TestCaseItemSchema).default([]),
  hiddenTestCases: z.array(TestCaseItemSchema).default([]),
  difficulty: DifficultySchema.default("Medium"),
  marks: z.number().positive().default(10),
  timeLimit: z.number().int().min(500).max(30000).default(2000),
  memoryLimit: z.number().int().min(64).max(2048).default(256),
  supportedLanguages: z.array(z.string()).default(["c", "cpp17", "java", "python3"]),
  starterCode: z.record(z.string(), z.string()).default({}),
  referenceSolution: z.string().default(""),
  referenceLanguage: z.string().default("python3"),
  sourcePages: z.array(z.number().int().min(1)).default([1]),
  rawExtractedText: z.string().default(""),
  extractionConfidence: z.number().min(0).max(1).default(0.5),
  missingFields: z.array(z.string()).default([]),
  ambiguityWarnings: z.array(z.string()).default([]),
  aiGeneratedFields: z.array(z.string()).default([]),
  validationStatus: ValidationStatusSchema.default("UNVERIFIED"),
  reviewStatus: ReviewStatusSchema.default("PENDING_REVIEW"),
});
export type NormalizedQuestion = z.infer<typeof NormalizedQuestionSchema>;

export const AssessmentPackageSchema = z.object({
  packageVersion: z.literal("1.0"),
  assessmentId: z.string().min(1),
  assessmentTitle: z.string().min(1),
  sourceFileName: z.string().default("question-paper.pdf"),
  createdAt: z.string(),
  totalPages: z.number().int().min(1).default(1),
  questions: z.array(NormalizedQuestionSchema),
  contestMetadata: z
    .object({
      contestUrl: z.string().default(""),
      scheduledStartIst: z.string().default(""),
      scheduledEndIst: z.string().default(""),
      durationMinutes: z.number().int().min(5).default(90),
      publicationStatus: z.enum(["DRAFT", "READY_FOR_HACKERRANK", "STAFF_CONFIRMED_PUBLISHED"]).default("DRAFT"),
      sebEnabled: z.boolean().default(false),
    })
    .default({}),
});
export type AssessmentPackage = z.infer<typeof AssessmentPackageSchema>;

export function normalizeLineEndings(text: string): string {
  return (text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/[ \t]+$/gm, "").trimEnd();
}

export function detectMissingAndAmbiguities(q: NormalizedQuestion): {
  missingFields: string[];
  ambiguityWarnings: string[];
} {
  const missingFields: string[] = [];
  const ambiguityWarnings: string[] = [];

  if (!q.title.trim() || q.title.trim().length < 3) missingFields.push("title");
  if (!q.description.trim() || q.description.trim().length < 15) missingFields.push("description");
  if (!q.inputFormat.trim()) missingFields.push("inputFormat");
  if (!q.outputFormat.trim()) missingFields.push("outputFormat");
  if (!q.constraints.trim()) missingFields.push("constraints");
  if (q.sampleTestCases.length === 0) missingFields.push("sampleTestCases");

  if (q.sampleTestCases.some((tc) => !tc.expectedOutput.trim())) {
    ambiguityWarnings.push("One or more sample test cases have empty expected output.");
  }
  if (q.hiddenTestCases.some((tc) => !tc.verified)) {
    ambiguityWarnings.push("Some hidden test cases are unverified and require staff verification before grading.");
  }
  if (q.constraints && !/[<>=≤≥0-9]/.test(q.constraints)) {
    ambiguityWarnings.push("Constraints section does not appear to contain numeric bounds.");
  }
  if (q.extractionConfidence < 0.6) {
    ambiguityWarnings.push("Low extraction confidence — compare carefully against source PDF.");
  }

  return { missingFields, ambiguityWarnings };
}

export function findDuplicateQuestions(questions: NormalizedQuestion[]): { indexA: number; indexB: number; reason: string }[] {
  const dupes: { indexA: number; indexB: number; reason: string }[] = [];
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (let i = 0; i < questions.length; i++) {
    for (let j = i + 1; j < questions.length; j++) {
      const tA = norm(questions[i].title);
      const tB = norm(questions[j].title);
      const dA = norm(questions[i].description);
      const dB = norm(questions[j].description);
      if (tA && tA === tB) {
        dupes.push({ indexA: i, indexB: j, reason: `Duplicate title "${questions[i].title}"` });
      } else if (dA.length > 30 && dA === dB) {
        dupes.push({ indexA: i, indexB: j, reason: "Identical problem description" });
      }
    }
  }
  return dupes;
}

export function normalizeQuestion(input: Partial<NormalizedQuestion> & { questionId: string; questionNumber: number; title: string }): NormalizedQuestion {
  const base = NormalizedQuestionSchema.parse({
    ...input,
    title: input.title.trim(),
    description: normalizeLineEndings(input.description || ""),
    inputFormat: normalizeLineEndings(input.inputFormat || ""),
    outputFormat: normalizeLineEndings(input.outputFormat || ""),
    constraints: normalizeLineEndings(input.constraints || ""),
  });
  const checks = detectMissingAndAmbiguities(base);
  const allVerifiedHidden =
    base.hiddenTestCases.length > 0 && base.hiddenTestCases.every((t) => t.verified);
  const validationStatus: ValidationStatus =
    checks.missingFields.length > 0
      ? "NEEDS_CORRECTION"
      : allVerifiedHidden
      ? "VERIFIED"
      : base.sampleTestCases.length > 0
      ? "PARTIALLY_VERIFIED"
      : "UNVERIFIED";

  return {
    ...base,
    missingFields: checks.missingFields,
    ambiguityWarnings: checks.ambiguityWarnings,
    validationStatus,
  };
}
