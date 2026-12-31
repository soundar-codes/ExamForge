import type { CanonicalQuestionSpec, ParamType, QuestionParameter, ReturnType } from "./types";

const PARAM_DESC: Record<ParamType, (name: string) => string> = {
  int: (n) => `An integer \`${n}\``,
  long: (n) => `A 64-bit integer \`${n}\``,
  double: (n) => `A floating-point number \`${n}\``,
  boolean: (n) => `A boolean value \`${n}\``,
  string: (n) => `A string \`${n}\``,
  "int[]": (n) => `An integer array \`${n}\``,
  "long[]": (n) => `A 64-bit integer array \`${n}\``,
  "double[]": (n) => `A floating-point array \`${n}\``,
  "string[]": (n) => `An array of strings \`${n}\``,
  "int[][]": (n) => `A two-dimensional integer array \`${n}\``,
  "int[][][]": (n) => `A weighted adjacency list \`${n}\` where each entry holds \`[neighbor, weight]\` pairs`,
  "char[][]": (n) => `A two-dimensional character grid \`${n}\``,
  ListNode: (n) => `The head node \`${n}\` of a singly linked list`,
  ListNodeCycle: (n) => `The head node \`${n}\` of a singly linked list (which may contain a cycle)`,
  IndexedListNode: (n) => `The head node \`${n}\` of an indexed singly linked list (each node has \`id\`, \`val\`, and \`next\`)`,
  TreeNode: (n) => `The root node \`${n}\` of a binary tree`,
  NaryNode: (n) => `The root node \`${n}\` of an n-ary tree`,
  GraphAdj: (n) => `An adjacency list \`${n}\` representing the graph`,
  WeightedEdges: (n) => `A list of weighted edges \`${n}\``,
  DesignSequence: (n) => `A sequence of class operations and arguments \`${n}\``,
};

const RETURN_DESC: Record<ReturnType, string> = {
  int: "A single integer.",
  long: "A single 64-bit integer.",
  double: "A floating-point number.",
  boolean: "A boolean value (`true` or `false`).",
  string: "A string.",
  void: "Nothing (modify the input structure in place).",
  "int[]": "An integer array.",
  "long[]": "A 64-bit integer array.",
  "string[]": "An array of strings.",
  "int[][]": "A two-dimensional integer array.",
  ListNode: "The head node of the resulting singly linked list.",
  TreeNode: "The root node of the resulting binary tree.",
  DesignOutput: "An array containing the return value of each operation.",
};

export function describeParameter(p: QuestionParameter): string {
  const fn = PARAM_DESC[p.type];
  const base = fn ? fn(p.name) : `Parameter \`${p.name}\``;
  return p.description ? `${base} — ${p.description}` : `${base}.`;
}

export function generateNaturalInputDescription(parameters: readonly QuestionParameter[]): string {
  if (parameters.length === 0) return "";
  if (parameters.length === 1) return describeParameter(parameters[0]);
  return parameters.map((p) => `- ${describeParameter(p)}`).join("\n");
}

export function generateNaturalOutputDescription(returnType: ReturnType): string {
  return RETURN_DESC[returnType] || "";
}

