import type { CanonicalQuestionSpec, CodingLanguage, ParamType, ReturnType } from "./types";

/**
 * Generates a self-contained execution harness for C, C++17, Python 3, or Java.
 * The harness reads a JSON object from stdin representing one test case's parameters,
 * constructs all required data structures (ListNode, TreeNode, graphs, matrices, arrays),
 * invokes the student's function/class, and prints canonical JSON to stdout.
 */
export function generateHarnessForLanguage(
  spec: CanonicalQuestionSpec,
  studentCode: string,
  lang: CodingLanguage
): string {
  if (spec.executionMode === "STDIO") {
    return studentCode;
  }
  switch (lang) {
    case "python":
      return buildPythonHarness(spec, studentCode);
    case "cpp":
      return buildCppHarness(spec, studentCode);
    case "java":
      return buildJavaHarness(spec, studentCode);
    case "c":
      return buildCHarness(spec, studentCode);
  }
}

/* ============================================================================
 * PYTHON 3 HARNESS
 * ========================================================================== */
function buildPythonHarness(spec: CanonicalQuestionSpec, studentCode: string): string {
  const preamble = `
import json, sys, collections
from typing import List, Optional, Dict, Any

class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next

class IndexedListNode:
    def __init__(self, id=0, val=0, next=None):
        self.id = id
        self.val = val
        self.next = next

class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right

class Node:
    def __init__(self, val=0, children=None, neighbors=None):
        self.val = val
        self.children = children if children is not None else []
        self.neighbors = neighbors if neighbors is not None else []

def _build_list(arr):
    if not arr:
        return None
    dummy = ListNode(0)
    cur = dummy
    for x in arr:
        cur.next = ListNode(x)
        cur = cur.next
    return dummy.next

def _build_indexed_list(arr):
    if not arr:
        return None
    dummy = IndexedListNode(0, 0)
    cur = dummy
    for item in arr:
        cur.next = IndexedListNode(int(item["id"]), int(item["val"]))
        cur = cur.next
    return dummy.next

def _build_list_cycle(arr, pos=-1):
    if not arr:
        return None
    nodes = [ListNode(x) for x in arr]
    for i in range(len(nodes) - 1):
        nodes[i].next = nodes[i + 1]
    if 0 <= pos < len(nodes):
        nodes[-1].next = nodes[pos]
    return nodes[0]

def _ser_list(head):
    out = []
    seen = set()
    while head is not None and id(head) not in seen and len(out) < 10000:
        seen.add(id(head))
        out.append(head.val)
        head = head.next
    return out

def _build_tree(arr):
    if not arr or arr[0] is None:
        return None
    root = TreeNode(arr[0])
    q = collections.deque([root])
    i = 1
    while q and i < len(arr):
        node = q.popleft()
        if i < len(arr) and arr[i] is not None:
            node.left = TreeNode(arr[i])
            q.append(node.left)
        i += 1
        if i < len(arr) and arr[i] is not None:
            node.right = TreeNode(arr[i])
            q.append(node.right)
        i += 1
    return root

def _ser_tree(root):
    if not root:
        return []
    out = []
    q = collections.deque([root])
    while q:
        n = q.popleft()
        if n is None:
            out.append(None)
        else:
            out.append(n.val)
            q.append(n.left)
            q.append(n.right)
    while out and out[-1] is None:
        out.pop()
    return out
`;

  if (spec.returnType === "DesignOutput" && (spec.designClassName || spec.functionName)) {
    const cls = spec.designClassName || spec.functionName;
    const runner = `
if __name__ == "__main__":
    raw = sys.stdin.read().strip()
    data = json.loads(raw) if raw else {}
    ops = data.get("operations", [])
    args = data.get("args", [])
    obj = None
    out = []
    for op, arg in zip(ops, args):
        if op == "${cls}":
            obj = ${cls}(*arg)
            out.append(None)
        else:
            res = getattr(obj, op)(*arg)
            out.append(res)
    print(json.dumps(out, separators=(",", ":")))
`;
    return `${preamble}\n${studentCode}\n${runner}`;
  }

  const argBuilds = spec.parameters
    .map((p) => {
      if (p.type === "ListNode") return `${p.name} = _build_list(data.get("${p.name}", []))`;
      if (p.type === "IndexedListNode") return `${p.name} = _build_indexed_list(data.get("${p.name}", []))`;
      if (p.type === "ListNodeCycle")
        return `${p.name} = _build_list_cycle(data.get("${p.name}", []), data.get("pos", -1))`;
      if (p.type === "TreeNode") return `${p.name} = _build_tree(data.get("${p.name}", []))`;
      return `${p.name} = data.get("${p.name}")`;
    })
    .join("\n    ");

  const callArgs = spec.parameters.map((p) => p.name).join(", ");
  const mutableParam = spec.parameters.find((p) => p.mutable);

  let serExpr = "res";
  if (spec.returnType === "void" && mutableParam) serExpr = mutableParam.name;
  else if (spec.returnType === "ListNode") serExpr = "_ser_list(res)";
  else if (spec.returnType === "TreeNode") serExpr = "_ser_tree(res)";

  const runner = `
if __name__ == "__main__":
    raw = sys.stdin.read().strip()
    data = json.loads(raw) if raw else {}
    ${argBuilds}
    sol = Solution()
    res = sol.${spec.functionName}(${callArgs})
    print(json.dumps(${serExpr}, separators=(",", ":")))
`;
  return `${preamble}\n${studentCode}\n${runner}`;
}

/* ============================================================================
 * C++17 HARNESS
 * ========================================================================== */
