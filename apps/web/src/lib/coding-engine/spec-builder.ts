import type {
  CanonicalQuestionSpec,
  ComparisonMode,
  DiagramConfig,
  QuestionExecutionMode,
  QuestionParameter,
  ReturnType,
} from "./types";

export interface QuestionRowForSpec {
  id: string;
  title: string;
  difficulty?: string | null;
  topic?: string | null;
  questionCategory?: string | null;
  statement: string;
  constraints?: string | null;
  executionMode?: string | null;
  schemaVersion?: number | null;
  harnessVersion?: string | null;
  functionName?: string | null;
  parametersJson?: unknown;
  returnType?: string | null;
  dataStructures?: string[] | null;
  comparisonMode?: string | null;
  floatTolerance?: number | null;
  diagramConfig?: unknown;
}

const VALID_COMP_MODES = new Set<string>([
  "EXACT_INT",
  "EXACT_BOOL",
  "EXACT_STRING",
  "FLOAT_TOLERANCE",
  "ARRAY_EXACT",
  "ARRAY_UNORDERED",
  "MATRIX_EXACT",
  "MATRIX_UNORDERED_ROWS",
  "LINKED_LIST",
  "BINARY_TREE",
  "GRAPH",
  "IN_PLACE_ARRAY",
  "DESIGN_SEQUENCE",
]);

function inferComparisonMode(ret: ReturnType, raw?: string | null): ComparisonMode {
  if (raw && VALID_COMP_MODES.has(raw)) return raw as ComparisonMode;
  switch (ret) {
    case "int":
    case "long":
      return "EXACT_INT";
    case "double":
      return "FLOAT_TOLERANCE";
    case "boolean":
      return "EXACT_BOOL";
    case "string":
      return "EXACT_STRING";
    case "int[]":
    case "string[]":
      return "ARRAY_EXACT";
    case "int[][]":
      return "MATRIX_EXACT";
    case "ListNode":
      return "LINKED_LIST";
    case "TreeNode":
      return "BINARY_TREE";
    case "DesignOutput":
      return "DESIGN_SEQUENCE";
    default:
      return "EXACT_INT";
  }
}

export function buildCanonicalQuestionSpec(q: QuestionRowForSpec): CanonicalQuestionSpec {
  const rawMode = (q.executionMode || "STDIO").toUpperCase();
  const params = Array.isArray(q.parametersJson) ? (q.parametersJson as QuestionParameter[]) : [];
  const executionMode: QuestionExecutionMode =
    rawMode === "FUNCTION" && Boolean(q.functionName) && params.length > 0 ? "FUNCTION" : "STDIO";
  const ret = (q.returnType || "int") as ReturnType;
  const rawDiff = q.difficulty === "Easy" || q.difficulty === "Hard" ? q.difficulty : "Medium";
  const rawDiagram =
    q.diagramConfig && typeof q.diagramConfig === "object"
      ? (q.diagramConfig as Partial<DiagramConfig>)
      : {};
  const diagramConfig: DiagramConfig = {
    type: rawDiagram.type ?? "none",
    primaryParam: rawDiagram.primaryParam,
    directed: rawDiagram.directed,
    weighted: rawDiagram.weighted,
  };

  return {
    id: q.id,
    title: q.title,
    difficulty: rawDiff,
    category: q.questionCategory || q.topic || "Algorithms",
    description: q.statement,
    constraints: q.constraints || "",
    executionMode,
    schemaVersion: Number(q.schemaVersion) || 1,
    harnessVersion: q.harnessVersion || "1.0.0",
    functionName: q.functionName || "solve",
    parameters: params,
    returnType: ret,
    dataStructures: Array.isArray(q.dataStructures) ? q.dataStructures : [],
    comparisonMode: inferComparisonMode(ret, q.comparisonMode),
    floatTolerance: typeof q.floatTolerance === "number" ? q.floatTolerance : 1e-6,
    diagramConfig,
  };
}
