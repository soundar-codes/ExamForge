import { prisma } from "@exam/db";
import { CODING_QUESTION_MAX_MARKS, roundMarks2 } from "@exam/shared";

export interface SnapshotHiddenTest {
  id: string;
  input: string;
  expectedOutput: string;
  position: number;
  category: string;
}

export interface SnapshotQuestion {
  questionId: string;
  position: number;
  title: string;
  type: string;
  statement: string;
  ioFormat: string | null;
  constraints: string | null;
  contentBlocks?: unknown;
  diagramConfig?: unknown;
  hintConfig?: unknown;
  executionMode?: string;
  functionName?: string | null;
  parametersJson?: unknown;
  returnType?: string;
  dataStructures?: string[];
  comparisonMode?: string;
  schemaVersion?: number;
  harnessVersion?: string;
  maxMarks: number;
  requiredHiddenCount: number;
  hiddenTests: SnapshotHiddenTest[];
}

/**
 * Freezes an immutable examination question and hidden-test snapshot on first transition
 * to student-visible state (or first attempt start). Never overwrites an existing snapshot,
 * ensuring later edits or deletions of questions cannot retroactively alter historical marks.
 */
export async function ensureExamSnapshot(examId: string) {
  const existing = await prisma.examSnapshot.findUnique({ where: { examId } });
  if (existing) return existing;

  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      examQuestions: {
        orderBy: { position: "asc" },
        include: {
          question: {
            include: {
              testCases: {
                where: { isHidden: true, isSample: false },
                orderBy: { position: "asc" },
              },
            },
          },
        },
      },
    },
  });
  if (!exam) return null;

  let codingQuestionCount = 0;
  let maxNonCodingMarks = 0;

  const questions: SnapshotQuestion[] = exam.examQuestions.map((eq) => {
    const isCoding = eq.question.type === "CODING";
    if (isCoding) {
      codingQuestionCount++;
    } else {
      maxNonCodingMarks += Math.max(0, Number(eq.marks) || 0);
    }
    return {
      questionId: eq.questionId,
      position: eq.position,
      title: eq.question.title,
      type: eq.question.type,
      statement: eq.question.statement,
      ioFormat: eq.question.ioFormat,
      constraints: eq.question.constraints,
      contentBlocks: eq.question.contentBlocks ?? null,
      diagramConfig: eq.question.diagramConfig ?? null,
      hintConfig: eq.question.hintConfig ?? null,
      executionMode: eq.question.executionMode,
      functionName: eq.question.functionName,
      parametersJson: eq.question.parametersJson,
      returnType: eq.question.returnType,
      dataStructures: eq.question.dataStructures,
      comparisonMode: eq.question.comparisonMode,
      schemaVersion: eq.question.schemaVersion,
      harnessVersion: eq.question.harnessVersion,
      maxMarks: isCoding ? CODING_QUESTION_MAX_MARKS : Math.max(0, Number(eq.marks) || 0),
      requiredHiddenCount: isCoding ? eq.question.testCases.length : 0,
      hiddenTests: isCoding
        ? eq.question.testCases.map((tc) => ({
            id: tc.id,
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            position: tc.position,
            category: tc.category,
          }))
        : [],
    };
  });

  const maxCodingMarks = codingQuestionCount * CODING_QUESTION_MAX_MARKS;
  const totalMarks = roundMarks2(maxCodingMarks + maxNonCodingMarks);
  const cfg = (exam.proctoringConfig && typeof exam.proctoringConfig === "object")
    ? (exam.proctoringConfig as Record<string, unknown>)
    : {};
  const gradingPolicy = cfg.gradingPolicy === "BEST_SUBMISSION" ? "BEST_SUBMISSION" : "LATEST_SUBMISSION";

  return prisma.examSnapshot.upsert({
    where: { examId },
    update: {},
    create: {
      examId,
      version: 1,
      codingQuestionCount,
      maxCodingMarks,
      maxNonCodingMarks: roundMarks2(maxNonCodingMarks),
      totalMarks,
      gradingRulesJson: {
        codingQuestionMaxMarks: CODING_QUESTION_MAX_MARKS,
        hiddenOnly: true,
        equalWeightPerHiddenTest: true,
        gradingPolicy,
        sampleMarks: 0,
        aiLogicMarks: 0,
        proctoringPenaltyMarks: 0,
      },
      questionsJson: questions as never,
    },
  });
}
