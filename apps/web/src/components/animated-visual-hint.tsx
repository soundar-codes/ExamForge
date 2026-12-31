"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export type HintTopic =
  | "tree"
  | "graph_bfs"
  | "graph_dfs"
  | "shortest_path"
  | "linked_list"
  | "stack_queue"
  | "sorting"
  | "recursion"
  | "dp"
  | "sliding_window"
  | "two_pointers"
  | "heap"
  | "matrix";

export interface VisualHintStep {
  title: string;
  explanation: string;
  highlightIds: string[];
  secondaryIds?: string[];
  badge?: string;
}

export interface AnimatedHintConfig {
  enabled?: boolean;
  topic?: HintTopic;
  customNote?: string;
}

interface ParsedTree {
  n: number;
  edges: [number, number][];
}

function parseTreeFromSample(input?: string): ParsedTree | null {
  if (!input) return null;
  const nums = input
    .trim()
    .split(/\s+/)
    .map((t) => Number(t))
    .filter((v) => Number.isFinite(v));
  if (nums.length < 3) return null;
  const n = nums[0];
  if (!Number.isInteger(n) || n < 2 || n > 12) return null;
  if (nums.length !== 1 + 2 * (n - 1)) return null;
  const edges: [number, number][] = [];
  for (let i = 1; i < nums.length; i += 2) {
    const u = nums[i];
    const v = nums[i + 1];
    if (!Number.isInteger(u) || !Number.isInteger(v) || u < 1 || v < 1 || u > n || v > n || u === v) {
      return null;
    }
    edges.push([u, v]);
  }
  return { n, edges };
}

function detectHintTopic(title: string, statement: string, topic?: string, explicit?: HintTopic): HintTopic {
  if (explicit) return explicit;
  const hay = `${title} ${statement} ${topic || ""}`.toLowerCase();
  if (/\b(station|tree|subtree|reroot|binary tree|bst|parent|ancestor|leaf)\b/.test(hay)) return "tree";
  if (/\b(dijkstra|shortest path|min.*distance|weighted graph)\b/.test(hay)) return "shortest_path";
  if (/\b(bfs|breadth[- ]?first)\b/.test(hay)) return "graph_bfs";
  if (/\b(dfs|depth[- ]?first|component|cycle|topological|graph)\b/.test(hay)) return "graph_dfs";
  if (/\b(linked list|listnode|cycle in list|next pointer|reverse list)\b/.test(hay)) return "linked_list";
  if (/\b(stack|queue|histogram|warehouse bay|monotonic|parenthes|fifo|lifo)\b/.test(hay)) return "stack_queue";
  if (/\b(heap|priority queue|median|kth largest|kth smallest|top k)\b/.test(hay)) return "heap";
  if (/\b(sliding window|subarray|substring|exactly k|window|rolling)\b/.test(hay)) return "sliding_window";
  if (/\b(two pointer|pair sum|container|trapping|close pair)\b/.test(hay)) return "two_pointers";
  if (/\b(matrix|grid|queen|board|island|maze|row|column)\b/.test(hay)) return "matrix";
  if (/\b(dp|dynamic programming|memo|tiles|balloon|knapsack|coin|subsequence)\b/.test(hay)) return "dp";
  if (/\b(recurs|backtrack|permut|combinat)\b/.test(hay)) return "recursion";
  return "sorting";
}

function layoutTree(tree: ParsedTree): {
  nodes: { id: number; x: number; y: number }[];
  edges: [number, number][];
} {
  const adj = new Map<number, number[]>();
  for (let i = 1; i <= tree.n; i++) adj.set(i, []);
  for (const [u, v] of tree.edges) {
    adj.get(u)!.push(v);
    adj.get(v)!.push(u);
  }
  const levels: number[][] = [];
  const depth = new Map<number, number>([[1, 0]]);
  const queue = [1];
  const visited = new Set([1]);
  while (queue.length > 0) {
    const u = queue.shift()!;
    const d = depth.get(u)!;
    if (!levels[d]) levels[d] = [];
    levels[d].push(u);
    for (const v of adj.get(u) || []) {
      if (!visited.has(v)) {
        visited.add(v);
        depth.set(v, d + 1);
        queue.push(v);
      }
    }
  }
  const w = 360;
  const h = Math.max(150, levels.length * 60 + 20);
  const nodes: { id: number; x: number; y: number }[] = [];
  levels.forEach((lvl, d) => {
    const y = 34 + (d * (h - 68)) / Math.max(1, levels.length - 1);
    lvl.forEach((id, idx) => {
      const x = ((idx + 1) * w) / (lvl.length + 1);
      nodes.push({ id, x, y });
    });
  });
  return { nodes, edges: tree.edges };
}

