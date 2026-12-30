import { generateAlgorithmAnimation, type AnimationAlgorithmType, type AnimationConfig } from "./animation-engine";
import type { QuestionParameter } from "./types";

export interface QuestionHintConfig {
  staffApproved: boolean;
  level1: {
    enabled: boolean;
    simpleExplanation: string;
    inputMeaning: string;
    outputMeaning: string;
    constraintsSummary: string;
  };
  level2: {
    enabled: boolean;
    visualSummary: string;
    animationConfig: AnimationConfig;
  };
  level3: {
    enabled: boolean;
    approachGuidance: string;
    suggestedDataStructures: string[];
    complexityHint?: string;
  };
}

function inferAnimationAlgorithm(params: {
  title: string;
  category: string;
  dataStructures: string[];
  parameters: QuestionParameter[];
  sampleInput?: string;
}): AnimationAlgorithmType {
  const text = `${params.title} ${params.category} ${params.dataStructures.join(" ")}`.toLowerCase();

  if (text.includes("cycle") || text.includes("slow") || text.includes("fast")) return "list_slow_fast";
  if (text.includes("reverse") && text.includes("list")) return "list_reversal";
  if (text.includes("linked list") || text.includes("listnode")) return "list_traversal";

  if (text.includes("level order") || text.includes("breadth") && text.includes("tree")) return "tree_level_order";
  if (text.includes("preorder")) return "tree_preorder";
  if (text.includes("inorder") || text.includes("bst") || text.includes("search tree")) return "tree_inorder";
  if (text.includes("postorder") || text.includes("depth") || text.includes("tree")) return "tree_postorder";

  if (text.includes("dfs")) return "graph_dfs";
  if (text.includes("shortest") || text.includes("weighted")) return "graph_edges";
  if (text.includes("graph") || text.includes("bfs")) return "graph_bfs";

  if (text.includes("island") || text.includes("matrix") || text.includes("rotate") || text.includes("grid")) {
    return "matrix_traversal";
  }
  if (text.includes("stack")) return "stack_ops";
  if (text.includes("queue")) return "queue_ops";
  if (text.includes("heap")) return "heap_ops";
  if (text.includes("trie")) return "trie_traversal";
  if (text.includes("binary search")) return "binary_search";
  if (text.includes("sliding window") || text.includes("subarray")) return "sliding_window";
  if (text.includes("climb") || text.includes("dp") || text.includes("dynamic")) return "dp_transitions";
  if (text.includes("sort") || text.includes("swap")) return "array_sort";

  if (params.sampleInput) {
    try {
      const parsed = JSON.parse(params.sampleInput);
      if (Array.isArray(parsed.nums)) return "sliding_window";
      if (Array.isArray(parsed.root)) return "tree_level_order";
      if (Array.isArray(parsed.head)) return "list_traversal";
      if (Array.isArray(parsed.edges)) return "graph_bfs";
      if (Array.isArray(parsed.matrix) || Array.isArray(parsed.grid)) return "matrix_traversal";
    } catch {
      // ignore
    }
  }
  return "dp_transitions";
}

function inferApproachGuidance(alg: AnimationAlgorithmType): {
  guidance: string;
  ds: string[];
  complexity: string;
} {
  switch (alg) {
    case "list_slow_fast":
      return {
        guidance: "Use two pointers moving at different speeds (e.g., 1 step vs 2 steps) to detect cycles or find midpoints without extra memory.",
        ds: ["Two Pointers", "Linked List"],
        complexity: "O(n) time, O(1) space",
      };
    case "list_reversal":
    case "list_traversal":
      return {
        guidance: "Track previous, current, and next node references iteratively so links can be inspected or updated safely.",
        ds: ["Linked List", "Pointer Variables"],
        complexity: "O(n) time, O(1) space",
      };
    case "tree_preorder":
    case "tree_inorder":
    case "tree_postorder":
    case "tree_level_order":
      return {
        guidance: "Explore tree nodes recursively (DFS) or level-by-level using a queue (BFS), handling null children as base cases.",
        ds: ["Binary Tree", "Queue / Recursion Stack"],
        complexity: "O(n) time, O(h) or O(w) space",
      };
    case "graph_bfs":
    case "graph_dfs":
    case "graph_edges":
      return {
        guidance: "Build an adjacency list and maintain a visited set/array to avoid revisiting vertices or entering cycles.",
        ds: ["Adjacency List", "Queue / Priority Queue", "Visited Set"],
        complexity: "O(V + E) time",
      };
    case "matrix_traversal":
      return {
        guidance: "Treat each cell (r, c) as a state, checking row/column bounds before visiting neighbors or swapping indices.",
        ds: ["2D Array", "DFS / BFS"],
        complexity: "O(m * n) time",
      };
    case "stack_ops":
    case "queue_ops":
      return {
        guidance: "Maintain an auxiliary structure alongside your primary container so aggregate queries (like min/top) stay O(1).",
        ds: ["Stack", "Queue"],
        complexity: "O(1) per operation",
      };
    case "dp_transitions":
      return {
        guidance: "Break the problem into overlapping subproblems and build the answer bottom-up from base cases.",
        ds: ["DP Array / State Variables"],
        complexity: "O(n) time, O(1) space",
      };
    default:
      return {
        guidance: "Identify what invariant or lookup table (e.g., hash map or two pointers) avoids repeated nested scans over the input.",
        ds: ["Hash Map", "Array"],
        complexity: "O(n) target time",
      };
  }
}

