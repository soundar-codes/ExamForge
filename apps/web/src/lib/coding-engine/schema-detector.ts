import type { ParamType, QuestionExecutionMode, QuestionParameter, ReturnType } from "./types";
import { extractExplicitFunctionContract } from "./io-formatter";

export interface DetectedSchemaSuggestion {
  executionMode: QuestionExecutionMode;
  functionName: string;
  parameters: QuestionParameter[];
  returnType: ReturnType;
  dataStructures: string[];
  confidence: "high" | "medium" | "low";
  ambiguousFields: string[];
  notes: string[];
}

const KNOWN_PARAM_TYPES = new Set<ParamType>([
  "int",
  "long",
  "double",
  "boolean",
  "string",
  "int[]",
  "long[]",
  "double[]",
  "string[]",
  "int[][]",
  "int[][][]",
  "char[][]",
  "ListNode",
  "ListNodeCycle",
  "IndexedListNode",
  "TreeNode",
  "NaryNode",
  "GraphAdj",
  "WeightedEdges",
  "DesignSequence",
]);

function toCamelCase(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) return "solve";
  return cleaned
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join("")
    .replace(/^[0-9]+/, "");
}

function inferTypeFromSampleValue(value: unknown, key: string): { type: ParamType; uncertain: boolean } {
  if (typeof value === "boolean") return { type: "boolean", uncertain: false };
  if (typeof value === "string") return { type: "string", uncertain: false };
  if (typeof value === "number") {
    if (!Number.isInteger(value)) return { type: "double", uncertain: false };
    if (Math.abs(value) > 2_000_000_000 || /\b(sum|cost|dist|k|target)\b/i.test(key)) {
      return { type: "long", uncertain: Math.abs(value) <= 2_000_000_000 };
    }
    return { type: "int", uncertain: false };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { type: "int[]", uncertain: true };
    const first = value[0];
    if (first && typeof first === "object" && !Array.isArray(first) && "id" in first && "val" in first) {
      return { type: "IndexedListNode", uncertain: false };
    }
    if (/\b(root|tree|bst)\b/i.test(key) && value.some((v) => v === null || typeof v === "number")) {
      return { type: "TreeNode", uncertain: false };
    }
    if (/\b(head|list)\b/i.test(key) && value.every((v) => typeof v === "number")) {
      return { type: "ListNode", uncertain: false };
    }
    if (Array.isArray(first)) {
      if (first.length > 0 && Array.isArray(first[0])) {
        return { type: "int[][][]", uncertain: false };
      }
      if (/\b(adj|graph|children)\b/i.test(key)) return { type: "GraphAdj", uncertain: false };
      if (/\b(edge|edges)\b/i.test(key)) return { type: "WeightedEdges", uncertain: true };
      if (first.length > 0 && typeof first[0] === "string") return { type: "char[][]", uncertain: false };
      return { type: "int[][]", uncertain: false };
    }
    if (typeof first === "string") return { type: "string[]", uncertain: false };
    if (typeof first === "number") {
      return Number.isInteger(first) ? { type: "int[]", uncertain: false } : { type: "double[]", uncertain: false };
    }
  }
  return { type: "int", uncertain: true };
}

function inferReturnTypeFromExpected(raw?: string): { type: ReturnType; uncertain: boolean } {
  if (!raw || !raw.trim()) return { type: "int", uncertain: true };
  const s = raw.trim();
  try {
    const v = JSON.parse(s);
    if (typeof v === "boolean") return { type: "boolean", uncertain: false };
    if (typeof v === "string") return { type: "string", uncertain: false };
    if (typeof v === "number") {
      if (!Number.isInteger(v)) return { type: "double", uncertain: false };
      return Math.abs(v) > 2_000_000_000 ? { type: "long", uncertain: false } : { type: "int", uncertain: true };
    }
    if (Array.isArray(v)) {
      if (v.length === 0) return { type: "int[]", uncertain: true };
      if (Array.isArray(v[0])) return { type: "int[][]", uncertain: false };
      if (typeof v[0] === "string") return { type: "string[]", uncertain: false };
      if (typeof v[0] === "number" && v.some((x) => typeof x === "number" && Math.abs(x) > 2_000_000_000)) {
        return { type: "long[]", uncertain: false };
      }
      return { type: "int[]", uncertain: true };
    }
  } catch {
    // non-JSON stdout
  }
  return { type: "int", uncertain: true };
}

