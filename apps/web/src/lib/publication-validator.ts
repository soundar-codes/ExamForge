import { prisma } from "@exam/db";
import { generateStarterCodeForLanguage } from "./coding-engine/starter-generator";
import { generateAlgorithmAnimation, type AnimationConfig } from "./coding-engine/animation-engine";
import type { CanonicalQuestionSpec, CodingLanguage, QuestionParameter } from "./coding-engine/types";

const REQUIRED_LANGUAGES: CodingLanguage[] = ["c", "cpp", "python", "java"];

export interface QuestionPublicationValidation {
  questionId: string;
  title: string;
  valid: boolean;
  errors: string[];
}

export async function validateQuestionForPublication(questionId: string): Promise<QuestionPublicationValidation> {
  const q = await prisma.question.findUnique({
    where: { id: questionId },
    include: {
      testCases: { orderBy: { position: "asc" } },
    },
  });
  if (!q) {
    return { questionId, title: "Unknown", valid: false, errors: ["Question not found"] };
  }
  if (q.type !== "CODING") {
    return { questionId: q.id, title: q.title, valid: true, errors: [] };
  }

  const errors: string[] = [];
  const samples = q.testCases.filter((tc) => !tc.isHidden);
  const hidden = q.testCases.filter((tc) => tc.isHidden);

  if (samples.length !== 2) {
    errors.push(`Must have exactly 2 public sample test cases (found ${samples.length}).`);
  }
  if (samples.some((s) => !s.input.trim() || !s.expectedOutput.trim())) {
    errors.push("All public sample test cases must have non-empty input and expectedOutput.");
  }

  if (hidden.length < 5 || hidden.length > 6) {
    errors.push(`Must have 5 to 6 hidden test cases (found ${hidden.length}).`);
  }
  if (hidden.some((h) => !h.staffApproved)) {
    errors.push("All hidden test cases must be reviewed and approved by staff.");
  }
  if (hidden.some((h) => !h.input.trim() || !h.expectedOutput.trim())) {
    errors.push("All hidden test cases must have non-empty input and expectedOutput.");
  }

  for (const lang of REQUIRED_LANGUAGES) {
    if (!q.allowedLanguages.includes(lang)) {
      errors.push(`Required language "${lang}" is missing from allowedLanguages.`);
    }
  }

  if (q.executionMode === "FUNCTION") {
    if (!q.functionName?.trim()) {
      errors.push("Function-based coding question requires functionName.");
    }
    const spec: CanonicalQuestionSpec = {
      id: q.id,
      title: q.title,
      difficulty: q.difficulty,
      category: q.questionCategory,
      description: q.statement,
      constraints: q.constraints || "",
      executionMode: "FUNCTION",
      schemaVersion: q.schemaVersion,
      harnessVersion: q.harnessVersion,
      functionName: q.functionName || "solve",
      parameters: Array.isArray(q.parametersJson) ? (q.parametersJson as unknown as QuestionParameter[]) : [],
      returnType: (q.returnType as CanonicalQuestionSpec["returnType"]) || "int",
      dataStructures: q.dataStructures || [],
      comparisonMode: (q.comparisonMode as CanonicalQuestionSpec["comparisonMode"]) || "EXACT_INT",
      diagramConfig: (q.diagramConfig as unknown as CanonicalQuestionSpec["diagramConfig"]) || { type: "none" },
    };
    for (const lang of REQUIRED_LANGUAGES) {
      const starter = generateStarterCodeForLanguage(spec, lang);
      if (!starter || starter.trim().length < 15) {
        errors.push(`Starter code generation failed for ${lang}.`);
      }
    }
  }

  const hintCfg = q.hintConfig as { staffApproved?: boolean; level2?: { enabled?: boolean; animationConfig?: AnimationConfig } } | null;
  if (!hintCfg || !hintCfg.staffApproved) {
    errors.push("Question must have a staff-approved visual hint configuration.");
  } else if (hintCfg.level2?.enabled && hintCfg.level2.animationConfig) {
    const anim = generateAlgorithmAnimation(hintCfg.level2.animationConfig, samples[0]?.input);
    if (!anim || anim.steps.length === 0) {
      errors.push("Approved Level 2 visual hint animation produced 0 valid steps.");
    }
  }

  return {
    questionId: q.id,
    title: q.title,
    valid: errors.length === 0,
    errors,
  };
}

export async function validateExamForPublication(examId: string): Promise<{
  valid: boolean;
  questionResults: QuestionPublicationValidation[];
}> {
  const eqs = await prisma.examQuestion.findMany({
    where: { examId },
    select: { questionId: true },
  });
  const results = await Promise.all(eqs.map((eq) => validateQuestionForPublication(eq.questionId)));
  return {
    valid: results.every((r) => r.valid),
    questionResults: results.filter((r) => !r.valid),
  };
}