export function generateHintConfigForQuestion(input: {
  title: string;
  statement: string;
  constraints?: string | null;
  questionCategory?: string;
  dataStructures?: string[];
  parameters?: QuestionParameter[];
  returnType?: string;
  sampleInput?: string;
  sampleOutput?: string;
}): { config: QuestionHintConfig; animationValid: boolean; stepCount: number } {
  const alg = inferAnimationAlgorithm({
    title: input.title,
    category: input.questionCategory || "",
    dataStructures: input.dataStructures || [],
    parameters: input.parameters || [],
    sampleInput: input.sampleInput,
  });

  const paramDesc =
    input.parameters && input.parameters.length > 0
      ? input.parameters.map((p) => `\`${p.name}\` (${p.type})`).join(", ")
      : "the structured problem input";

  const animConfig: AnimationConfig = {
    algorithm: alg,
    sampleInput: input.sampleInput,
    title: `${input.title} — Sample Walkthrough`,
    isSolutionRevealing: false,
    staffApproved: true,
  };

  const animCheck = generateAlgorithmAnimation(animConfig, input.sampleInput);
  const stepCount = animCheck?.steps.length ?? 0;
  const approach = inferApproachGuidance(alg);

  const firstSentence = (input.statement || "").split(/(?<=[.!?])\s+/)[0] || input.statement;

  const config: QuestionHintConfig = {
    staffApproved: false,
    level1: {
      enabled: true,
      simpleExplanation: `In "${input.title}", your goal is: ${firstSentence}`,
      inputMeaning: `Your function receives ${paramDesc}${input.sampleInput ? ` (for example, ${input.sampleInput.slice(0, 120)})` : ""}.`,
      outputMeaning: `Return a value of type \`${input.returnType || "expected output"}\`${input.sampleOutput ? ` (for Sample 1, expected output is ${input.sampleOutput})` : ""}.`,
      constraintsSummary: input.constraints?.trim() || "Respect standard time and memory limits for all inputs.",
    },
    level2: {
      enabled: stepCount > 0,
      visualSummary:
        stepCount > 0
          ? `Step-by-step interactive walkthrough of Sample 1 (${stepCount} steps) showing how the data structure state evolves.`
          : "Visual walkthrough using the public sample case.",
      animationConfig: animConfig,
    },
    level3: {
      enabled: false, // Disabled by default unless staff explicitly permits
      approachGuidance: approach.guidance,
      suggestedDataStructures: approach.ds,
      complexityHint: approach.complexity,
    },
  };

  return { config, animationValid: stepCount > 0, stepCount };
}

export function sanitizeHintConfigForStudent(params: {
  rawHintConfig: unknown;
  examAllowLevel1: boolean;
  examAllowLevel2: boolean;
  examAllowLevel3: boolean;
  isPractice: boolean;
  fallbackInput: {
    title: string;
    statement: string;
    constraints?: string | null;
    questionCategory?: string;
    dataStructures?: string[];
    parameters?: QuestionParameter[];
    returnType?: string;
    sampleInput?: string;
    sampleOutput?: string;
  };
}): QuestionHintConfig {
  const raw =
    params.rawHintConfig && typeof params.rawHintConfig === "object" && Object.keys(params.rawHintConfig).length > 0
      ? (params.rawHintConfig as QuestionHintConfig)
      : generateHintConfigForQuestion(params.fallbackInput).config;

  return {
    staffApproved: Boolean(raw.staffApproved),
    level1: {
      ...raw.level1,
      enabled: params.examAllowLevel1 && (raw.level1?.enabled ?? true),
    },
    level2: {
      ...raw.level2,
      enabled: params.examAllowLevel2 && (raw.level2?.enabled ?? true),
    },
    level3: {
      enabled: (params.isPractice || params.examAllowLevel3) && Boolean(raw.level3?.enabled),
      approachGuidance:
        (params.isPractice || params.examAllowLevel3) && raw.level3?.enabled
          ? raw.level3.approachGuidance
          : "Approach hints are disabled by your instructor for this examination.",
      suggestedDataStructures:
        (params.isPractice || params.examAllowLevel3) && raw.level3?.enabled
          ? raw.level3.suggestedDataStructures || []
          : [],
      complexityHint:
        (params.isPractice || params.examAllowLevel3) && raw.level3?.enabled ? raw.level3.complexityHint : undefined,
    },
  };
}