function cppHelpers(): string {
  return `
#include <bits/stdc++.h>
using namespace std;

struct ListNode {
    int val;
    ListNode *next;
    ListNode() : val(0), next(nullptr) {}
    ListNode(int x) : val(x), next(nullptr) {}
    ListNode(int x, ListNode *next) : val(x), next(next) {}
};

struct IndexedListNode {
    int id;
    int val;
    IndexedListNode *next;
    IndexedListNode() : id(0), val(0), next(nullptr) {}
    IndexedListNode(int id, int val) : id(id), val(val), next(nullptr) {}
    IndexedListNode(int id, int val, IndexedListNode *next) : id(id), val(val), next(next) {}
};

struct TreeNode {
    int val;
    TreeNode *left;
    TreeNode *right;
    TreeNode() : val(0), left(nullptr), right(nullptr) {}
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
    TreeNode(int x, TreeNode *left, TreeNode *right) : val(x), left(left), right(right) {}
};

namespace _ef {
struct JVal {
    enum Type { J_NULL, J_BOOL, J_NUM, J_STR, J_ARR, J_OBJ } type = J_NULL;
    bool b = false;
    double num = 0;
    string str;
    vector<JVal> arr;
    map<string, JVal> obj;
};

struct Parser {
    string s; size_t i = 0;
    void skip() { while (i < s.size() && isspace((unsigned char)s[i])) i++; }
    JVal parse() {
        skip();
        if (i >= s.size()) return {};
        char c = s[i];
        if (c == 'n') { i += 4; JVal v; v.type = JVal::J_NULL; return v; }
        if (c == 't') { i += 4; JVal v; v.type = JVal::J_BOOL; v.b = true; return v; }
        if (c == 'f') { i += 5; JVal v; v.type = JVal::J_BOOL; v.b = false; return v; }
        if (c == '"') {
            i++; string out;
            while (i < s.size() && s[i] != '"') {
                if (s[i] == '\\\\' && i + 1 < s.size()) { i++; out.push_back(s[i++]); }
                else out.push_back(s[i++]);
            }
            if (i < s.size()) i++;
            JVal v; v.type = JVal::J_STR; v.str = out; return v;
        }
        if (c == '[') {
            i++; JVal v; v.type = JVal::J_ARR; skip();
            if (i < s.size() && s[i] == ']') { i++; return v; }
            while (i < s.size()) {
                v.arr.push_back(parse()); skip();
                if (i < s.size() && s[i] == ',') { i++; continue; }
                if (i < s.size() && s[i] == ']') { i++; break; }
                break;
            }
            return v;
        }
        if (c == '{') {
            i++; JVal v; v.type = JVal::J_OBJ; skip();
            if (i < s.size() && s[i] == '}') { i++; return v; }
            while (i < s.size()) {
                JVal k = parse(); skip();
                if (i < s.size() && s[i] == ':') i++;
                v.obj[k.str] = parse(); skip();
                if (i < s.size() && s[i] == ',') { i++; continue; }
                if (i < s.size() && s[i] == '}') { i++; break; }
                break;
            }
            return v;
        }
        size_t st = i;
        if (s[i] == '-') i++;
        while (i < s.size() && (isdigit((unsigned char)s[i]) || s[i] == '.' || s[i] == 'e' || s[i] == 'E' || s[i] == '+' || s[i] == '-')) i++;
        JVal v; v.type = JVal::J_NUM; v.num = stod(s.substr(st, i - st)); return v;
    }
};

inline vector<int> toIntVec(const JVal& v) {
    vector<int> res; for (auto& x : v.arr) res.push_back((int)llround(x.num)); return res;
}
inline vector<string> toStrVec(const JVal& v) {
    vector<string> res; for (auto& x : v.arr) res.push_back(x.str); return res;
}
inline vector<vector<int>> toIntMat(const JVal& v) {
    vector<vector<int>> res; for (auto& r : v.arr) res.push_back(toIntVec(r)); return res;
}
inline vector<vector<vector<int>>> toInt3D(const JVal& v) {
    vector<vector<vector<int>>> res; for (auto& m : v.arr) res.push_back(toIntMat(m)); return res;
}
inline IndexedListNode* toIndexedList(const JVal& v) {
    if (v.arr.empty()) return nullptr;
    IndexedListNode dummy; IndexedListNode* cur = &dummy;
    for (auto& x : v.arr) {
        int id = (int)llround(x.obj.at("id").num);
        int val = (int)llround(x.obj.at("val").num);
        cur->next = new IndexedListNode(id, val);
        cur = cur->next;
    }
    return dummy.next;
}
inline vector<vector<char>> toCharMat(const JVal& v) {
    vector<vector<char>> res;
    for (auto& r : v.arr) {
        vector<char> row;
        for (auto& c : r.arr) row.push_back(c.str.empty() ? '0' : c.str[0]);
        res.push_back(row);
    }
    return res;
}
inline ListNode* toList(const JVal& v, int pos = -1) {
    if (v.arr.empty()) return nullptr;
    vector<ListNode*> nodes;
    for (auto& x : v.arr) nodes.push_back(new ListNode((int)llround(x.num)));
    for (size_t i = 0; i + 1 < nodes.size(); i++) nodes[i]->next = nodes[i + 1];
    if (pos >= 0 && pos < (int)nodes.size()) nodes.back()->next = nodes[pos];
    return nodes[0];
}
inline TreeNode* toTree(const JVal& v) {
    if (v.arr.empty() || v.arr[0].type == JVal::J_NULL) return nullptr;
    TreeNode* root = new TreeNode((int)llround(v.arr[0].num));
    queue<TreeNode*> q; q.push(root); size_t i = 1;
    while (!q.empty() && i < v.arr.size()) {
        TreeNode* cur = q.front(); q.pop();
        if (i < v.arr.size() && v.arr[i].type != JVal::J_NULL) {
            cur->left = new TreeNode((int)llround(v.arr[i].num)); q.push(cur->left);
        }
        i++;
        if (i < v.arr.size() && v.arr[i].type != JVal::J_NULL) {
            cur->right = new TreeNode((int)llround(v.arr[i].num)); q.push(cur->right);
        }
        i++;
    }
    return root;
}
inline void printVal(int x) { cout << x; }
inline void printVal(long long x) { cout << x; }
inline void printVal(double x) { cout << x; }
inline void printVal(bool x) { cout << (x ? "true" : "false"); }
inline void printVal(const string& s) { cout << '"' << s << '"'; }
inline void printVal(const vector<int>& a) {
    cout << '['; for (size_t i = 0; i < a.size(); i++) { if (i) cout << ','; cout << a[i]; } cout << ']';
}
inline void printVal(const vector<long long>& a) {
    cout << '['; for (size_t i = 0; i < a.size(); i++) { if (i) cout << ','; cout << a[i]; } cout << ']';
}
inline void printVal(const vector<vector<int>>& m) {
    cout << '['; for (size_t i = 0; i < m.size(); i++) { if (i) cout << ','; printVal(m[i]); } cout << ']';
}
inline void printVal(ListNode* h) {
    cout << '['; bool first = true; int guard = 0;
    while (h && guard++ < 10000) { if (!first) cout << ','; first = false; cout << h->val; h = h->next; }
    cout << ']';
}
} // namespace _ef
`;
}

