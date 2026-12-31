import type { CanonicalQuestionSpec, CodingLanguage, ParamType, QuestionParameter, ReturnType } from "./types";

function mapCppType(t: ParamType | ReturnType): string {
  switch (t) {
    case "int": return "int";
    case "long": return "long long";
    case "double": return "double";
    case "boolean": return "bool";
    case "string": return "string";
    case "void": return "void";
    case "int[]": return "vector<int>";
    case "long[]": return "vector<long long>";
    case "double[]": return "vector<double>";
    case "string[]": return "vector<string>";
    case "int[][]": return "vector<vector<int>>";
    case "int[][][]": return "vector<vector<vector<int>>>";
    case "char[][]": return "vector<vector<char>>";
    case "ListNode":
    case "ListNodeCycle": return "ListNode*";
    case "IndexedListNode": return "IndexedListNode*";
    case "long[]": return "vector<long long>";
    case "TreeNode": return "TreeNode*";
    case "NaryNode": return "Node*";
    case "GraphAdj":
    case "WeightedEdges": return "vector<vector<int>>";
    default: return "int";
  }
}

function mapJavaType(t: ParamType | ReturnType): string {
  switch (t) {
    case "int": return "int";
    case "long": return "long";
    case "double": return "double";
    case "boolean": return "boolean";
    case "string": return "String";
    case "void": return "void";
    case "int[]": return "int[]";
    case "long[]": return "long[]";
    case "double[]": return "double[]";
    case "string[]": return "String[]";
    case "int[][]": return "List<List<Integer>>";
    case "int[][][]": return "int[][][]";
    case "char[][]": return "char[][]";
    case "ListNode":
    case "ListNodeCycle": return "ListNode";
    case "IndexedListNode": return "IndexedListNode";
    case "TreeNode": return "TreeNode";
    case "NaryNode": return "Node";
    case "GraphAdj":
    case "WeightedEdges": return "int[][]";
    default: return "int";
  }
}

function mapPyType(t: ParamType | ReturnType): string {
  switch (t) {
    case "int":
    case "long": return "int";
    case "double": return "float";
    case "boolean": return "bool";
    case "string": return "str";
    case "void": return "None";
    case "int[]":
    case "long[]": return "List[int]";
    case "double[]": return "List[float]";
    case "string[]": return "List[str]";
    case "int[][]": return "List[List[int]]";
    case "int[][][]": return "List[List[List[int]]]";
    case "char[][]": return "List[List[str]]";
    case "ListNode":
    case "ListNodeCycle": return "Optional[ListNode]";
    case "IndexedListNode": return "Optional[IndexedListNode]";
    case "TreeNode": return "Optional[TreeNode]";
    case "NaryNode": return "Optional[Node]";
    case "GraphAdj":
    case "WeightedEdges": return "List[List[int]]";
    default: return "Any";
  }
}

function mapCParamsAndReturn(params: QuestionParameter[], ret: ReturnType): { paramList: string; retType: string; defaultRet: string } {
  const cArgs: string[] = [];
  for (const p of params) {
    switch (p.type) {
      case "int": cArgs.push(`int ${p.name}`); break;
      case "long": cArgs.push(`long long ${p.name}`); break;
      case "double": cArgs.push(`double ${p.name}`); break;
      case "boolean": cArgs.push(`bool ${p.name}`); break;
      case "string": cArgs.push(`char* ${p.name}`); break;
      case "int[]": cArgs.push(`int* ${p.name}`, `int ${p.name}Size`); break;
      case "long[]": cArgs.push(`long long* ${p.name}`, `int ${p.name}Size`); break;
      case "double[]": cArgs.push(`double* ${p.name}`, `int ${p.name}Size`); break;
      case "string[]": cArgs.push(`char** ${p.name}`, `int ${p.name}Size`); break;
      case "int[][]":
      case "GraphAdj":
      case "WeightedEdges":
        cArgs.push(`int** ${p.name}`, `int ${p.name}Size`, `int* ${p.name}ColSize`);
        break;
      case "int[][][]":
        cArgs.push(`int*** ${p.name}`, `int ${p.name}Size`, `int* ${p.name}ColSize`);
        break;
      case "char[][]":
        cArgs.push(`char** ${p.name}`, `int ${p.name}Size`, `int* ${p.name}ColSize`);
        break;
      case "ListNode":
      case "ListNodeCycle": cArgs.push(`struct ListNode* ${p.name}`); break;
      case "IndexedListNode": cArgs.push(`struct IndexedListNode* ${p.name}`); break;
      case "TreeNode": cArgs.push(`struct TreeNode* ${p.name}`); break;
      case "NaryNode": cArgs.push(`struct Node* ${p.name}`); break;
      default: cArgs.push(`int ${p.name}`);
    }
  }

  let retType = "int";
  let defaultRet = "return 0;";
  switch (ret) {
    case "int": retType = "int"; defaultRet = "return 0;"; break;
    case "long": retType = "long long"; defaultRet = "return 0;"; break;
    case "double": retType = "double"; defaultRet = "return 0.0;"; break;
    case "boolean": retType = "bool"; defaultRet = "return false;"; break;
    case "string": retType = "char*"; defaultRet = 'return "";'; break;
    case "void": retType = "void"; defaultRet = ""; break;
    case "int[]":
      cArgs.push("int* returnSize");
      retType = "int*";
      defaultRet = "*returnSize = 0;\n    return NULL;";
      break;
    case "long[]":
      cArgs.push("int* returnSize");
      retType = "long long*";
      defaultRet = "*returnSize = 0;\n    return NULL;";
      break;
    case "string[]":
      cArgs.push("int* returnSize");
      retType = "char**";
      defaultRet = "*returnSize = 0;\n    return NULL;";
      break;
    case "int[][]":
      cArgs.push("int* returnSize", "int** returnColumnSizes");
      retType = "int**";
      defaultRet = "*returnSize = 0;\n    return NULL;";
      break;
    case "ListNode":
      retType = "struct ListNode*";
      defaultRet = "return NULL;";
      break;
    case "TreeNode":
      retType = "struct TreeNode*";
      defaultRet = "return NULL;";
      break;
  }

  return { paramList: cArgs.join(", "), retType, defaultRet };
}

