import type { DiagramConfig } from "./types";

export interface GeneratedDiagram {
  svg: string;
  altText: string;
  kind: string;
}

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderLinkedListSvg(values: unknown[], pos = -1, doubly = false): GeneratedDiagram {
  const n = Math.min(values.length, 10);
  if (n === 0) {
    return {
      svg: `<svg viewBox="0 0 240 60" xmlns="http://www.w3.org/2000/svg"><text x="20" y="35" fill="#94a3b8" font-size="13" font-family="monospace">head → null (empty list)</text></svg>`,
      altText: "Empty linked list (head -> null)",
      kind: doubly ? "doubly_linked_list" : "linked_list",
    };
  }

  const step = 88;
  const width = Math.max(280, n * step + 90);
  const height = pos >= 0 && pos < n ? 140 : 95;
  const parts: string[] = [
    `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="w-full max-w-full h-auto">`,
    `<defs><marker id="arr" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto"><polygon points="0 0, 8 3.5, 0 7" fill="#64748b"/></marker></defs>`,
    `<text x="12" y="22" fill="#38bdf8" font-size="11" font-weight="bold" font-family="monospace">head</text>`,
    `<line x1="26" y1="26" x2="40" y2="38" stroke="#38bdf8" stroke-width="1.5" marker-end="url(#arr)"/>`,
  ];

  for (let i = 0; i < n; i++) {
    const x = 35 + i * step;
    const y = 38;
    parts.push(`<rect x="${x}" y="${y}" width="48" height="30" rx="6" fill="#0f172a" stroke="#38bdf8" stroke-width="1.5"/>`);
    parts.push(`<text x="${x + 24}" y="${y + 19}" text-anchor="middle" fill="#f8fafc" font-size="13" font-family="monospace">${esc(values[i])}</text>`);
    if (i < n - 1) {
      parts.push(`<line x1="${x + 48}" y1="${y + 15}" x2="${x + step - 2}" y2="${y + 15}" stroke="#64748b" stroke-width="1.6" marker-end="url(#arr)"/>`);
      if (doubly) {
        parts.push(`<line x1="${x + step}" y1="${y + 22}" x2="${x + 50}" y2="${y + 22}" stroke="#94a3b8" stroke-width="1.2" marker-end="url(#arr)"/>`);
      }
    }
  }

  if (pos >= 0 && pos < n) {
    const lastX = 35 + (n - 1) * step + 24;
    const targetX = 35 + pos * step + 24;
    parts.push(
      `<path d="M ${lastX} 68 Q ${(lastX + targetX) / 2} 122 ${targetX} 70" fill="none" stroke="#f59e0b" stroke-width="1.8" stroke-dasharray="4 2" marker-end="url(#arr)"/>`
    );
    parts.push(`<text x="${(lastX + targetX) / 2}" y="114" text-anchor="middle" fill="#f59e0b" font-size="11" font-family="monospace">cycle → idx ${pos}</text>`);
  } else {
    const endX = 35 + (n - 1) * step + 48;
    parts.push(`<line x1="${endX}" y1="53" x2="${endX + 24}" y2="53" stroke="#64748b" stroke-width="1.6" marker-end="url(#arr)"/>`);
    parts.push(`<text x="${endX + 30}" y="57" fill="#94a3b8" font-size="12" font-family="monospace">null</text>`);
  }

  parts.push(`</svg>`);
  return {
    svg: parts.join(""),
    altText: `Linked list: ${values.join(" -> ")}${pos >= 0 ? ` (tail connects to index ${pos})` : " -> null"}`,
    kind: doubly ? "doubly_linked_list" : "linked_list",
  };
}