export function generateNaturalIoFormat(spec: Pick<CanonicalQuestionSpec, "parameters" | "returnType">): string {
  const inDesc = generateNaturalInputDescription(spec.parameters);
  const outDesc = generateNaturalOutputDescription(spec.returnType);
  return [
    inDesc ? `Input Format:\n${inDesc}` : "",
    outDesc ? `Output Format:\n${outDesc}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const TECHNICAL_JSON_INPUT_RE =
  /^\s*JSON\s+object\s*:\s*\{[\s\S]*\}\s*$/i;
const TECHNICAL_JSON_ARRAY_RE =
  /^\s*JSON\s+array\s+(?:of|representing)\s+/i;
const TECHNICAL_JSON_PREFIX_RE =
  /\bJSON\s+(?:object|array)\b[^.\n]*/gi;

/**
 * Replaces internal wire-format phrases (e.g., "JSON object: {\"matrix\": int[][]}")
 * with clean, LeetCode-style natural descriptions derived from the canonical schema.
 * Preserves teacher-authored prose wherever it does not leak internal JSON syntax.
 */
export function formatStudentIoFormat(
  rawIoFormat: string | null | undefined,
  spec: Pick<CanonicalQuestionSpec, "executionMode" | "parameters" | "returnType"> | null | undefined
): string | null {
  if (!spec || spec.executionMode !== "FUNCTION" || spec.parameters.length === 0) {
    return rawIoFormat ?? null;
  }

  const raw = (rawIoFormat || "").replace(/\r\n?/g, "\n").trim();
  if (!raw) return generateNaturalIoFormat(spec);

  const inMatch = raw.match(/(?:^|\n)Input(?:\s+Format)?:\s*\n?([\s\S]*?)(?=(?:\n\s*Output(?:\s+Format)?:|$))/i);
  const outMatch = raw.match(/(?:^|\n)Output(?:\s+Format)?:\s*\n?([\s\S]*)$/i);

  let inputPart = inMatch?.[1]?.trim() || "";
  let outputPart = outMatch?.[1]?.trim() || "";

  if (!inputPart || TECHNICAL_JSON_INPUT_RE.test(inputPart) || /^\s*\{\s*"[^"]+"\s*:/.test(inputPart)) {
    inputPart = generateNaturalInputDescription(spec.parameters);
  } else if (TECHNICAL_JSON_PREFIX_RE.test(inputPart)) {
    inputPart = inputPart.replace(TECHNICAL_JSON_PREFIX_RE, generateNaturalInputDescription(spec.parameters));
  }

  if (!outputPart || TECHNICAL_JSON_ARRAY_RE.test(outputPart)) {
    const tail = outputPart.replace(/^\s*JSON\s+array\s+of\s+integers?\s*/i, "").trim();
    const base = generateNaturalOutputDescription(spec.returnType).replace(/\.$/, "");
    outputPart = tail ? `${base} ${tail}` : generateNaturalOutputDescription(spec.returnType);
  } else if (/\bJSON\b/i.test(outputPart)) {
    outputPart = outputPart.replace(/\bJSON\s+array\s+of\s+/gi, "An array of ").replace(/\bJSON\s+object\b/gi, "Result");
  }

  return [
    inputPart ? `Input Format:\n${inputPart}` : "",
    outputPart ? `Output Format:\n${outputPart}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Strips raw "Function Contract: ..." technical lines from student content blocks
 * so the description stays clean and matches the single canonical function header.
 */
export function sanitizeStudentContentBlocks(
  blocks: unknown,
  spec: Pick<CanonicalQuestionSpec, "executionMode" | "parameters" | "returnType"> | null | undefined
): unknown {
  if (!Array.isArray(blocks) || !spec || spec.executionMode !== "FUNCTION") return blocks;
  return blocks
    .map((b) => {
      if (!b || typeof b !== "object") return b;
      const rec = b as Record<string, unknown>;
      if (rec.type === "paragraph" && typeof rec.text === "string") {
        const cleaned = rec.text.replace(/\bJSON\s+object\s*:\s*\{[^}]*\}/gi, () =>
          generateNaturalInputDescription(spec.parameters)
        );
        return { ...rec, text: cleaned };
      }
      return b;
    })
    .filter(Boolean);
}

/**
 * Extracts an explicit function signature written inside imported DOCX/PDF/TXT text,
 * e.g. "Function Contract: spiralOrder(matrix: int[][]) -> int[]"
 * Never invents names or types.
 */
export function extractExplicitFunctionContract(text: string): {
  functionName?: string;
  parameters?: QuestionParameter[];
  returnType?: ReturnType;
} {
  const m = text.match(/Function\s+Contract\s*:\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*(?:->|:)\s*([a-zA-Z0-9_[\]]+)/i);
  if (!m) return {};
  const functionName = m[1].trim();
  const rawParams = m[2].trim();
  const rawRet = m[3].trim();
  const typeMap: Record<string, ParamType> = {
    int: "int",
    long: "long",
    "long long": "long",
    double: "double",
    float: "double",
    bool: "boolean",
    boolean: "boolean",
    str: "string",
    string: "string",
    String: "string",
    "int[]": "int[]",
    "long[]": "long[]",
    "double[]": "double[]",
    "string[]": "string[]",
    "int[][]": "int[][]",
    "int[][][]": "int[][][]",
    "char[][]": "char[][]",
    ListNode: "ListNode",
    ListNodeCycle: "ListNodeCycle",
    IndexedListNode: "IndexedListNode",
    TreeNode: "TreeNode",
    NaryNode: "NaryNode",
    GraphAdj: "GraphAdj",
    WeightedEdges: "WeightedEdges",
  };
  const retMap: Record<string, ReturnType> = {
    int: "int",
    long: "long",
    double: "double",
    float: "double",
    bool: "boolean",
    boolean: "boolean",
    str: "string",
    string: "string",
    String: "string",
    void: "void",
    "int[]": "int[]",
    "long[]": "long[]",
    "string[]": "string[]",
    "int[][]": "int[][]",
    ListNode: "ListNode",
    TreeNode: "TreeNode",
  };
  const parameters: QuestionParameter[] = [];
  if (rawParams.length > 0) {
    for (const part of rawParams.split(",")) {
      const pm = part.trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*([a-zA-Z0-9_[\] ]+)$/);
      if (!pm) continue;
      const pName = pm[1].trim();
      const mapped = typeMap[pm[2].trim()];
      if (mapped) parameters.push({ name: pName, type: mapped });
    }
  }
  return {
    functionName,
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(retMap[rawRet] ? { returnType: retMap[rawRet] } : {}),
  };
}