/**
 * Suggests a FUNCTION-mode contract from an imported question's title, statement,
 * and first sample test case. Never silently guesses ambiguous signatures —
 * marks uncertain fields explicitly for teacher review.
 */
export function detectFunctionSchemaSuggestion(q: {
  title: string;
  statement: string;
  sampleInput?: string;
  sampleExpectedOutput?: string;
  functionName?: string | null;
}): DetectedSchemaSuggestion {
  const ambiguousFields: string[] = [];
  const notes: string[] = [];
  const dataStructures = new Set<string>();
  const parameters: QuestionParameter[] = [];

  const explicit = extractExplicitFunctionContract(q.statement || "");
  const fnName = q.functionName?.trim() || explicit.functionName || toCamelCase(q.title);
  if (!q.functionName?.trim() && !explicit.functionName) ambiguousFields.push("functionName");

  let parsedObj: Record<string, unknown> | null = null;
  if (q.sampleInput?.trim().startsWith("{")) {
    try {
      const candidate = JSON.parse(q.sampleInput.trim());
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsedObj = candidate as Record<string, unknown>;
      }
    } catch {
      parsedObj = null;
    }
  }

  if (explicit.parameters && explicit.parameters.length > 0) {
    for (const ep of explicit.parameters) {
      parameters.push(ep);
      if (ep.type === "TreeNode") dataStructures.add("TreeNode");
      if (ep.type === "ListNode" || ep.type === "ListNodeCycle") dataStructures.add("ListNode");
      if (ep.type === "IndexedListNode") dataStructures.add("IndexedListNode");
    }
  } else if (parsedObj) {
    for (const [k, v] of Object.entries(parsedObj)) {
      const inferred = inferTypeFromSampleValue(v, k);
      parameters.push({ name: k, type: KNOWN_PARAM_TYPES.has(inferred.type) ? inferred.type : "int" });
      if (inferred.uncertain) ambiguousFields.push(`param:${k}`);
      if (inferred.type === "TreeNode") dataStructures.add("TreeNode");
      if (inferred.type === "ListNode" || inferred.type === "ListNodeCycle") dataStructures.add("ListNode");
      if (inferred.type === "IndexedListNode") dataStructures.add("IndexedListNode");
    }
  } else {
    notes.push("Sample input is not structured JSON; review execution mode (STDIO vs FUNCTION) and confirm parameter names/types.");
    ambiguousFields.push("parameters");
  }

  const ret = explicit.returnType
    ? { type: explicit.returnType, uncertain: false }
    : inferReturnTypeFromExpected(q.sampleExpectedOutput);
  if (ret.uncertain) ambiguousFields.push("returnType");

  const hay = `${q.title} ${q.statement}`.toLowerCase();
  if (/\b(64[- ]?bit|long long|10\^9|10\^18)\b/.test(hay) && ret.type === "int") {
    notes.push("Statement mentions large values / 64-bit integers; verify whether returnType should be long or long[].");
  }

  const executionMode: QuestionExecutionMode = parsedObj && parameters.length > 0 ? "FUNCTION" : "STDIO";
  const confidence: "high" | "medium" | "low" =
    executionMode === "FUNCTION" && ambiguousFields.length === 0
      ? "high"
      : executionMode === "FUNCTION" && ambiguousFields.length <= 2
      ? "medium"
      : "low";

  return {
    executionMode,
    functionName: fnName,
    parameters,
    returnType: ret.type,
    dataStructures: Array.from(dataStructures),
    confidence,
    ambiguousFields,
    notes,
  };
}