function renderBinaryTreeSvg(arr: unknown[], isBst = false): GeneratedDiagram {
  if (!arr || arr.length === 0 || arr[0] === null) {
    return {
      svg: `<svg viewBox="0 0 220 60" xmlns="http://www.w3.org/2000/svg"><text x="20" y="35" fill="#94a3b8" font-size="13" font-family="monospace">root → null (empty tree)</text></svg>`,
      altText: "Empty binary tree",
      kind: isBst ? "bst" : "binary_tree",
    };
  }

  interface TNode { val: unknown; left?: TNode; right?: TNode; x: number; y: number }
  const nodes: (TNode | null)[] = arr.map((v) => (v === null || v === undefined ? null : { val: v, x: 0, y: 0 }));
  const root = nodes[0]!;
  const q: TNode[] = [root];
  let idx = 1;
  while (q.length > 0 && idx < nodes.length) {
    const cur = q.shift()!;
    if (idx < nodes.length && nodes[idx]) { cur.left = nodes[idx]!; q.push(cur.left); }
    idx++;
    if (idx < nodes.length && nodes[idx]) { cur.right = nodes[idx]!; q.push(cur.right); }
    idx++;
  }

  const allNodes: TNode[] = [];
  const edges: [TNode, TNode][] = [];
  let maxDepth = 0;

  function assignPos(node: TNode | undefined, depth: number, minX: number, maxX: number) {
    if (!node) return;
    maxDepth = Math.max(maxDepth, depth);
    node.x = (minX + maxX) / 2;
    node.y = 38 + depth * 56;
    allNodes.push(node);
    if (node.left) {
      edges.push([node, node.left]);
      assignPos(node.left, depth + 1, minX, node.x);
    }
    if (node.right) {
      edges.push([node, node.right]);
      assignPos(node.right, depth + 1, node.x, maxX);
    }
  }

  const width = 420;
  assignPos(root, 0, 24, width - 24);
  const height = Math.max(120, (maxDepth + 1) * 56 + 34);

  const parts: string[] = [
    `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="w-full max-w-full h-auto">`,
    `<text x="${root.x}" y="16" text-anchor="middle" fill="#38bdf8" font-size="11" font-weight="bold" font-family="monospace">root</text>`,
  ];
  for (const [u, v] of edges) {
    parts.push(`<line x1="${u.x}" y1="${u.y}" x2="${v.x}" y2="${v.y}" stroke="#64748b" stroke-width="1.6"/>`);
  }
  for (const n of allNodes) {
    parts.push(`<circle cx="${n.x}" cy="${n.y}" r="16" fill="#0f172a" stroke="#38bdf8" stroke-width="1.6"/>`);
    parts.push(`<text x="${n.x}" y="${n.y + 4}" text-anchor="middle" fill="#f8fafc" font-size="12" font-family="monospace">${esc(n.val)}</text>`);
  }
  parts.push(`</svg>`);

  return {
    svg: parts.join(""),
    altText: `${isBst ? "BST" : "Binary tree"} level-order: [${arr.map((v) => (v === null ? "null" : v)).join(", ")}]`,
    kind: isBst ? "bst" : "binary_tree",
  };
}