const TOPIC_LABELS: Record<HintTopic, string> = {
  tree: "Tree Traversal / Rerooting",
  graph_bfs: "Graph BFS",
  graph_dfs: "Graph DFS",
  shortest_path: "Shortest Path",
  linked_list: "Linked List",
  stack_queue: "Stack / Queue",
  sorting: "Sorting / Binary Search",
  recursion: "Recursion & Call Stack",
  dp: "Dynamic Programming",
  sliding_window: "Sliding Window",
  two_pointers: "Two Pointers",
  heap: "Heap / Priority Queue",
  matrix: "Matrix / Grid Traversal",
};

function buildSteps(topic: HintTopic, parsedTree: ParsedTree | null): VisualHintStep[] {
  if (topic === "tree") {
    const n = parsedTree?.n ?? 6;
    return [
      {
        title: "Step 1 — Read the Tree Structure",
        explanation: `Root the undirected tree at node 1. Every pair (u, v) connects two nodes with edge length 1 (${n} nodes total).`,
        highlightIds: ["1"],
        badge: "Setup",
      },
      {
        title: "Step 2 — Bottom-Up Pass (Subtree Sizes)",
        explanation: "Use DFS from the leaves upward to compute subtreeSize[u] and initial distances inside each subtree.",
        highlightIds: ["2", "3"],
        secondaryIds: Array.from({ length: Math.max(0, n - 3) }, (_, i) => String(i + 4)),
        badge: "Pass 1",
      },
      {
        title: "Step 3 — Root Answer Complete",
        explanation: "After Pass 1 finishes at node 1, you know the exact total distance from node 1 to every other node in the tree.",
        highlightIds: ["1"],
        secondaryIds: Array.from({ length: Math.max(0, n - 1) }, (_, i) => String(i + 2)),
        badge: "Anchor",
      },
      {
        title: "Step 4 — Shift Root to Neighbor (Rerooting Idea)",
        explanation: "When moving the root from parent p to child c, nodes inside c's subtree get 1 step closer, while all other nodes get 1 step farther.",
        highlightIds: ["2"],
        secondaryIds: ["1"],
        badge: "Pass 2",
      },
      {
        title: "Step 5 — Generalize in O(n) Time",
        explanation: "Repeat that constant-time adjustment down the tree so every node gets its answer without restarting a traversal from scratch.",
        highlightIds: Array.from({ length: n }, (_, i) => String(i + 1)),
        badge: "Key Insight",
      },
    ];
  }

  const presets: Record<Exclude<HintTopic, "tree">, VisualHintStep[]> = {
    graph_bfs: [
      { title: "Step 1 — Initialize Queue", explanation: "Start from the source node, mark it visited, and push it into a FIFO queue.", highlightIds: ["0"], badge: "Queue" },
      { title: "Step 2 — Explore Level 1", explanation: "Pop the front node and enqueue all unvisited direct neighbors.", highlightIds: ["1", "2"], secondaryIds: ["0"], badge: "Layer 1" },
      { title: "Step 3 — Explore Level 2", explanation: "BFS always visits nodes in increasing order of edge count from the source.", highlightIds: ["3", "4"], secondaryIds: ["1", "2"], badge: "Layer 2" },
      { title: "Step 4 — Stop When Empty", explanation: "When the queue empties, every reachable node has been visited at its minimum hop distance.", highlightIds: ["0", "1", "2", "3", "4"], badge: "Insight" },
    ],
    graph_dfs: [
      { title: "Step 1 — Pick a Start Node", explanation: "Mark the starting node visited and begin exploring along one path.", highlightIds: ["0"], badge: "Start" },
      { title: "Step 2 — Go Deep First", explanation: "Follow an unvisited neighbor recursively (or via a stack) until no unvisited neighbor remains.", highlightIds: ["1", "3"], secondaryIds: ["0"], badge: "Dive" },
      { title: "Step 3 — Backtrack", explanation: "Return to the previous node and explore any remaining unvisited branch.", highlightIds: ["2", "4"], secondaryIds: ["0"], badge: "Backtrack" },
      { title: "Step 4 — Complete Traversal", explanation: "Each vertex and edge is inspected a constant number of times: O(V + E).", highlightIds: ["0", "1", "2", "3", "4"], badge: "Complexity" },
    ],
    shortest_path: [
      { title: "Step 1 — Initialize Distances", explanation: "Set source distance to 0 and all other distances to infinity (∞).", highlightIds: ["0"], badge: "Init" },
      { title: "Step 2 — Pick Closest Unsettled Node", explanation: "Use a min-priority queue to select the node with the smallest tentative distance.", highlightIds: ["1"], secondaryIds: ["0"], badge: "Relax" },
      { title: "Step 3 — Edge Relaxation", explanation: "If dist[u] + weight(u, v) improves dist[v], update dist[v] and push it to the queue.", highlightIds: ["2", "3"], secondaryIds: ["1"], badge: "Update" },
      { title: "Step 4 — Final Distances", explanation: "Once settled, a node's distance is optimal (for non-negative edge weights).", highlightIds: ["0", "1", "2", "3"], badge: "Insight" },
    ],
    linked_list: [
      { title: "Step 1 — Track Pointers Safely", explanation: "Before modifying a node's next link, always save the next reference so the rest of the list is not lost.", highlightIds: ["0"], secondaryIds: ["1"], badge: "Pointer" },
      { title: "Step 2 — Advance Step-by-Step", explanation: "Move your cursor(s) forward until the target condition or tail (null) is reached.", highlightIds: ["1", "2"], badge: "Traverse" },
      { title: "Step 3 — Re-link / Check", explanation: "Update links cleanly at the boundary (head, tail, or middle node) without dereferencing null.", highlightIds: ["2", "3"], badge: "Boundary" },
    ],
    stack_queue: [
      { title: "Step 1 — Push Incoming Elements", explanation: "Process items from left to right and maintain the stack invariant (e.g., increasing/decreasing order).", highlightIds: ["0", "1"], badge: "Push" },
      { title: "Step 2 — Pop on Invariant Break", explanation: "When the new element violates the ordering rule, pop elements and finalize their span or contribution.", highlightIds: ["2"], secondaryIds: ["1"], badge: "Pop" },
      { title: "Step 3 — Amortized O(n)", explanation: "Each element is pushed at most once and popped at most once across the entire scan.", highlightIds: ["0", "1", "2", "3"], badge: "Insight" },
    ],
    sorting: [
      { title: "Step 1 — Define the Search Space", explanation: "Keep low and high bounds enclosing all valid candidate answers.", highlightIds: ["0", "4"], badge: "Bounds" },
      { title: "Step 2 — Check Midpoint", explanation: "Test the middle value against the monotonic condition to eliminate half the space.", highlightIds: ["2"], secondaryIds: ["0", "4"], badge: "Mid" },
      { title: "Step 3 — Narrow Half Each Step", explanation: "Update low or high based on the check. Logarithmic steps: O(log n).", highlightIds: ["3"], secondaryIds: ["2", "4"], badge: "Shrink" },
    ],
    recursion: [
      { title: "Step 1 — Identify the Base Case", explanation: "Define the smallest input whose answer is immediate to prevent infinite recursion.", highlightIds: ["0"], badge: "Base" },
      { title: "Step 2 — Break Into Subproblems", explanation: "Express the problem using smaller, self-similar calls and combine their results.", highlightIds: ["1", "2"], secondaryIds: ["0"], badge: "Recurse" },
      { title: "Step 3 — Watch Duplicate Calls", explanation: "If the same subproblem appears repeatedly, store its result (memoization).", highlightIds: ["3", "4"], badge: "Optimize" },
    ],
    dp: [
      { title: "Step 1 — Choose State Definition", explanation: "Decide what dp[i] or dp[l][r] represents so transitions depend only on already-computed states.", highlightIds: ["0"], badge: "State" },
      { title: "Step 2 — Fill Smallest Subproblems First", explanation: "Seed base cases and iterate in topological order (e.g., increasing interval length).", highlightIds: ["1", "2"], secondaryIds: ["0"], badge: "Transition" },
      { title: "Step 3 — Build Toward Final Answer", explanation: "Combine prior optimal states until the target cell holds the answer.", highlightIds: ["3", "4"], secondaryIds: ["1", "2"], badge: "Finish" },
    ],
    sliding_window: [
      { title: "Step 1 — Expand Right Pointer", explanation: "Move the right boundary forward and update your running window statistics (counts/sum).", highlightIds: ["0", "1"], badge: "Expand" },
      { title: "Step 2 — Shrink Left While Invalid", explanation: "Advance the left pointer until the window constraint holds again.", highlightIds: ["1", "2"], secondaryIds: ["0"], badge: "Shrink" },
      { title: "Step 3 — Count Valid Windows", explanation: "Each index enters and leaves the window at most once, keeping total work O(n).", highlightIds: ["2", "3", "4"], badge: "Insight" },
    ],
    two_pointers: [
      { title: "Step 1 — Place Both Pointers", explanation: "Initialize left and right pointers (typically at opposite ends or at the start).", highlightIds: ["0", "4"], badge: "Pointers" },
      { title: "Step 2 — Compare & Advance", explanation: "Move the pointer that moves the current value closer to the target condition.", highlightIds: ["1", "4"], secondaryIds: ["0"], badge: "Move" },
      { title: "Step 3 — Meet Without Re-scanning", explanation: "Stop when pointers cross; every eliminated pair is guaranteed not to be optimal.", highlightIds: ["2", "3"], badge: "Insight" },
    ],
    heap: [
      { title: "Step 1 — Maintain Balanced Ordering", explanation: "Insert incoming elements into the heap so the top always exposes the min/max candidate.", highlightIds: ["0"], badge: "Push" },
      { title: "Step 2 — Rebalance Window / Top-K", explanation: "If size exceeds the target (or two heaps become unbalanced), pop/move the extreme element.", highlightIds: ["1", "2"], secondaryIds: ["0"], badge: "Balance" },
      { title: "Step 3 — Read Extremum in O(1)", explanation: "Each insertion and removal takes O(log k) time while queries read the root directly.", highlightIds: ["0", "1", "2", "3"], badge: "Insight" },
    ],
    matrix: [
      { title: "Step 1 — Define Row/Col State", explanation: "Represent cells with (r, c) coordinates and check bounds (0 ≤ r < R, 0 ≤ c < C) before moving.", highlightIds: ["0", "1"], badge: "Grid" },
      { title: "Step 2 — Track Visited / Conflicts", explanation: "Use boolean arrays (rows, cols, diagonals, or visited grid) to validate moves in O(1).", highlightIds: ["4", "5"], secondaryIds: ["0"], badge: "Check" },
      { title: "Step 3 — Prune Early", explanation: "Skip invalid branches immediately so you only explore feasible configurations.", highlightIds: ["2", "7", "8"], badge: "Prune" },
    ],
  };

  return presets[topic];
}