function buildCppHarness(spec: CanonicalQuestionSpec, studentCode: string): string {
  const pre = cppHelpers();
  if (spec.returnType === "DesignOutput" && (spec.designClassName || spec.functionName) && spec.designMethods) {
    const cls = spec.designClassName || spec.functionName;
    const branches = spec.designMethods
      .map((m) => {
        const argExtracts = m.params
          .map((p, i) => `auto a${i} = (int)llround(arg.arr[${i}].num);`)
          .join(" ");
        const callArgs = m.params.map((_, i) => `a${i}`).join(", ");
        if (m.returnType === "void") {
          return `else if (op == "${m.name}") { ${argExtracts} obj->${m.name}(${callArgs}); cout << "null"; }`;
        }
        return `else if (op == "${m.name}") { ${argExtracts} _ef::printVal(obj->${m.name}(${callArgs})); }`;
      })
      .join("\n        ");

    const mainFn = `
int main() {
    ios::sync_with_stdio(false); cin.tie(nullptr);
    string raw((istreambuf_iterator<char>(cin)), istreambuf_iterator<char>());
    _ef::Parser p{raw}; auto _jroot = p.parse();
    auto& ops = _jroot.obj["operations"].arr;
    auto& args = _jroot.obj["args"].arr;
    ${cls}* obj = nullptr;
    cout << '[';
    for (size_t i = 0; i < ops.size(); i++) {
        if (i) cout << ',';
        string op = ops[i].str;
        auto& arg = args[i];
        if (op == "${cls}") { obj = new ${cls}(); cout << "null"; }
        ${branches}
    }
    cout << "]\\n";
    return 0;
}
`;
    return `${pre}\n${studentCode}\n${mainFn}`;
  }

  const extracts = spec.parameters
    .map((p) => {
      switch (p.type) {
        case "int": return `int ${p.name} = (int)llround(_jroot.obj["${p.name}"].num);`;
        case "long": return `long long ${p.name} = llround(_jroot.obj["${p.name}"].num);`;
        case "double": return `double ${p.name} = _jroot.obj["${p.name}"].num;`;
        case "boolean": return `bool ${p.name} = _jroot.obj["${p.name}"].b;`;
        case "string": return `string ${p.name} = _jroot.obj["${p.name}"].str;`;
        case "int[]": return `auto ${p.name} = _ef::toIntVec(_jroot.obj["${p.name}"]);`;
        case "string[]": return `auto ${p.name} = _ef::toStrVec(_jroot.obj["${p.name}"]);`;
        case "int[][]":
        case "GraphAdj":
        case "WeightedEdges": return `auto ${p.name} = _ef::toIntMat(_jroot.obj["${p.name}"]);`;
        case "int[][][]": return `auto ${p.name} = _ef::toInt3D(_jroot.obj["${p.name}"]);`;
        case "char[][]": return `auto ${p.name} = _ef::toCharMat(_jroot.obj["${p.name}"]);`;
        case "ListNode": return `ListNode* ${p.name} = _ef::toList(_jroot.obj["${p.name}"]);`;
        case "IndexedListNode": return `IndexedListNode* ${p.name} = _ef::toIndexedList(_jroot.obj["${p.name}"]);`;
        case "ListNodeCycle": return `ListNode* ${p.name} = _ef::toList(_jroot.obj["${p.name}"], (int)llround(_jroot.obj["pos"].num));`;
        case "TreeNode": return `TreeNode* ${p.name} = _ef::toTree(_jroot.obj["${p.name}"]);`;
        default: return `int ${p.name} = 0;`;
      }
    })
    .join("\n    ");

  const callArgs = spec.parameters.map((p) => p.name).join(", ");
  const mutableParam = spec.parameters.find((p) => p.mutable);
  const callBlock =
    spec.returnType === "void" && mutableParam
      ? `sol.${spec.functionName}(${callArgs});\n    _ef::printVal(${mutableParam.name});`
      : `auto res = sol.${spec.functionName}(${callArgs});\n    _ef::printVal(res);`;

  const mainFn = `
int main() {
    ios::sync_with_stdio(false); cin.tie(nullptr);
    string raw((istreambuf_iterator<char>(cin)), istreambuf_iterator<char>());
    _ef::Parser p{raw}; auto _jroot = p.parse();
    ${extracts}
    Solution sol;
    ${callBlock}
    cout << "\\n";
    return 0;
}
`;
  return `${pre}\n${studentCode}\n${mainFn}`;
}

/* ============================================================================
 * JAVA HARNESS
 * ========================================================================== */