function renderGraphSvg(n: number, edges: number[][], directed: boolean, weighted: boolean): GeneratedDiagram {
  const count = Math.min(Math.max(1, n), 12);
  const width = 340;
  const height = 240;
  const cx = width / 2;
  const cy = height / 2;
  const r = 82;

  const coords = Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count - Math.PI / 2;
    return { x: Math.round(cx + r * Math.cos(angle)), y: Math.round(cy + r * Math.sin(angle)) };
  });

  const parts: string[] = [
    `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="w-full max-w-full h-auto">`,
    `<defs><marker id="garr" markerWidth="8" markerHeight="8" refX="19" refY="3.5" orient="auto"><polygon points="0 0, 8 3.5, 0 7" fill="#94a3b8"/></marker></defs>`,
  ];

  for (const e of edges.slice(0, 30)) {
    const u = e[0];
    const v = e[1];
    if (u < 0 || u >= count || v < 0 || v >= count) continue;
    const p1 = coords[u];
    const p2 = coords[v];
    parts.push(
      `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="#64748b" stroke-width="1.5"${directed ? ' marker-end="url(#garr)"' : ""}/>`
    );
    if (weighted && e.length >= 3) {
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2 - 4;
      parts.push(`<rect x="${mx - 9}" y="${my - 10}" width="18" height="13" rx="3" fill="#0f172a"/>`);
      parts.push(`<text x="${mx}" y="${my}" text-anchor="middle" fill="#fbbf24" font-size="10" font-family="monospace">${esc(e[2])}</text>`);
    }
  }

  for (let i = 0; i < count; i++) {
    const { x, y } = coords[i];
    parts.push(`<circle cx="${x}" cy="${y}" r="15" fill="#0f172a" stroke="#38bdf8" stroke-width="1.6"/>`);
    parts.push(`<text x="${x}" y="${y + 4}" text-anchor="middle" fill="#f8fafc" font-size="12" font-family="monospace">${i}</text>`);
  }
  parts.push(`</svg>`);

  return {
    svg: parts.join(""),
    altText: `${directed ? "Directed" : "Undirected"}${weighted ? " weighted" : ""} graph with ${count} nodes and ${edges.length} edges`,
    kind: weighted ? "weighted_graph" : directed ? "directed_graph" : "undirected_graph",
  };
}

function renderMatrixSvg(mat: unknown[][]): GeneratedDiagram {
  const rows = Math.min(mat.length, 8);
  const cols = rows > 0 && Array.isArray(mat[0]) ? Math.min(mat[0].length, 8) : 0;
  const cell = 32;
  const width = Math.max(120, cols * cell + 24);
  const height = Math.max(60, rows * cell + 24);
  const parts = [`<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" class="w-full max-w-full h-auto">`];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const val = mat[r][c];
      const x = 12 + c * cell;
      const y = 12 + r * cell;
      const highlight = val === "1" || val === 1;
      parts.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" fill="${highlight ? "#1e3a8a" : "#0f172a"}" stroke="#475569" stroke-width="1"/>`);
      parts.push(`<text x="${x + cell / 2}" y="${y + 20}" text-anchor="middle" fill="#f8fafc" font-size="12" font-family="monospace">${esc(val)}</text>`);
    }
  }
  parts.push(`</svg>`);
  return {
    svg: parts.join(""),
    altText: `${rows}x${cols} matrix`,
    kind: "matrix",
  };
}

export function generateDiagramFromSample(config: DiagramConfig, sampleInputJson: string): GeneratedDiagram | null {
  if (!config || config.type === "none") return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(sampleInputJson);
  } catch {
    return null;
  }

  const key = config.primaryParam;
  if (config.type === "linked_list" || config.type === "doubly_linked_list") {
    const arr = (key ? data[key] : data.head) as unknown[];
    const pos = typeof data.pos === "number" ? data.pos : -1;
    if (!Array.isArray(arr)) return null;
    return renderLinkedListSvg(arr, pos, config.type === "doubly_linked_list");
  }

  if (config.type === "binary_tree" || config.type === "bst" || config.type === "heap") {
    const arr = (key ? data[key] : data.root) as unknown[];
    if (!Array.isArray(arr)) return null;
    return renderBinaryTreeSvg(arr, config.type === "bst");
  }

  if (config.type === "directed_graph" || config.type === "undirected_graph" || config.type === "weighted_graph") {
    const n = typeof data.n === "number" ? data.n : 4;
    const edges = (key ? data[key] : data.edges) as number[][];
    if (!Array.isArray(edges)) return null;
    return renderGraphSvg(
      n,
      edges,
      config.directed ?? config.type !== "undirected_graph",
      config.weighted ?? config.type === "weighted_graph"
    );
  }

  if (config.type === "matrix") {
    const mat = (key ? data[key] : data.grid || data.matrix) as unknown[][];
    if (!Array.isArray(mat)) return null;
    return renderMatrixSvg(mat);
  }

  return null;
}
