export type CodingLanguage = "c" | "cpp" | "python" | "java";

export type QuestionExecutionMode = "FUNCTION" | "STDIO";

export type ParamType =
  | "int"
  | "long"
  | "double"
  | "boolean"
  | "string"
  | "int[]"
  | "long[]"
  | "double[]"
  | "string[]"
  | "int[][]"
  | "int[][][]"
  | "char[][]"
  | "ListNode"
  | "ListNodeCycle"
  | "IndexedListNode"
  | "TreeNode"
  | "NaryNode"
  | "GraphAdj"
  | "WeightedEdges"
  | "DesignSequence";

export type ReturnType =
  | "int"
  | "long"
  | "double"
  | "boolean"
  | "string"
  | "void"
  | "int[]"
  | "long[]"
  | "string[]"
  | "int[][]"
  | "ListNode"
  | "TreeNode"
  | "DesignOutput";

export type ComparisonMode =
  | "EXACT_INT"
  | "EXACT_BOOL"
  | "EXACT_STRING"
  | "FLOAT_TOLERANCE"
  | "ARRAY_EXACT"
  | "ARRAY_UNORDERED"
  | "MATRIX_EXACT"
  | "MATRIX_UNORDERED_ROWS"
  | "LINKED_LIST"
  | "BINARY_TREE"
  | "GRAPH"
  | "IN_PLACE_ARRAY"
  | "DESIGN_SEQUENCE";

export type DiagramType =
  | "none"
  | "linked_list"
  | "doubly_linked_list"
  | "binary_tree"
  | "bst"
  | "nary_tree"
  | "directed_graph"
  | "undirected_graph"
  | "weighted_graph"
  | "matrix"
  | "heap"
  | "trie";

export interface QuestionParameter {
  name: string;
  type: ParamType;
  mutable?: boolean;
  description?: string;
}

export interface DiagramConfig {
  type: DiagramType;
  primaryParam?: string;
  directed?: boolean;
  weighted?: boolean;
}

export interface CanonicalQuestionSpec {
  id: string;
  title: string;
  difficulty: "Easy" | "Medium" | "Hard";
  category: string;
  description: string;
  constraints: string;
  executionMode: QuestionExecutionMode;
  schemaVersion: number;
  harnessVersion: string;
  functionName: string;
  parameters: QuestionParameter[];
  returnType: ReturnType;
  dataStructures: string[];
  comparisonMode: ComparisonMode;
  floatTolerance?: number;
  diagramConfig: DiagramConfig;
  designClassName?: string;
  designMethods?: { name: string; params: QuestionParameter[]; returnType: ReturnType }[];
}

export interface StructuredSampleCase {
  id: string;
  input: string; // JSON object string e.g. '{"nums":[2,7,11,15],"target":9}' or stdio
  expectedOutput: string;
  explanation?: string;
}