function buildJavaHarness(spec: CanonicalQuestionSpec, studentCode: string): string {
  const pre = `
import java.util.*;
import java.io.*;
import java.nio.file.*;

class ListNode {
    int val;
    ListNode next;
    ListNode() {}
    ListNode(int val) { this.val = val; }
    ListNode(int val, ListNode next) { this.val = val; this.next = next; }
}

class IndexedListNode {
    int id;
    int val;
    IndexedListNode next;
    IndexedListNode() {}
    IndexedListNode(int id, int val) { this.id = id; this.val = val; }
    IndexedListNode(int id, int val, IndexedListNode next) { this.id = id; this.val = val; this.next = next; }
}

class TreeNode {
    int val;
    TreeNode left;
    TreeNode right;
    TreeNode() {}
    TreeNode(int val) { this.val = val; }
    TreeNode(int val, TreeNode left, TreeNode right) { this.val = val; this.left = left; this.right = right; }
}
`;

  const miniJsonAndMain = `
class _MiniJson {
    private final String s;
    private int i = 0;
    _MiniJson(String s) { this.s = s; }
    private void skip() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
    Object parse() {
        skip();
        if (i >= s.length()) return null;
        char c = s.charAt(i);
        if (c == 'n') { i += 4; return null; }
        if (c == 't') { i += 4; return Boolean.TRUE; }
        if (c == 'f') { i += 5; return Boolean.FALSE; }
        if (c == '"') {
            i++; StringBuilder sb = new StringBuilder();
            while (i < s.length() && s.charAt(i) != '"') {
                if (s.charAt(i) == '\\\\' && i + 1 < s.length()) { i++; sb.append(s.charAt(i++)); }
                else sb.append(s.charAt(i++));
            }
            if (i < s.length()) i++;
            return sb.toString();
        }
        if (c == '[') {
            i++; List<Object> list = new ArrayList<>(); skip();
            if (i < s.length() && s.charAt(i) == ']') { i++; return list; }
            while (i < s.length()) {
                list.add(parse()); skip();
                if (i < s.length() && s.charAt(i) == ',') { i++; continue; }
                if (i < s.length() && s.charAt(i) == ']') { i++; break; }
                break;
            }
            return list;
        }
        if (c == '{') {
            i++; Map<String, Object> map = new LinkedHashMap<>(); skip();
            if (i < s.length() && s.charAt(i) == '}') { i++; return map; }
            while (i < s.length()) {
                String k = (String) parse(); skip();
                if (i < s.length() && s.charAt(i) == ':') i++;
                map.put(k, parse()); skip();
                if (i < s.length() && s.charAt(i) == ',') { i++; continue; }
                if (i < s.length() && s.charAt(i) == '}') { i++; break; }
                break;
            }
            return map;
        }
        int st = i;
        if (s.charAt(i) == '-') i++;
        while (i < s.length() && (Character.isDigit(s.charAt(i)) || s.charAt(i) == '.' || s.charAt(i) == 'e' || s.charAt(i) == 'E' || s.charAt(i) == '+' || s.charAt(i) == '-')) i++;
        String num = s.substring(st, i);
        if (num.contains(".") || num.contains("e") || num.contains("E")) return Double.parseDouble(num);
        return Long.parseLong(num);
    }
    static int asInt(Object o) { return ((Number) o).intValue(); }
    static int[] toIntArr(Object o) {
        List<?> l = (List<?>) o; int[] a = new int[l.size()];
        for (int i = 0; i < l.size(); i++) a[i] = asInt(l.get(i));
        return a;
    }
    static int[][] toIntMat(Object o) {
        List<?> l = (List<?>) o; int[][] m = new int[l.size()][];
        for (int i = 0; i < l.size(); i++) m[i] = toIntArr(l.get(i));
        return m;
    }
    static int[][][] toInt3D(Object o) {
        List<?> l = (List<?>) o; int[][][] g = new int[l.size()][][];
        for (int i = 0; i < l.size(); i++) g[i] = toIntMat(l.get(i));
        return g;
    }
    @SuppressWarnings("unchecked")
    static IndexedListNode toIndexedList(Object o) {
        List<?> l = (List<?>) o;
        if (l.isEmpty()) return null;
        IndexedListNode dummy = new IndexedListNode();
        IndexedListNode cur = dummy;
        for (Object item : l) {
            Map<String, Object> m = (Map<String, Object>) item;
            cur.next = new IndexedListNode(asInt(m.get("id")), asInt(m.get("val")));
            cur = cur.next;
        }
        return dummy.next;
    }
    static char[][] toCharMat(Object o) {
        List<?> l = (List<?>) o; char[][] m = new char[l.size()][];
        for (int i = 0; i < l.size(); i++) {
            List<?> row = (List<?>) l.get(i);
            m[i] = new char[row.size()];
            for (int j = 0; j < row.size(); j++) {
                String sv = String.valueOf(row.get(j));
                m[i][j] = sv.isEmpty() ? '0' : sv.charAt(0);
            }
        }
        return m;
    }
    static ListNode toList(Object o, int pos) {
        List<?> l = (List<?>) o;
        if (l.isEmpty()) return null;
        ListNode[] nodes = new ListNode[l.size()];
        for (int i = 0; i < l.size(); i++) nodes[i] = new ListNode(asInt(l.get(i)));
        for (int i = 0; i + 1 < l.size(); i++) nodes[i].next = nodes[i + 1];
        if (pos >= 0 && pos < nodes.length) nodes[nodes.length - 1].next = nodes[pos];
        return nodes[0];
    }
    static TreeNode toTree(Object o) {
        List<?> l = (List<?>) o;
        if (l.isEmpty() || l.get(0) == null) return null;
        TreeNode root = new TreeNode(asInt(l.get(0)));
        Queue<TreeNode> q = new ArrayDeque<>(); q.add(root); int i = 1;
        while (!q.isEmpty() && i < l.size()) {
            TreeNode cur = q.poll();
            if (i < l.size() && l.get(i) != null) { cur.left = new TreeNode(asInt(l.get(i))); q.add(cur.left); }
            i++;
            if (i < l.size() && l.get(i) != null) { cur.right = new TreeNode(asInt(l.get(i))); q.add(cur.right); }
            i++;
        }
        return root;
    }
    static String ser(Object v) {
        if (v == null) return "null";
        if (v instanceof Boolean || v instanceof Number) return String.valueOf(v);
        if (v instanceof String) return "\\"" + v + "\\"";
        if (v instanceof int[]) {
            int[] a = (int[]) v; StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(a[i]); }
            return sb.append(']').toString();
        }
        if (v instanceof long[]) {
            long[] a = (long[]) v; StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < a.length; i++) { if (i > 0) sb.append(','); sb.append(a[i]); }
            return sb.append(']').toString();
        }
        if (v instanceof int[][]) {
            int[][] m = (int[][]) v; StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < m.length; i++) { if (i > 0) sb.append(','); sb.append(ser(m[i])); }
            return sb.append(']').toString();
        }
        if (v instanceof List) {
            List<?> l = (List<?>) v; StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < l.size(); i++) { if (i > 0) sb.append(','); sb.append(ser(l.get(i))); }
            return sb.append(']').toString();
        }
        if (v instanceof ListNode) {
            ListNode h = (ListNode) v; StringBuilder sb = new StringBuilder("["); int g = 0;
            while (h != null && g++ < 10000) { if (g > 1) sb.append(','); sb.append(h.val); h = h.next; }
            return sb.append(']').toString();
        }
        return String.valueOf(v);
    }
}
`;

  if (spec.returnType === "DesignOutput" && (spec.designClassName || spec.functionName) && spec.designMethods) {
    const cls = spec.designClassName || spec.functionName;
    const branches = spec.designMethods
      .map((m) => {
        const callArgs = m.params.map((_, i) => `_MiniJson.asInt(arg.get(${i}))`).join(", ");
        if (m.returnType === "void") {
          return `else if (op.equals("${m.name}")) { obj.${m.name}(${callArgs}); out.add(null); }`;
        }
        return `else if (op.equals("${m.name}")) { out.add(obj.${m.name}(${callArgs})); }`;
      })
      .join("\n            ");

    const mainClass = `
public class Main {
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        String raw = new File("/str/input.txt").exists()
            ? Files.readString(Path.of("/str/input.txt")).trim()
            : new String(System.in.readAllBytes()).trim();
        Map<String, Object> _jroot = (Map<String, Object>) new _MiniJson(raw).parse();
        List<Object> ops = (List<Object>) _jroot.get("operations");
        List<Object> aList = (List<Object>) _jroot.get("args");
        ${cls} obj = null;
        List<Object> out = new ArrayList<>();
        for (int i = 0; i < ops.size(); i++) {
            String op = String.valueOf(ops.get(i));
            List<Object> arg = (List<Object>) aList.get(i);
            if (op.equals("${cls}")) { obj = new ${cls}(); out.add(null); }
            ${branches}
        }
        System.out.println(_MiniJson.ser(out));
    }
}
`;
    return `${pre}\n${miniJsonAndMain}\n${studentCode}\n${mainClass}`;
  }

  const extracts = spec.parameters
    .map((p) => {
      switch (p.type) {
        case "int": return `int ${p.name} = _MiniJson.asInt(_jroot.get("${p.name}"));`;
        case "long": return `long ${p.name} = ((Number) _jroot.get("${p.name}")).longValue();`;
        case "double": return `double ${p.name} = ((Number) _jroot.get("${p.name}")).doubleValue();`;
        case "boolean": return `boolean ${p.name} = (Boolean) _jroot.get("${p.name}");`;
        case "string": return `String ${p.name} = (String) _jroot.get("${p.name}");`;
        case "int[]": return `int[] ${p.name} = _MiniJson.toIntArr(_jroot.get("${p.name}"));`;
        case "int[][]":
        case "GraphAdj":
        case "WeightedEdges": return `int[][] ${p.name} = _MiniJson.toIntMat(_jroot.get("${p.name}"));`;
        case "int[][][]": return `int[][][] ${p.name} = _MiniJson.toInt3D(_jroot.get("${p.name}"));`;
        case "char[][]": return `char[][] ${p.name} = _MiniJson.toCharMat(_jroot.get("${p.name}"));`;
        case "ListNode": return `ListNode ${p.name} = _MiniJson.toList(_jroot.get("${p.name}"), -1);`;
        case "IndexedListNode": return `IndexedListNode ${p.name} = _MiniJson.toIndexedList(_jroot.get("${p.name}"));`;
        case "ListNodeCycle": return `ListNode ${p.name} = _MiniJson.toList(_jroot.get("${p.name}"), _MiniJson.asInt(_jroot.get("pos")));`;
        case "TreeNode": return `TreeNode ${p.name} = _MiniJson.toTree(_jroot.get("${p.name}"));`;
        default: return `int ${p.name} = 0;`;
      }
    })
    .join("\n        ");

  const callArgs = spec.parameters.map((p) => p.name).join(", ");
  const mutableParam = spec.parameters.find((p) => p.mutable);
  const callBlock =
    spec.returnType === "void" && mutableParam
      ? `sol.${spec.functionName}(${callArgs});\n        System.out.println(_MiniJson.ser(${mutableParam.name}));`
      : spec.returnType === "ListNode"
      ? `ListNode res = sol.${spec.functionName}(${callArgs});\n        System.out.println(res == null ? "[]" : _MiniJson.ser(res));`
      : `Object res = sol.${spec.functionName}(${callArgs});\n        System.out.println(_MiniJson.ser(res));`;

  const mainClass = `
public class Main {
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        String raw = new File("/str/input.txt").exists()
            ? Files.readString(Path.of("/str/input.txt")).trim()
            : new String(System.in.readAllBytes()).trim();
        Map<String, Object> _jroot = (Map<String, Object>) new _MiniJson(raw).parse();
        ${extracts}
        Solution sol = new Solution();
        ${callBlock}
    }
}
`;
  return `${pre}\n${miniJsonAndMain}\n${studentCode}\n${mainClass}`;
}