function defaultCppReturn(ret: ReturnType): string {
  switch (ret) {
    case "int":
    case "long": return "return 0;";
    case "double": return "return 0.0;";
    case "boolean": return "return false;";
    case "string": return 'return "";';
    case "void": return "";
    case "int[]":
    case "long[]":
    case "string[]":
    case "int[][]": return "return {};";
    case "ListNode":
    case "TreeNode": return "return nullptr;";
    default: return "return {};";
  }
}

function defaultJavaReturn(ret: ReturnType): string {
  switch (ret) {
    case "int":
    case "long": return "return 0;";
    case "double": return "return 0.0;";
    case "boolean": return "return false;";
    case "string": return 'return "";';
    case "void": return "";
    case "int[]": return "return new int[0];";
    case "long[]": return "return new long[0];";
    case "string[]": return "return new String[0];";
    case "int[][]": return "return new ArrayList<>();";
    case "ListNode":
    case "TreeNode": return "return null;";
    default: return "return 0;";
  }
}

function dsComment(ds: string[], lang: CodingLanguage): string {
  if (ds.length === 0) return "";
  const lines: string[] = [];
  if (ds.includes("TreeNode")) {
    if (lang === "c") lines.push("/* struct TreeNode { int val; struct TreeNode *left; struct TreeNode *right; }; */");
    if (lang === "cpp") lines.push("/* struct TreeNode { int val; TreeNode *left; TreeNode *right; }; */");
    if (lang === "java") lines.push("/* public class TreeNode { int val; TreeNode left; TreeNode right; } */");
    if (lang === "python") lines.push("# class TreeNode:\n#     def __init__(self, val=0, left=None, right=None): ...");
  }
  if (ds.includes("ListNode")) {
    if (lang === "c") lines.push("/* struct ListNode { int val; struct ListNode *next; }; */");
    if (lang === "cpp") lines.push("/* struct ListNode { int val; ListNode *next; }; */");
    if (lang === "java") lines.push("/* public class ListNode { int val; ListNode next; } */");
    if (lang === "python") lines.push("# class ListNode:\n#     def __init__(self, val=0, next=None): ...");
  }
  if (ds.includes("IndexedListNode")) {
    if (lang === "c") lines.push("/* struct IndexedListNode { int id; int val; struct IndexedListNode *next; }; */");
    if (lang === "cpp") lines.push("/* struct IndexedListNode { int id; int val; IndexedListNode *next; }; */");
    if (lang === "java") lines.push("/* class IndexedListNode { int id; int val; IndexedListNode next; } */");
    if (lang === "python") lines.push("# class IndexedListNode:\n#     def __init__(self, id=0, val=0, next=None): ...");
  }
  return lines.length > 0 ? lines.join("\n") + "\n\n" : "";
}