function HintDiagram({
  topic,
  parsedTree,
  step,
}: {
  topic: HintTopic;
  parsedTree: ParsedTree | null;
  step: VisualHintStep;
}) {
  const hi = new Set(step.highlightIds);
  const sec = new Set(step.secondaryIds || []);

  if (topic === "tree") {
    const tree: ParsedTree = parsedTree ?? {
      n: 6,
      edges: [
        [1, 2],
        [1, 3],
        [2, 4],
        [2, 5],
        [3, 6],
      ],
    };
    const { nodes, edges } = layoutTree(tree);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const height = Math.max(150, ...nodes.map((n) => n.y + 34));
    return (
      <svg viewBox={`0 0 360 ${height}`} className="w-full max-w-md mx-auto h-auto">
        {edges.map(([u, v], i) => {
          const nu = byId.get(u);
          const nv = byId.get(v);
          if (!nu || !nv) return null;
          const active = (hi.has(String(u)) && hi.has(String(v))) || (hi.has(String(u)) && sec.has(String(v))) || (hi.has(String(v)) && sec.has(String(u)));
          return (
            <line
              key={i}
              x1={nu.x}
              y1={nu.y}
              x2={nv.x}
              y2={nv.y}
              stroke={active ? "#f59e0b" : "currentColor"}
              strokeOpacity={active ? 1 : 0.25}
              strokeWidth={active ? 3 : 2}
              className="transition-all duration-300"
            />
          );
        })}
        {nodes.map((n) => {
          const isHi = hi.has(String(n.id));
          const isSec = sec.has(String(n.id));
          return (
            <g key={n.id} className="transition-all duration-300">
              <circle
                cx={n.x}
                cy={n.y}
                r={isHi ? 19 : 16}
                fill={isHi ? "#f59e0b" : isSec ? "#0ea5e9" : "var(--card, #1e293b)"}
                fillOpacity={isHi || isSec ? 0.95 : 1}
                stroke={isHi ? "#fbbf24" : isSec ? "#38bdf8" : "currentColor"}
                strokeOpacity={isHi || isSec ? 1 : 0.4}
                strokeWidth={isHi ? 2.5 : 1.5}
              />
              <text
                x={n.x}
                y={n.y + 4}
                textAnchor="middle"
                fontSize={12}
                fontWeight={700}
                fill={isHi || isSec ? "#0f172a" : "currentColor"}
              >
                {n.id}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  if (topic === "matrix") {
    const cells = Array.from({ length: 9 }, (_, i) => i);
    return (
      <div className="grid grid-cols-3 gap-1.5 w-fit mx-auto py-2">
        {cells.map((idx) => {
          const isHi = hi.has(String(idx));
          const isSec = sec.has(String(idx));
          return (
            <div
              key={idx}
              className={`h-11 w-11 rounded-md border flex items-center justify-center font-mono text-xs font-bold transition-all duration-300 ${
                isHi
                  ? "bg-amber-500 text-slate-950 border-amber-400 scale-105 shadow"
                  : isSec
                  ? "bg-sky-500/80 text-white border-sky-400"
                  : "bg-muted/40 border-border text-muted-foreground"
              }`}
            >
              ({Math.floor(idx / 3)},{idx % 3})
            </div>
          );
        })}
      </div>
    );
  }

  if (topic === "stack_queue") {
    const items = ["(", "{", "[", "]"];
    return (
      <div className="flex items-end justify-center gap-6 py-2">
        <div className="flex flex-col-reverse items-center gap-1.5 border-2 border-t-0 border-border rounded-b-lg px-3 py-2 min-w-[5rem] min-h-[7rem] bg-muted/20">
          {items.map((lbl, idx) => {
            const isHi = hi.has(String(idx));
            const isSec = sec.has(String(idx));
            return (
              <div
                key={idx}
                className={`w-14 h-7 rounded border flex items-center justify-center font-mono text-xs font-bold transition-all duration-300 ${
                  isHi ? "bg-amber-500 text-slate-950 border-amber-400 scale-105 shadow" : isSec ? "bg-sky-500/80 text-white border-sky-400" : "bg-background border-border text-foreground/80"
                }`}
              >
                {lbl}
              </div>
            );
          })}
        </div>
        <div className="text-[11px] font-mono text-muted-foreground space-y-1">
          <div>LIFO Stack</div>
          <div className="text-amber-500">Top → Push / Pop</div>
        </div>
      </div>
    );
  }

  if (topic === "heap") {
    const nodes = [
      { id: 0, x: 180, y: 34, lbl: "min" },
      { id: 1, x: 105, y: 98, lbl: "h[1]" },
      { id: 2, x: 255, y: 98, lbl: "h[2]" },
      { id: 3, x: 65, y: 158, lbl: "h[3]" },
    ];
    const edges = [[0, 1], [0, 2], [1, 3]];
    return (
      <svg viewBox="0 0 360 185" className="w-full max-w-sm mx-auto h-auto">
        {edges.map(([u, v], i) => (
          <line key={i} x1={nodes[u].x} y1={nodes[u].y} x2={nodes[v].x} y2={nodes[v].y} stroke="currentColor" strokeOpacity={0.3} strokeWidth={2.5} />
        ))}
        {nodes.map((n) => {
          const isHi = hi.has(String(n.id));
          const isSec = sec.has(String(n.id));
          return (
            <g key={n.id}>
              <circle cx={n.x} cy={n.y} r={22} fill={isHi ? "#f59e0b" : isSec ? "#0ea5e9" : "var(--card, #1e293b)"} stroke={isHi ? "#fbbf24" : isSec ? "#38bdf8" : "currentColor"} strokeOpacity={isHi || isSec ? 1 : 0.45} strokeWidth={2} />
              <text x={n.x} y={n.y + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill={isHi || isSec ? "#0f172a" : "currentColor"}>{n.lbl}</text>
            </g>
          );
        })}
      </svg>
    );
  }

  if (topic === "graph_bfs" || topic === "graph_dfs" || topic === "shortest_path") {
    const gNodes = [
      { id: 0, x: 55, y: 90, lbl: "S" },
      { id: 1, x: 145, y: 38, lbl: "A" },
      { id: 2, x: 145, y: 142, lbl: "B" },
      { id: 3, x: 245, y: 38, lbl: "C" },
      { id: 4, x: 305, y: 90, lbl: "D" },
    ];
    const gEdges = [[0, 1], [0, 2], [1, 3], [2, 4], [3, 4]];
    return (
      <svg viewBox="0 0 360 180" className="w-full max-w-sm mx-auto h-auto">
        {gEdges.map(([u, v], i) => {
          const act = hi.has(String(u)) && (hi.has(String(v)) || sec.has(String(v)));
          return <line key={i} x1={gNodes[u].x} y1={gNodes[u].y} x2={gNodes[v].x} y2={gNodes[v].y} stroke={act ? "#f59e0b" : "currentColor"} strokeOpacity={act ? 1 : 0.28} strokeWidth={act ? 3.5 : 2} />;
        })}
        {gNodes.map((n) => {
          const isHi = hi.has(String(n.id));
          const isSec = sec.has(String(n.id));
          return (
            <g key={n.id}>
              <circle cx={n.x} cy={n.y} r={20} fill={isHi ? "#f59e0b" : isSec ? "#0ea5e9" : "var(--card, #1e293b)"} stroke={isHi ? "#fbbf24" : isSec ? "#38bdf8" : "currentColor"} strokeOpacity={isHi || isSec ? 1 : 0.45} strokeWidth={2} />
              <text x={n.x} y={n.y + 4} textAnchor="middle" fontSize={12} fontWeight={700} fill={isHi || isSec ? "#0f172a" : "currentColor"}>{n.lbl}</text>
            </g>
          );
        })}
      </svg>
    );
  }

  // Universal animated node/array strip for sliding window, two pointers, DP, linked list
  const count = 5;
  const labels =
    topic === "dp"
      ? ["dp[0]", "dp[1]", "dp[2]", "dp[3]", "dp[4]"]
      : ["a[0]", "a[1]", "a[2]", "a[3]", "a[4]"];

  return (
    <div className="flex items-center justify-center gap-2 py-3 flex-wrap">
      {Array.from({ length: count }, (_, idx) => {
        const isHi = hi.has(String(idx));
        const isSec = sec.has(String(idx));
        return (
          <React.Fragment key={idx}>
            <div
              className={`min-w-[3.25rem] h-12 px-2 rounded-lg border flex items-center justify-center font-mono text-xs font-bold transition-all duration-300 ${
                isHi
                  ? "bg-amber-500 text-slate-950 border-amber-400 scale-105 shadow"
                  : isSec
                  ? "bg-sky-500/80 text-white border-sky-400"
                  : "bg-muted/40 border-border text-foreground/80"
              }`}
            >
              {labels[idx]}
            </div>
            {topic === "linked_list" &&
              idx < count - 1 && <span className="text-muted-foreground text-xs font-bold">→</span>}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export function AnimatedVisualHint({
  title,
  statement,
  topic,
  sampleInput,
  hintConfig,
}: {
  title: string;
  statement: string;
  topic?: string;
  sampleInput?: string;
  hintConfig?: AnimatedHintConfig | null;
}) {
  const [open, setOpen] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const resolvedTopic = useMemo(
    () => detectHintTopic(title, statement, topic, hintConfig?.topic),
    [title, statement, topic, hintConfig?.topic]
  );
  const parsedTree = useMemo(
    () => (resolvedTopic === "tree" ? parseTreeFromSample(sampleInput) : null),
    [resolvedTopic, sampleInput]
  );
  const steps = useMemo(() => buildSteps(resolvedTopic, parsedTree), [resolvedTopic, parsedTree]);

  useEffect(() => {
    if (!playing || !open) return;
    const ms = Math.round(2200 / speed);
    const id = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= steps.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => window.clearInterval(id);
  }, [playing, open, speed, steps.length]);

  // Respect teacher toggle: explicitly disabled hides hint entirely
  if (hintConfig && hintConfig.enabled === false) return null;

  const active = steps[Math.min(stepIdx, steps.length - 1)];

  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 overflow-hidden" data-testid="animated-visual-hint">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-amber-500/10 transition-colors cursor-pointer"
        data-testid="toggle-visual-hint-btn"
      >
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
          <Lightbulb className="h-4 w-4 shrink-0" />
          <span>{open ? "Hide Animated Concept Hint" : "Show Animated Concept Hint"}</span>
        </span>
        <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-700 dark:text-amber-300">
          <Sparkles className="h-2.5 w-2.5 mr-1" />
          {TOPIC_LABELS[resolvedTopic]}
        </Badge>
      </button>

      {open && active && (
        <div className="px-3.5 pb-3.5 pt-1 border-t border-amber-500/20 space-y-3">
          <div className="rounded-lg bg-background/90 border border-border/70 p-3">
            <HintDiagram topic={resolvedTopic} parsedTree={parsedTree} step={active} />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-foreground">{active.title}</div>
              {active.badge && (
                <Badge variant="secondary" className="text-[10px]">
                  {active.badge}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">{active.explanation}</p>
            {hintConfig?.customNote && (
              <p className="text-xs text-foreground/85 italic border-l-2 border-amber-500/60 pl-2.5 mt-1">
                {hintConfig.customNote}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2"
                disabled={stepIdx === 0}
                onClick={() => {
                  setPlaying(false);
                  setStepIdx((i) => Math.max(0, i - 1));
                }}
                aria-label="Previous step"
                data-testid="hint-prev-btn"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                className="h-7 px-2.5 gap-1 text-xs"
                onClick={() => {
                  if (stepIdx >= steps.length - 1) setStepIdx(0);
                  setPlaying((p) => !p);
                }}
                data-testid="hint-play-btn"
              >
                {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                <span>{playing ? "Pause" : "Play"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2"
                disabled={stepIdx >= steps.length - 1}
                onClick={() => {
                  setPlaying(false);
                  setStepIdx((i) => Math.min(steps.length - 1, i + 1));
                }}
                aria-label="Next step"
                data-testid="hint-next-btn"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={() => {
                  setPlaying(false);
                  setStepIdx(0);
                }}
                aria-label="Replay hint"
                data-testid="hint-replay-btn"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="tabular-nums font-mono">
                Step {stepIdx + 1}/{steps.length}
              </span>
              <div className="inline-flex rounded border border-border overflow-hidden">
                {([0.5, 1, 2] as const).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setSpeed(sp)}
                    className={`px-1.5 py-0.5 font-mono cursor-pointer ${
                      speed === sp ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
                    }`}
                  >
                    {sp}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          <p className="text-[10px] text-muted-foreground/80">
            Concept visualization only — does not reveal full solutions or hidden test cases.
          </p>
        </div>
      )}
    </div>
  );
}