/* ============================================================================
 * C (C11) HARNESS
 * ========================================================================== */
function buildCHarness(spec: CanonicalQuestionSpec, studentCode: string): string {
  const pre = `
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include <stdint.h>
#include <ctype.h>

struct ListNode {
    int val;
    struct ListNode *next;
};

struct IndexedListNode {
    int id;
    int val;
    struct IndexedListNode *next;
};

struct TreeNode {
    int val;
    struct TreeNode *left;
    struct TreeNode *right;
};

static const char* _skip_ws(const char* p) {
    while (*p && isspace((unsigned char)*p)) p++;
    return p;
}

static const char* _find_key(const char* json, const char* key) {
    char pat[128];
    snprintf(pat, sizeof(pat), "\\"%s\\"", key);
    const char* p = strstr(json, pat);
    if (!p) return NULL;
    p += strlen(pat);
    p = _skip_ws(p);
    if (*p == ':') p++;
    return _skip_ws(p);
}

static int _parse_int_at(const char* p) {
    if (!p) return 0;
    return atoi(p);
}

static long long _parse_long_at(const char* p) {
    if (!p) return 0;
    return strtoll(p, NULL, 10);
}

static char* _parse_str_at(const char* p) {
    if (!p) { char* e = (char*)malloc(1); e[0] = '\\0'; return e; }
    p = _skip_ws(p);
    if (*p != '"') { char* e = (char*)malloc(1); e[0] = '\\0'; return e; }
    p++;
    size_t cap = 64, len = 0;
    char* out = (char*)malloc(cap);
    while (*p && *p != '"') {
        if (*p == '\\\\' && p[1]) p++;
        if (len + 2 >= cap) { cap *= 2; out = (char*)realloc(out, cap); }
        out[len++] = *p++;
    }
    out[len] = '\\0';
    return out;
}

static int** _parse_int_mat(const char* p, int* outRows, int** outColSize);

static int*** _parse_int_3d(const char* p, int* outRows, int** outColSize) {
    *outRows = 0; *outColSize = NULL;
    if (!p) return NULL;
    p = _skip_ws(p);
    if (*p != '[') return NULL;
    p++; p = _skip_ws(p);
    int cap = 16;
    int*** g = (int***)malloc(sizeof(int**) * cap);
    int* cols = (int*)malloc(sizeof(int) * cap);
    if (*p == ']') { *outColSize = cols; return g; }
    while (*p && *p != ']') {
        p = _skip_ws(p);
        if (*p == '[') {
            int c = 0; int* subCols = NULL;
            const char* subStart = p;
            int depth = 0;
            while (*p) {
                if (*p == '[') depth++;
                else if (*p == ']') { depth--; if (depth == 0) { p++; break; } }
                p++;
            }
            if (*outRows >= cap) {
                cap *= 2;
                g = (int***)realloc(g, sizeof(int**) * cap);
                cols = (int*)realloc(cols, sizeof(int) * cap);
            }
            g[*outRows] = _parse_int_mat(subStart, &c, &subCols);
            cols[*outRows] = c;
            free(subCols);
            (*outRows)++;
        } else { p++; }
        p = _skip_ws(p);
        if (*p == ',') p++;
    }
    *outColSize = cols;
    return g;
}

static struct IndexedListNode* _build_indexed_list(const char* p) {
    if (!p) return NULL;
    p = _skip_ws(p);
    if (*p != '[') return NULL;
    p++;
    struct IndexedListNode dummy = {0, 0, NULL};
    struct IndexedListNode* cur = &dummy;
    while (*p && *p != ']') {
        p = _skip_ws(p);
        if (*p == '{') {
            const char* objEnd = strchr(p, '}');
            if (!objEnd) break;
            size_t olen = (size_t)(objEnd - p + 1);
            char* tmp = (char*)malloc(olen + 1);
            memcpy(tmp, p, olen); tmp[olen] = '\\0';
            int id = _parse_int_at(_find_key(tmp, "id"));
            int val = _parse_int_at(_find_key(tmp, "val"));
            free(tmp);
            struct IndexedListNode* node = (struct IndexedListNode*)malloc(sizeof(struct IndexedListNode));
            node->id = id; node->val = val; node->next = NULL;
            cur->next = node; cur = node;
            p = objEnd + 1;
        } else { p++; }
        p = _skip_ws(p);
        if (*p == ',') p++;
    }
    return dummy.next;
}

static int* _parse_int_arr(const char* p, int* outSize) {
    *outSize = 0;
    if (!p) return NULL;
    p = _skip_ws(p);
    if (*p != '[') return NULL;
    p++;
    int cap = 16;
    int* arr = (int*)malloc(sizeof(int) * cap);
    p = _skip_ws(p);
    if (*p == ']') return arr;
    while (*p && *p != ']') {
        p = _skip_ws(p);
        if (*outSize >= cap) { cap *= 2; arr = (int*)realloc(arr, sizeof(int) * cap); }
        arr[(*outSize)++] = (int)strtol(p, (char**)&p, 10);
        p = _skip_ws(p);
        if (*p == ',') p++;
    }
    return arr;
}

static int** _parse_int_mat(const char* p, int* outRows, int** outColSize) {
    *outRows = 0; *outColSize = NULL;
    if (!p) return NULL;
    p = _skip_ws(p);
    if (*p != '[') return NULL;
    p++; p = _skip_ws(p);
    int cap = 16;
    int** mat = (int**)malloc(sizeof(int*) * cap);
    int* cols = (int*)malloc(sizeof(int) * cap);
    if (*p == ']') { *outColSize = cols; return mat; }
    while (*p && *p != ']') {
        p = _skip_ws(p);
        if (*p == '[') {
            int c = 0;
            const char* rowStart = p;
            int depth = 0;
            while (*p) {
                if (*p == '[') depth++;
                else if (*p == ']') { depth--; if (depth == 0) { p++; break; } }
                p++;
            }
            if (*outRows >= cap) {
                cap *= 2;
                mat = (int**)realloc(mat, sizeof(int*) * cap);
                cols = (int*)realloc(cols, sizeof(int) * cap);
            }
            mat[*outRows] = _parse_int_arr(rowStart, &c);
            cols[*outRows] = c;
            (*outRows)++;
        } else {
            p++;
        }
        p = _skip_ws(p);
        if (*p == ',') p++;
    }
    *outColSize = cols;
    return mat;
}

static char** _parse_char_mat(const char* p, int* outRows, int** outColSize) {
    *outRows = 0; *outColSize = NULL;
    if (!p) return NULL;
    p = _skip_ws(p);
    if (*p != '[') return NULL;
    p++; p = _skip_ws(p);
    int cap = 16;
    char** mat = (char**)malloc(sizeof(char*) * cap);
    int* cols = (int*)malloc(sizeof(int) * cap);
    if (*p == ']') { *outColSize = cols; return mat; }
    while (*p && *p != ']') {
        p = _skip_ws(p);
        if (*p == '[') {
            p++;
            int cCap = 16, c = 0;
            char* row = (char*)malloc(cCap);
            while (*p && *p != ']') {
                p = _skip_ws(p);
                if (*p == '"') {
                    p++;
                    if (c >= cCap) { cCap *= 2; row = (char*)realloc(row, cCap); }
                    row[c++] = *p ? *p : '0';
                    while (*p && *p != '"') p++;
                    if (*p == '"') p++;
                } else {
                    p++;
                }
                p = _skip_ws(p);
                if (*p == ',') p++;
            }
            if (*p == ']') p++;
            if (*outRows >= cap) {
                cap *= 2;
                mat = (char**)realloc(mat, sizeof(char*) * cap);
                cols = (int*)realloc(cols, sizeof(int) * cap);
            }
            mat[*outRows] = row;
            cols[*outRows] = c;
            (*outRows)++;
        } else {
            p++;
        }
        p = _skip_ws(p);
        if (*p == ',') p++;
    }
    *outColSize = cols;
    return mat;
}

static struct ListNode* _build_list(const char* p, int pos) {
    int n = 0;
    int* a = _parse_int_arr(p, &n);
    if (n == 0) return NULL;
    struct ListNode** nodes = (struct ListNode**)malloc(sizeof(struct ListNode*) * n);
    for (int i = 0; i < n; i++) {
        nodes[i] = (struct ListNode*)malloc(sizeof(struct ListNode));
        nodes[i]->val = a[i];
        nodes[i]->next = NULL;
    }
    for (int i = 0; i + 1 < n; i++) nodes[i]->next = nodes[i + 1];
    if (pos >= 0 && pos < n) nodes[n - 1]->next = nodes[pos];
    struct ListNode* head = nodes[0];
    free(nodes); free(a);
    return head;
}

static struct TreeNode* _build_tree(const char* p) {
    if (!p) return NULL;
    p = _skip_ws(p);
    if (*p != '[') return NULL;
    p++; p = _skip_ws(p);
    if (*p == ']' || strncmp(p, "null", 4) == 0) return NULL;
    int cap = 128, n = 0;
    struct TreeNode** q = (struct TreeNode**)malloc(sizeof(struct TreeNode*) * cap);
    int head = 0, tail = 0;
    struct TreeNode* root = (struct TreeNode*)malloc(sizeof(struct TreeNode));
    root->val = (int)strtol(p, (char**)&p, 10); root->left = root->right = NULL;
    q[tail++] = root;
    while (*p && *p != ']' && head < tail) {
        p = _skip_ws(p);
        if (*p == ',') p++;
        p = _skip_ws(p);
        if (*p == ']') break;
        struct TreeNode* cur = q[head++];
        // left
        if (strncmp(p, "null", 4) == 0) { p += 4; }
        else {
            struct TreeNode* l = (struct TreeNode*)malloc(sizeof(struct TreeNode));
            l->val = (int)strtol(p, (char**)&p, 10); l->left = l->right = NULL;
            cur->left = l;
            if (tail >= cap) { cap *= 2; q = (struct TreeNode**)realloc(q, sizeof(struct TreeNode*) * cap); }
            q[tail++] = l;
        }
        p = _skip_ws(p);
        if (*p == ',') p++;
        p = _skip_ws(p);
        if (*p == ']') break;
        // right
        if (strncmp(p, "null", 4) == 0) { p += 4; }
        else {
            struct TreeNode* r = (struct TreeNode*)malloc(sizeof(struct TreeNode));
            r->val = (int)strtol(p, (char**)&p, 10); r->left = r->right = NULL;
            cur->right = r;
            if (tail >= cap) { cap *= 2; q = (struct TreeNode**)realloc(q, sizeof(struct TreeNode*) * cap); }
            q[tail++] = r;
        }
    }
    free(q);
    return root;
}
`;

  if (spec.returnType === "DesignOutput" && (spec.designClassName || spec.functionName) && spec.designMethods) {
    const cls = spec.designClassName || spec.functionName;
    const prefix = cls.toLowerCase();
    const branches = spec.designMethods
      .map((m) => {
        const capName = m.name.charAt(0).toUpperCase() + m.name.slice(1);
        const argReads = m.params
          .map((_, idx) => `int a${idx} = (int)strtol(ap, (char**)&ap, 10); ap = _skip_ws(ap); if (*ap == ',') ap++;`)
          .join(" ");
        const callArgs = ["obj", ...m.params.map((_, idx) => `a${idx}`)].join(", ");
        if (m.returnType === "void") {
          return `else if (strcmp(op, "${m.name}") == 0) { ${argReads} ${prefix}${capName}(${callArgs}); printf("null"); }`;
        }
        return `else if (strcmp(op, "${m.name}") == 0) { ${argReads} printf("%d", ${prefix}${capName}(${callArgs})); }`;
      })
      .join("\n        ");

    const mainFn = `
int main(void) {
    char* buf = (char*)malloc(1 << 20);
    size_t len = fread(buf, 1, (1 << 20) - 1, stdin);
    buf[len] = '\\0';
    const char* opP = _find_key(buf, "operations");
    const char* argP = _find_key(buf, "args");
    opP = _skip_ws(opP); if (*opP == '[') opP++;
    argP = _skip_ws(argP); if (*argP == '[') argP++;
    ${cls}* obj = NULL;
    printf("[");
    int first = 1;
    while (*opP && *opP != ']') {
        opP = _skip_ws(opP);
        if (*opP != '"') { opP++; continue; }
        opP++;
        char op[64]; int oi = 0;
        while (*opP && *opP != '"' && oi < 63) op[oi++] = *opP++;
        op[oi] = '\\0';
        if (*opP == '"') opP++;
        argP = _skip_ws(argP);
        const char* ap = argP;
        if (*ap == '[') ap++;
        ap = _skip_ws(ap);
        if (!first) printf(","); first = 0;
        if (strcmp(op, "${cls}") == 0) { obj = ${prefix}Create(); printf("null"); }
        ${branches}
        while (*argP && *argP != ']') argP++;
        if (*argP == ']') argP++;
        argP = _skip_ws(argP); if (*argP == ',') argP++;
        opP = _skip_ws(opP); if (*opP == ',') opP++;
    }
    printf("]\\n");
    if (obj) ${prefix}Free(obj);
    free(buf);
    return 0;
}
`;
    return `${pre}\n${studentCode}\n${mainFn}`;
  }

  const extracts: string[] = [];
  const callArgs: string[] = [];

  for (const p of spec.parameters) {
    switch (p.type) {
      case "int":
        extracts.push(`int ${p.name} = _parse_int_at(_find_key(buf, "${p.name}"));`);
        callArgs.push(p.name);
        break;
      case "long":
        extracts.push(`long long ${p.name} = _parse_long_at(_find_key(buf, "${p.name}"));`);
        callArgs.push(p.name);
        break;
      case "string":
        extracts.push(`char* ${p.name} = _parse_str_at(_find_key(buf, "${p.name}"));`);
        callArgs.push(p.name);
        break;
      case "boolean":
        extracts.push(`const char* _bp_${p.name} = _find_key(buf, "${p.name}"); bool ${p.name} = (_bp_${p.name} && *_bp_${p.name} == 't');`);
        callArgs.push(p.name);
        break;
      case "int[]":
        extracts.push(`int ${p.name}Size = 0; int* ${p.name} = _parse_int_arr(_find_key(buf, "${p.name}"), &${p.name}Size);`);
        callArgs.push(p.name, `${p.name}Size`);
        break;
      case "int[][]":
      case "GraphAdj":
      case "WeightedEdges":
        extracts.push(`int ${p.name}Size = 0; int* ${p.name}ColSize = NULL; int** ${p.name} = _parse_int_mat(_find_key(buf, "${p.name}"), &${p.name}Size, &${p.name}ColSize);`);
        callArgs.push(p.name, `${p.name}Size`, `${p.name}ColSize`);
        break;
      case "int[][][]":
        extracts.push(`int ${p.name}Size = 0; int* ${p.name}ColSize = NULL; int*** ${p.name} = _parse_int_3d(_find_key(buf, "${p.name}"), &${p.name}Size, &${p.name}ColSize);`);
        callArgs.push(p.name, `${p.name}Size`, `${p.name}ColSize`);
        break;
      case "char[][]":
        extracts.push(`int ${p.name}Size = 0; int* ${p.name}ColSize = NULL; char** ${p.name} = _parse_char_mat(_find_key(buf, "${p.name}"), &${p.name}Size, &${p.name}ColSize);`);
        callArgs.push(p.name, `${p.name}Size`, `${p.name}ColSize`);
        break;
      case "ListNode":
        extracts.push(`struct ListNode* ${p.name} = _build_list(_find_key(buf, "${p.name}"), -1);`);
        callArgs.push(p.name);
        break;
      case "IndexedListNode":
        extracts.push(`struct IndexedListNode* ${p.name} = _build_indexed_list(_find_key(buf, "${p.name}"));`);
        callArgs.push(p.name);
        break;
      case "ListNodeCycle":
        extracts.push(`struct ListNode* ${p.name} = _build_list(_find_key(buf, "${p.name}"), _parse_int_at(_find_key(buf, "pos")));`);
        callArgs.push(p.name);
        break;
      case "TreeNode":
        extracts.push(`struct TreeNode* ${p.name} = _build_tree(_find_key(buf, "${p.name}"));`);
        callArgs.push(p.name);
        break;
    }
  }

  let postCall = "";
  const mutableParam = spec.parameters.find((p) => p.mutable);
  if (spec.returnType === "int") {
    postCall = `int res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("%d\\n", res);`;
  } else if (spec.returnType === "long") {
    postCall = `long long res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("%lld\\n", res);`;
  } else if (spec.returnType === "string") {
    postCall = `char* res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("\\"%s\\"\\n", res ? res : "");`;
  } else if (spec.returnType === "boolean") {
    postCall = `bool res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("%s\\n", res ? "true" : "false");`;
  } else if (spec.returnType === "int[]") {
    callArgs.push("&returnSize");
    postCall = `int returnSize = 0;\n    int* res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("["); for (int i = 0; i < returnSize; i++) { if (i) printf(","); printf("%d", res[i]); } printf("]\\n");`;
  } else if (spec.returnType === "long[]") {
    callArgs.push("&returnSize");
    postCall = `int returnSize = 0;\n    long long* res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("["); for (int i = 0; i < returnSize; i++) { if (i) printf(","); printf("%lld", res[i]); } printf("]\\n");`;
  } else if (spec.returnType === "int[][]") {
    callArgs.push("&returnSize", "&returnColumnSizes");
    postCall = `int returnSize = 0; int* returnColumnSizes = NULL;\n    int** res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("["); for (int i = 0; i < returnSize; i++) { if (i) printf(","); printf("["); for (int j = 0; j < returnColumnSizes[i]; j++) { if (j) printf(","); printf("%d", res[i][j]); } printf("]"); } printf("]\\n");`;
  } else if (spec.returnType === "ListNode") {
    postCall = `struct ListNode* res = ${spec.functionName}(${callArgs.join(", ")});\n    printf("["); int first = 1, g = 0; while (res && g++ < 10000) { if (!first) printf(","); first = 0; printf("%d", res->val); res = res->next; } printf("]\\n");`;
  } else if (spec.returnType === "void" && mutableParam) {
    postCall = `${spec.functionName}(${callArgs.join(", ")});\n    printf("["); for (int i = 0; i < ${mutableParam.name}Size; i++) { if (i) printf(","); printf("["); for (int j = 0; j < ${mutableParam.name}ColSize[i]; j++) { if (j) printf(","); printf("%d", ${mutableParam.name}[i][j]); } printf("]"); } printf("]\\n");`;
  }

  const mainFn = `
int main(void) {
    char* buf = (char*)malloc(1 << 20);
    size_t len = fread(buf, 1, (1 << 20) - 1, stdin);
    buf[len] = '\\0';
    ${extracts.join("\n    ")}
    ${postCall}
    free(buf);
    return 0;
}
`;
  return `${pre}\n${studentCode}\n${mainFn}`;
}