export function generateStarterCodeForLanguage(spec: CanonicalQuestionSpec, lang: CodingLanguage): string {
  if (spec.executionMode === "STDIO") {
    if (lang === "c") return "#include <stdio.h>\n\nint main(void) {\n    // Write your solution here\n    return 0;\n}\n";
    if (lang === "cpp") return "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n";
    if (lang === "java") return "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}\n";
    return "def main():\n    # Write your solution here\n    pass\n\nif __name__ == \"__main__\":\n    main()\n";
  }

  // Design / OOP question
  if (spec.returnType === "DesignOutput" && spec.designClassName && spec.designMethods) {
    const cls = spec.designClassName;
    if (lang === "python") {
      const methods = spec.designMethods
        .map((m) => {
          const args = ["self", ...m.params.map((p) => `${p.name}: ${mapPyType(p.type)}`)].join(", ");
          const body = m.returnType === "void" ? "pass" : "return 0";
          return `    def ${m.name}(${args}) -> ${mapPyType(m.returnType)}:\n        ${body}`;
        })
        .join("\n\n");
      return `class ${cls}:\n    def __init__(self):\n        # Initialize your data structure here\n        pass\n\n${methods}\n`;
    }
    if (lang === "cpp") {
      const methods = spec.designMethods
        .map((m) => {
          const args = m.params.map((p) => `${mapCppType(p.type)} ${p.name}`).join(", ");
          return `    ${mapCppType(m.returnType)} ${m.name}(${args}) {\n        ${defaultCppReturn(m.returnType)}\n    }`;
        })
        .join("\n\n");
      return `class ${cls} {\npublic:\n    ${cls}() {\n        // Initialize your data structure here\n    }\n\n${methods}\n};\n`;
    }
    if (lang === "java") {
      const methods = spec.designMethods
        .map((m) => {
          const args = m.params.map((p) => `${mapJavaType(p.type)} ${p.name}`).join(", ");
          return `    public ${mapJavaType(m.returnType)} ${m.name}(${args}) {\n        ${defaultJavaReturn(m.returnType)}\n    }`;
        })
        .join("\n\n");
      return `class ${cls} {\n    public ${cls}() {\n        // Initialize your data structure here\n    }\n\n${methods}\n}\n`;
    }
    // C design struct
    const methods = spec.designMethods
      .map((m) => {
        const args = [`${cls}* obj`, ...m.params.map((p) => `${mapCParamsAndReturn([p], "void").paramList}`)].join(", ");
        const { retType, defaultRet } = mapCParamsAndReturn([], m.returnType);
        return `${retType} ${cls.toLowerCase()}${m.name.charAt(0).toUpperCase() + m.name.slice(1)}(${args}) {\n    ${defaultRet}\n}`;
      })
      .join("\n\n");
    return `typedef struct {\n    // Define fields here\n    int dummy;\n} ${cls};\n\n${cls}* ${cls.toLowerCase()}Create() {\n    return (${cls}*)calloc(1, sizeof(${cls}));\n}\n\n${methods}\n\nvoid ${cls.toLowerCase()}Free(${cls}* obj) {\n    free(obj);\n}\n`;
  }

  const header = dsComment(spec.dataStructures, lang);

  if (lang === "c") {
    const { paramList, retType, defaultRet } = mapCParamsAndReturn(spec.parameters, spec.returnType);
    return `${header}${retType} ${spec.functionName}(${paramList}) {\n    // Write your solution here\n    ${defaultRet}\n}\n`;
  }

  if (lang === "cpp") {
    const args = spec.parameters
      .map((p) => `${mapCppType(p.type)}${p.type.includes("[]") || p.type === "string" || p.type === "GraphAdj" || p.type === "WeightedEdges" ? "&" : ""} ${p.name}`)
      .join(", ");
    const ret = mapCppType(spec.returnType);
    return `${header}class Solution {\npublic:\n    ${ret} ${spec.functionName}(${args}) {\n        // Write your solution here\n        ${defaultCppReturn(spec.returnType)}\n    }\n};\n`;
  }

  if (lang === "java") {
    const args = spec.parameters.map((p) => `${mapJavaType(p.type)} ${p.name}`).join(", ");
    const ret = mapJavaType(spec.returnType);
    return `${header}class Solution {\n    public ${ret} ${spec.functionName}(${args}) {\n        // Write your solution here\n        ${defaultJavaReturn(spec.returnType)}\n    }\n}\n`;
  }

  // python
  const args = ["self", ...spec.parameters.map((p) => `${p.name}: ${mapPyType(p.type)}`)].join(", ");
  const ret = mapPyType(spec.returnType);
  return `${header}class Solution:\n    def ${spec.functionName}(${args}) -> ${ret}:\n        # Write your solution here\n        pass\n`;
}

export function generateAllStarterCodes(spec: CanonicalQuestionSpec): Record<CodingLanguage, string> {
  return {
    c: generateStarterCodeForLanguage(spec, "c"),
    cpp: generateStarterCodeForLanguage(spec, "cpp"),
    python: generateStarterCodeForLanguage(spec, "python"),
    java: generateStarterCodeForLanguage(spec, "java"),
  };
}
