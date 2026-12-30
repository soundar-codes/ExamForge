export type AnimationAlgorithmType =
  | "none"
  | "tree_preorder"
  | "tree_inorder"
  | "tree_postorder"
  | "tree_level_order"
  | "graph_bfs"
  | "graph_dfs"
  | "graph_edges"
  | "list_traversal"
  | "list_reversal"
  | "list_slow_fast"
  | "list_insert_delete"
  | "array_swap"
  | "array_sort"
  | "binary_search"
  | "sliding_window"
  | "stack_ops"
  | "queue_ops"
  | "heap_ops"
  | "trie_traversal"
  | "matrix_traversal"
  | "dp_transitions";

export interface AnimationConfig {
  algorithm: AnimationAlgorithmType;
  sampleInput?: string;
  title?: string;
  isSolutionRevealing?: boolean;
  staffApproved?: boolean;
  pointerLabels?: Record<string, string>;
}

export interface AnimNode {
  id: string;
  label: string;
  x: number;
  y: number;
}

export interface AnimEdge {
  id: string;
  from: string;
  to: string;
  directed?: boolean;
  weight?: number | string;
}

export interface AnimPointer {
  label: string;
  targetId: string;
  color: string;
}

export interface AnimationStep {
  stepIndex: number;
  description: string;
  currentIds: string[];
  visitedIds: string[];
  highlightedEdges: string[];
  pointers: AnimPointer[];
  nodes?: AnimNode[];
  edges?: AnimEdge[];
  arrayState?: (string | number)[];
  matrixState?: (string | number)[][];
  stackQueueState?: (string | number)[];
  dpTable?: (string | number)[];
  outputSoFar: string[];
  beforeSummary?: string;
  afterSummary?: string;
}

export interface GeneratedAnimation {
  algorithm: AnimationAlgorithmType;
  title: string;
  kind: "graph_svg" | "array_bars" | "matrix_grid" | "stack_queue" | "dp_table";
  steps: AnimationStep[];
}

function parseJsonSafe(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function buildTreeLayout(arr: unknown[]): {
  nodes: AnimNode[];
  edges: AnimEdge[];
  childrenMap: Map<string, { left?: string; right?: string; val: unknown }>;
  rootId: string | null;
} {
  if (!arr.length || arr[0] === null || arr[0] === undefined) {
    return { nodes: [], edges: [], childrenMap: new Map(), rootId: null };
  }
  interface RawNode { id: string; val: unknown; left?: RawNode; right?: RawNode; x: number; y: number }
  const rawList: (RawNode | null)[] = arr.map((v, i) =>
    v === null || v === undefined ? null : { id: `n${i}`, val: v, x: 0, y: 0 }
  );
  const root = rawList[0]!;
  const q: RawNode[] = [root];
  let idx = 1;
  while (q.length && idx < rawList.length) {
    const cur = q.shift()!;
    if (idx < rawList.length && rawList[idx]) { cur.left = rawList[idx]!; q.push(cur.left); }
    idx++;
    if (idx < rawList.length && rawList[idx]) { cur.right = rawList[idx]!; q.push(cur.right); }
    idx++;
  }

  const nodes: AnimNode[] = [];
  const edges: AnimEdge[] = [];
  const childrenMap = new Map<string, { left?: string; right?: string; val: unknown }>();

  function place(n: RawNode | undefined, depth: number, minX: number, maxX: number) {
    if (!n) return;
    n.x = Math.round((minX + maxX) / 2);
    n.y = 36 + depth * 56;
    nodes.push({ id: n.id, label: String(n.val), x: n.x, y: n.y });
    childrenMap.set(n.id, { left: n.left?.id, right: n.right?.id, val: n.val });
    if (n.left) {
      edges.push({ id: `${n.id}-${n.left.id}`, from: n.id, to: n.left.id });
      place(n.left, depth + 1, minX, n.x);
    }
    if (n.right) {
      edges.push({ id: `${n.id}-${n.right.id}`, from: n.id, to: n.right.id });
      place(n.right, depth + 1, n.x, maxX);
    }
  }
  place(root, 0, 24, 396);
  return { nodes, edges, childrenMap, rootId: root.id };
}

function buildGraphLayout(n: number, edgeList: number[][], directed: boolean): {
  nodes: AnimNode[];
  edges: AnimEdge[];
  adj: number[][];
} {
  const count = Math.min(Math.max(1, n), 12);
  const cx = 180, cy = 120, r = 82;
  const nodes: AnimNode[] = Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count - Math.PI / 2;
    return {
      id: `v${i}`,
      label: String(i),
      x: Math.round(cx + r * Math.cos(angle)),
      y: Math.round(cy + r * Math.sin(angle)),
    };
  });
  const adj: number[][] = Array.from({ length: count }, () => []);
  const edges: AnimEdge[] = [];
  edgeList.forEach((e, idx) => {
    const u = e[0], v = e[1];
    if (u >= 0 && u < count && v >= 0 && v < count) {
      adj[u].push(v);
      if (!directed) adj[v].push(u);
      edges.push({ id: `e${idx}`, from: `v${u}`, to: `v${v}`, directed, weight: e[2] });
    }
  });
  adj.forEach((a) => a.sort((x, y) => x - y));
  return { nodes, edges, adj };
}

export function generateAlgorithmAnimation(
  config: AnimationConfig,
  fallbackSampleInput?: string
): GeneratedAnimation | null {
  if (!config || config.algorithm === "none") return null;
  const data = parseJsonSafe(config.sampleInput || fallbackSampleInput);
  const alg = config.algorithm;
  const steps: AnimationStep[] = [];

  // 1. TREE TRAVERSALS & HEAP
  if (
    alg === "tree_preorder" ||
    alg === "tree_inorder" ||
    alg === "tree_postorder" ||
    alg === "tree_level_order" ||
    alg === "heap_ops"
  ) {
    const arr = Array.isArray(data.root) ? data.root : [3, 9, 20, null, null, 15, 7];
    const { nodes, edges, childrenMap, rootId } = buildTreeLayout(arr);
    if (!rootId) return null;

    const visited: string[] = [];
    const output: string[] = [];

    if (alg === "tree_level_order" || alg === "heap_ops") {
      const q = [rootId];
      while (q.length) {
        const cur = q.shift()!;
        const meta = childrenMap.get(cur)!;
        visited.push(cur);
        output.push(String(meta.val));
        steps.push({
          stepIndex: steps.length,
          description: `Visit node ${meta.val} in level-order`,
          currentIds: [cur],
          visitedIds: [...visited],
          highlightedEdges: edges.filter((e) => e.to === cur).map((e) => e.id),
          pointers: [{ label: "curr", targetId: cur, color: "#f59e0b" }],
          nodes,
          edges,
          outputSoFar: [...output],
        });
        if (meta.left) q.push(meta.left);
        if (meta.right) q.push(meta.right);
      }
    } else {
      const dfs = (id?: string) => {
        if (!id) return;
        const meta = childrenMap.get(id)!;
        const visitSelf = () => {
          visited.push(id);
          output.push(String(meta.val));
          steps.push({
            stepIndex: steps.length,
            description: `Visit node ${meta.val} (${alg.replace("tree_", "")})`,
            currentIds: [id],
            visitedIds: [...visited],
            highlightedEdges: edges.filter((e) => e.to === id).map((e) => e.id),
            pointers: [{ label: "curr", targetId: id, color: "#f59e0b" }],
            nodes,
            edges,
            outputSoFar: [...output],
          });
        };
        if (alg === "tree_preorder") { visitSelf(); dfs(meta.left); dfs(meta.right); }
        else if (alg === "tree_inorder") { dfs(meta.left); visitSelf(); dfs(meta.right); }
        else { dfs(meta.left); dfs(meta.right); visitSelf(); }
      };
      dfs(rootId);
    }

    return {
      algorithm: alg,
      title: config.title || alg.replace(/_/g, " ").toUpperCase(),
      kind: "graph_svg",
      steps,
    };
  }

  // 2. GRAPH BFS / DFS / EDGES
  if (alg === "graph_bfs" || alg === "graph_dfs" || alg === "graph_edges") {
    const n = typeof data.n === "number" ? data.n : 4;
    const edgeList = Array.isArray(data.edges) ? (data.edges as number[][]) : [[0, 1], [0, 2], [1, 3]];
    const { nodes, edges, adj } = buildGraphLayout(n, edgeList, alg === "graph_edges");
    const vis = new Set<number>();
    const visitedIds: string[] = [];
    const output: string[] = [];

    if (alg === "graph_bfs" || alg === "graph_edges") {
      const q = [0];
      vis.add(0);
      while (q.length) {
        const u = q.shift()!;
        visitedIds.push(`v${u}`);
        output.push(String(u));
        steps.push({
          stepIndex: steps.length,
          description: `Dequeue & visit vertex ${u}`,
          currentIds: [`v${u}`],
          visitedIds: [...visitedIds],
          highlightedEdges: edges.filter((e) => e.from === `v${u}` || e.to === `v${u}`).map((e) => e.id),
          pointers: [{ label: "curr", targetId: `v${u}`, color: "#f59e0b" }],
          nodes,
          edges,
          outputSoFar: [...output],
        });
        for (const v of adj[u]) {
          if (!vis.has(v)) {
            vis.add(v);
            q.push(v);
          }
        }
      }
    } else {
      const dfs = (u: number) => {
        vis.add(u);
        visitedIds.push(`v${u}`);
        output.push(String(u));
        steps.push({
          stepIndex: steps.length,
          description: `DFS visit vertex ${u}`,
          currentIds: [`v${u}`],
          visitedIds: [...visitedIds],
          highlightedEdges: [],
          pointers: [{ label: "dfs", targetId: `v${u}`, color: "#f59e0b" }],
          nodes,
          edges,
          outputSoFar: [...output],
        });
        for (const v of adj[u]) {
          if (!vis.has(v)) dfs(v);
        }
      };
      dfs(0);
    }

    return {
      algorithm: alg,
      title: config.title || alg.replace(/_/g, " ").toUpperCase(),
      kind: "graph_svg",
      steps,
    };
  }

  // 3. LINKED LISTS (Traversal, Reversal, Slow/Fast, Insert/Delete)
  if (
    alg === "list_traversal" ||
    alg === "list_reversal" ||
    alg === "list_slow_fast" ||
    alg === "list_insert_delete"
  ) {
    const arr = Array.isArray(data.head) ? data.head : [1, 2, 3, 4, 5];
    const n = Math.min(arr.length, 10);
    const makeListNodes = (vals: unknown[]): { nodes: AnimNode[]; edges: AnimEdge[] } => ({
      nodes: vals.map((v, i) => ({ id: `l${i}`, label: String(v), x: 45 + i * 72, y: 65 })),
      edges: vals.slice(0, -1).map((_, i) => ({ id: `le${i}`, from: `l${i}`, to: `l${i + 1}`, directed: true })),
    });

    if (alg === "list_slow_fast") {
      const { nodes, edges } = makeListNodes(arr.slice(0, n));
      let slow = 0, fast = 0;
      const visited: string[] = [];
      while (fast < n) {
        visited.push(`l${slow}`);
        steps.push({
          stepIndex: steps.length,
          description: `slow at index ${slow} (${arr[slow]}), fast at index ${fast} (${arr[fast]})`,
          currentIds: [`l${slow}`, `l${fast}`],
          visitedIds: [...visited],
          highlightedEdges: [],
          pointers: [
            { label: config.pointerLabels?.slow || "slow", targetId: `l${slow}`, color: "#38bdf8" },
            { label: config.pointerLabels?.fast || "fast", targetId: `l${fast}`, color: "#f59e0b" },
          ],
          nodes,
          edges,
          outputSoFar: [String(arr[slow])],
        });
        slow += 1;
        fast += 2;
      }
    } else if (alg === "list_reversal") {
      const vals = arr.slice(0, n);
      const { nodes } = makeListNodes(vals);
      const reversedEdges: AnimEdge[] = [];
      for (let i = 0; i < n; i++) {
        if (i > 0) reversedEdges.push({ id: `rev${i}`, from: `l${i}`, to: `l${i - 1}`, directed: true });
        const forwardEdges = vals
          .slice(i + 1, -1)
          .map((_, j) => ({ id: `fwd${i}-${j}`, from: `l${i + 1 + j}`, to: `l${i + 2 + j}`, directed: true }));
        steps.push({
          stepIndex: steps.length,
          description: `Reverse pointer of node ${vals[i]} to point to ${i === 0 ? "null" : vals[i - 1]}`,
          currentIds: [`l${i}`],
          visitedIds: vals.slice(0, i + 1).map((_, k) => `l${k}`),
          highlightedEdges: reversedEdges.map((e) => e.id),
          pointers: [
            ...(i > 0 ? [{ label: "prev", targetId: `l${i - 1}`, color: "#10b981" }] : []),
            { label: "curr", targetId: `l${i}`, color: "#f59e0b" },
          ],
          nodes,
          edges: [...reversedEdges, ...forwardEdges],
          outputSoFar: vals.slice(0, i + 1).reverse().map(String),
          beforeSummary: vals.join(" -> "),
          afterSummary: vals.slice(0, i + 1).reverse().join(" -> "),
        });
      }
    } else {
      const { nodes, edges } = makeListNodes(arr.slice(0, n));
      const visited: string[] = [];
      const out: string[] = [];
      for (let i = 0; i < n; i++) {
        visited.push(`l${i}`);
        out.push(String(arr[i]));
        steps.push({
          stepIndex: steps.length,
          description: `Traverse node ${arr[i]} (index ${i})`,
          currentIds: [`l${i}`],
          visitedIds: [...visited],
          highlightedEdges: i > 0 ? [`le${i - 1}`] : [],
          pointers: [{ label: "curr", targetId: `l${i}`, color: "#f59e0b" }],
          nodes,
          edges,
          outputSoFar: [...out],
        });
      }
    }

    return {
      algorithm: alg,
      title: config.title || alg.replace(/_/g, " ").toUpperCase(),
      kind: "graph_svg",
      steps,
    };
  }

  // 4. ARRAYS: Binary Search, Sliding Window, Swap, Sort
  if (alg === "binary_search" || alg === "sliding_window" || alg === "array_swap" || alg === "array_sort") {
    const nums = (Array.isArray(data.nums) ? data.nums : [2, 5, 8, 12, 16, 23, 38]).map(Number);
    if (alg === "binary_search") {
      const target = typeof data.target === "number" ? data.target : nums[Math.floor(nums.length / 2)];
      let l = 0, r = nums.length - 1;
      const visited: string[] = [];
      while (l <= r) {
        const m = Math.floor((l + r) / 2);
        visited.push(`a${m}`);
        steps.push({
          stepIndex: steps.length,
          description: `l=${l}, r=${r}, mid=${m} (val=${nums[m]} vs target=${target})`,
          currentIds: [`a${m}`],
          visitedIds: [...visited],
          highlightedEdges: [],
          pointers: [
            { label: "L", targetId: `a${l}`, color: "#38bdf8" },
            { label: "M", targetId: `a${m}`, color: "#f59e0b" },
            { label: "R", targetId: `a${r}`, color: "#10b981" },
          ],
          arrayState: [...nums],
          outputSoFar: nums[m] === target ? [`Found at ${m}`] : [],
        });
        if (nums[m] === target) break;
        if (nums[m] < target) l = m + 1;
        else r = m - 1;
      }
    } else if (alg === "sliding_window") {
      const k = Math.min(nums.length, typeof data.k === "number" ? data.k : 3);
      for (let i = 0; i <= nums.length - k; i++) {
        const winIds = Array.from({ length: k }, (_, j) => `a${i + j}`);
        const sum = nums.slice(i, i + k).reduce((a, b) => a + b, 0);
        steps.push({
          stepIndex: steps.length,
          description: `Window [${i}..${i + k - 1}] sum = ${sum}`,
          currentIds: winIds,
          visitedIds: winIds,
          highlightedEdges: [],
          pointers: [
            { label: "L", targetId: `a${i}`, color: "#38bdf8" },
            { label: "R", targetId: `a${i + k - 1}`, color: "#f59e0b" },
          ],
          arrayState: [...nums],
          outputSoFar: [String(sum)],
        });
      }
    } else {
      const arr = Array.isArray(data.nums) ? nums : [8, 3, 12, 5, 2];
      steps.push({
        stepIndex: 0,
        description: `Initial array [${arr.join(", ")}]`,
        currentIds: [],
        visitedIds: [],
        highlightedEdges: [],
        pointers: [],
        arrayState: [...arr],
        outputSoFar: arr.map(String),
      });
      for (let i = 0; i < arr.length; i++) {
        for (let j = 0; j + 1 < arr.length - i; j++) {
          if (arr[j] > arr[j + 1]) {
            const before = `[${arr.join(",")}]`;
            [arr[j], arr[j + 1]] = [arr[j + 1], arr[j]];
            steps.push({
              stepIndex: steps.length,
              description: `Swap indices ${j} and ${j + 1} (${arr[j + 1]} <-> ${arr[j]})`,
              currentIds: [`a${j}`, `a${j + 1}`],
              visitedIds: [],
              highlightedEdges: [],
              pointers: [{ label: "swap", targetId: `a${j}`, color: "#f59e0b" }],
              arrayState: [...arr],
              outputSoFar: arr.map(String),
              beforeSummary: before,
              afterSummary: `[${arr.join(",")}]`,
            });
          }
        }
      }
    }
    return {
      algorithm: alg,
      title: config.title || alg.replace(/_/g, " ").toUpperCase(),
      kind: "array_bars",
      steps,
    };
  }

  // 5. STACK & QUEUE OPERATIONS
  if (alg === "stack_ops" || alg === "queue_ops") {
    const ops = Array.isArray(data.operations) ? (data.operations as string[]) : ["push", "push", "pop"];
    const args = Array.isArray(data.args) ? (data.args as unknown[][]) : [[2], [5], []];
    const container: (string | number)[] = [];
    const out: string[] = [];
    ops.forEach((op, idx) => {
      const arg = args[idx]?.[0];
      if ((op === "push" || op === "enqueue") && arg !== undefined) {
        container.push(String(arg));
        out.push("null");
      } else if (op === "pop" && container.length > 0) {
        const popped = container.pop()!;
        out.push(String(popped));
      } else if (op === "dequeue" && container.length > 0) {
        const dq = container.shift()!;
        out.push(String(dq));
      }
      steps.push({
        stepIndex: steps.length,
        description: `${op}(${arg !== undefined ? arg : ""}) → state [${container.join(", ")}]`,
        currentIds: container.length ? [`s${container.length - 1}`] : [],
        visitedIds: [],
        highlightedEdges: [],
        pointers: [],
        stackQueueState: [...container],
        outputSoFar: [...out],
      });
    });
    return {
      algorithm: alg,
      title: config.title || alg.replace(/_/g, " ").toUpperCase(),
      kind: "stack_queue",
      steps,
    };
  }

  // 6. MATRIX TRAVERSAL
  if (alg === "matrix_traversal") {
    const mat = Array.isArray(data.grid || data.matrix)
      ? ((data.grid || data.matrix) as (string | number)[][])
      : [[1, 2, 3], [4, 5, 6]];
    const visited: string[] = [];
    const out: string[] = [];
    for (let r = 0; r < Math.min(mat.length, 6); r++) {
      for (let c = 0; c < Math.min(mat[r].length, 6); c++) {
        const cid = `m${r}_${c}`;
        visited.push(cid);
        out.push(String(mat[r][c]));
        steps.push({
          stepIndex: steps.length,
          description: `Visit cell (${r}, ${c}) = ${mat[r][c]}`,
          currentIds: [cid],
          visitedIds: [...visited],
          highlightedEdges: [],
          pointers: [],
          matrixState: mat,
          outputSoFar: [...out],
        });
      }
    }
    return { algorithm: alg, title: config.title || "MATRIX TRAVERSAL", kind: "matrix_grid", steps };
  }

  // 7. DP TRANSITIONS (e.g. Climbing Stairs / Fibonacci)
  if (alg === "dp_transitions" || alg === "trie_traversal") {
    const n = Math.min(10, Math.max(2, typeof data.n === "number" ? data.n : 5));
    const dp: number[] = Array(n + 1).fill(0);
    dp[0] = 1;
    dp[1] = 1;
    steps.push({
      stepIndex: 0,
      description: `Base cases: dp[0] = 1, dp[1] = 1`,
      currentIds: ["dp0", "dp1"],
      visitedIds: ["dp0", "dp1"],
      highlightedEdges: [],
      pointers: [],
      dpTable: [...dp],
      outputSoFar: ["1", "1"],
    });
    for (let i = 2; i <= n; i++) {
      dp[i] = dp[i - 1] + dp[i - 2];
      steps.push({
        stepIndex: steps.length,
        description: `dp[${i}] = dp[${i - 1}] (${dp[i - 1]}) + dp[${i - 2}] (${dp[i - 2]}) = ${dp[i]}`,
        currentIds: [`dp${i}`],
        visitedIds: Array.from({ length: i + 1 }, (_, k) => `dp${k}`),
        highlightedEdges: [],
        pointers: [{ label: "i", targetId: `dp${i}`, color: "#f59e0b" }],
        dpTable: [...dp],
        outputSoFar: [String(dp[i])],
      });
    }
    return { algorithm: alg, title: config.title || "DP STATE TRANSITIONS", kind: "dp_table", steps };
  }

  return null;
}
