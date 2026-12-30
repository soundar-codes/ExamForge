import type { CanonicalQuestionSpec, CodingLanguage } from "./types";

export interface BenchmarkQuestionBundle {
  spec: CanonicalQuestionSpec;
  samples: { input: string; expectedOutput: string; explanation: string }[];
  hidden: { category: string; input: string; expectedOutput: string; weight: number }[];
  solutions: Record<CodingLanguage, string>;
}

export const BENCHMARK_QUESTIONS: BenchmarkQuestionBundle[] = [
  // 1. Two Sum
  {
    spec: {
      id: "bench-two-sum",
      title: "Two Sum",
      difficulty: "Easy",
      category: "Arrays & Hashing",
      description:
        "Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target. You may assume each input has exactly one solution.",
      constraints: "2 <= nums.length <= 10^4\n-10^9 <= nums[i] <= 10^9",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "twoSum",
      parameters: [
        { name: "nums", type: "int[]" },
        { name: "target", type: "int" },
      ],
      returnType: "int[]",
      dataStructures: [],
      comparisonMode: "ARRAY_UNORDERED",
      diagramConfig: { type: "none" },
    },
    samples: [
      { input: '{"nums":[2,7,11,15],"target":9}', expectedOutput: "[0,1]", explanation: "nums[0] + nums[1] == 9" },
      { input: '{"nums":[3,2,4],"target":6}', expectedOutput: "[1,2]", explanation: "nums[1] + nums[2] == 6" },
    ],
    hidden: [
      { category: "normal", input: '{"nums":[1,5,3,8],"target":9}', expectedOutput: "[0,3]", weight: 1 },
      { category: "min_boundary", input: '{"nums":[3,3],"target":6}', expectedOutput: "[0,1]", weight: 1 },
      { category: "max_boundary", input: '{"nums":[1000000,500,1000000],"target":2000000}', expectedOutput: "[0,2]", weight: 2 },
      { category: "edge_case", input: '{"nums":[-3,4,3,90],"target":0}', expectedOutput: "[0,2]", weight: 1 },
      { category: "special_case", input: '{"nums":[0,4,3,0],"target":0}', expectedOutput: "[0,3]", weight: 1 },
      { category: "performance", input: '{"nums":[1,2,3,4,5,6,7,8,9,10,11,12],"target":23}', expectedOutput: "[10,11]", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def twoSum(self, nums: List[int], target: int) -> List[int]:\n        seen = {}\n        for i, x in enumerate(nums):\n            if target - x in seen:\n                return [seen[target - x], i]\n            seen[x] = i\n        return []`,
      cpp: `class Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        unordered_map<int, int> seen;\n        for (int i = 0; i < (int)nums.size(); i++) {\n            int need = target - nums[i];\n            if (seen.count(need)) return {seen[need], i};\n            seen[nums[i]] = i;\n        }\n        return {};\n    }\n};`,
      java: `class Solution {\n    public int[] twoSum(int[] nums, int target) {\n        Map<Integer, Integer> map = new HashMap<>();\n        for (int i = 0; i < nums.length; i++) {\n            int need = target - nums[i];\n            if (map.containsKey(need)) return new int[]{map.get(need), i};\n            map.put(nums[i], i);\n        }\n        return new int[0];\n    }\n}`,
      c: `int* twoSum(int* nums, int numsSize, int target, int* returnSize) {\n    int* res = (int*)malloc(sizeof(int) * 2);\n    for (int i = 0; i < numsSize; i++) {\n        for (int j = i + 1; j < numsSize; j++) {\n            if (nums[i] + nums[j] == target) {\n                res[0] = i; res[1] = j; *returnSize = 2; return res;\n            }\n        }\n    }\n    *returnSize = 0; return res;\n}`,
    },
  },

  // 2. Reverse Linked List
  {
    spec: {
      id: "bench-reverse-list",
      title: "Reverse Linked List",
      difficulty: "Easy",
      category: "Linked Lists",
      description: "Given the head of a singly linked list, reverse the list, and return the reversed list.",
      constraints: "0 <= Number of nodes <= 5000\n-5000 <= Node.val <= 5000",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "reverseList",
      parameters: [{ name: "head", type: "ListNode" }],
      returnType: "ListNode",
      dataStructures: ["ListNode"],
      comparisonMode: "LINKED_LIST",
      diagramConfig: { type: "linked_list", primaryParam: "head" },
    },
    samples: [
      { input: '{"head":[1,2,3,4,5]}', expectedOutput: "[5,4,3,2,1]", explanation: "Reversed singly linked list." },
      { input: '{"head":[1,2]}', expectedOutput: "[2,1]", explanation: "Two-node list reversed." },
    ],
    hidden: [
      { category: "normal", input: '{"head":[10,20,30,40]}', expectedOutput: "[40,30,20,10]", weight: 1 },
      { category: "min_boundary", input: '{"head":[]}', expectedOutput: "[]", weight: 1 },
      { category: "max_boundary", input: '{"head":[5000,-5000,0]}', expectedOutput: "[0,-5000,5000]", weight: 2 },
      { category: "edge_case", input: '{"head":[42]}', expectedOutput: "[42]", weight: 1 },
      { category: "special_case", input: '{"head":[1,1,1,1]}', expectedOutput: "[1,1,1,1]", weight: 1 },
      { category: "performance", input: '{"head":[1,2,3,4,5,6,7,8,9,10]}', expectedOutput: "[10,9,8,7,6,5,4,3,2,1]", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def reverseList(self, head: Optional[ListNode]) -> Optional[ListNode]:\n        prev, cur = None, head\n        while cur:\n            nxt = cur.next\n            cur.next = prev\n            prev = cur\n            cur = nxt\n        return prev`,
      cpp: `class Solution {\npublic:\n    ListNode* reverseList(ListNode* head) {\n        ListNode* prev = nullptr;\n        while (head) {\n            ListNode* nxt = head->next;\n            head->next = prev;\n            prev = head;\n            head = nxt;\n        }\n        return prev;\n    }\n};`,
      java: `class Solution {\n    public ListNode reverseList(ListNode head) {\n        ListNode prev = null;\n        while (head != null) {\n            ListNode nxt = head.next;\n            head.next = prev;\n            prev = head;\n            head = nxt;\n        }\n        return prev;\n    }\n}`,
      c: `struct ListNode* reverseList(struct ListNode* head) {\n    struct ListNode* prev = NULL;\n    while (head) {\n        struct ListNode* nxt = head->next;\n        head->next = prev;\n        prev = head;\n        head = nxt;\n    }\n    return prev;\n}`,
    },
  },

  // 3. Linked List Cycle
  {
    spec: {
      id: "bench-list-cycle",
      title: "Linked List Cycle",
      difficulty: "Easy",
      category: "Linked Lists",
      description: "Given head, the head of a linked list, determine if the linked list has a cycle in it.",
      constraints: "0 <= Number of nodes <= 10^4\n-10^5 <= Node.val <= 10^5",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "hasCycle",
      parameters: [{ name: "head", type: "ListNodeCycle" }],
      returnType: "boolean",
      dataStructures: ["ListNode"],
      comparisonMode: "EXACT_BOOL",
      diagramConfig: { type: "linked_list", primaryParam: "head" },
    },
    samples: [
      { input: '{"head":[3,2,0,-4],"pos":1}', expectedOutput: "true", explanation: "Tail connects to node at index 1." },
      { input: '{"head":[1,2],"pos":-1}', expectedOutput: "false", explanation: "No cycle in the linked list." },
    ],
    hidden: [
      { category: "normal", input: '{"head":[1,2,3,4],"pos":0}', expectedOutput: "true", weight: 1 },
      { category: "min_boundary", input: '{"head":[],"pos":-1}', expectedOutput: "false", weight: 1 },
      { category: "max_boundary", input: '{"head":[1,2,3,4,5,6],"pos":5}', expectedOutput: "true", weight: 2 },
      { category: "edge_case", input: '{"head":[1],"pos":-1}', expectedOutput: "false", weight: 1 },
      { category: "special_case", input: '{"head":[1],"pos":0}', expectedOutput: "true", weight: 1 },
      { category: "performance", input: '{"head":[1,2,3,4,5,6,7,8],"pos":-1}', expectedOutput: "false", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def hasCycle(self, head: Optional[ListNode]) -> bool:\n        slow = fast = head\n        while fast and fast.next:\n            slow = slow.next\n            fast = fast.next.next\n            if slow is fast:\n                return True\n        return False`,
      cpp: `class Solution {\npublic:\n    bool hasCycle(ListNode *head) {\n        ListNode *slow = head, *fast = head;\n        while (fast && fast->next) {\n            slow = slow->next;\n            fast = fast->next->next;\n            if (slow == fast) return true;\n        }\n        return false;\n    }\n};`,
      java: `class Solution {\n    public boolean hasCycle(ListNode head) {\n        ListNode slow = head, fast = head;\n        while (fast != null && fast.next != null) {\n            slow = slow.next;\n            fast = fast.next.next;\n            if (slow == fast) return true;\n        }\n        return false;\n    }\n}`,
      c: `bool hasCycle(struct ListNode *head) {\n    struct ListNode *slow = head, *fast = head;\n    while (fast && fast->next) {\n        slow = slow->next;\n        fast = fast->next->next;\n        if (slow == fast) return true;\n    }\n    return false;\n}`,
    },
  },

  // 4. Maximum Depth of Binary Tree
  {
    spec: {
      id: "bench-max-depth",
      title: "Maximum Depth of Binary Tree",
      difficulty: "Easy",
      category: "Binary Trees",
      description: "Given the root of a binary tree, return its maximum depth (the number of nodes along the longest path from root down to the farthest leaf node).",
      constraints: "0 <= Number of nodes <= 10^4\n-100 <= Node.val <= 100",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "maxDepth",
      parameters: [{ name: "root", type: "TreeNode" }],
      returnType: "int",
      dataStructures: ["TreeNode"],
      comparisonMode: "EXACT_INT",
      diagramConfig: { type: "binary_tree", primaryParam: "root" },
    },
    samples: [
      { input: '{"root":[3,9,20,null,null,15,7]}', expectedOutput: "3", explanation: "Longest path is 3 -> 20 -> 15 (or 7)." },
      { input: '{"root":[1,null,2]}', expectedOutput: "2", explanation: "Depth is 2." },
    ],
    hidden: [
      { category: "normal", input: '{"root":[1,2,3,4,5]}', expectedOutput: "3", weight: 1 },
      { category: "min_boundary", input: '{"root":[]}', expectedOutput: "0", weight: 1 },
      { category: "max_boundary", input: '{"root":[1,2,null,3,null,4,null,5]}', expectedOutput: "5", weight: 2 },
      { category: "edge_case", input: '{"root":[10]}', expectedOutput: "1", weight: 1 },
      { category: "special_case", input: '{"root":[1,null,2,null,3,null,4]}', expectedOutput: "4", weight: 1 },
      { category: "performance", input: '{"root":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]}', expectedOutput: "4", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def maxDepth(self, root: Optional[TreeNode]) -> int:\n        if not root:\n            return 0\n        return 1 + max(self.maxDepth(root.left), self.maxDepth(root.right))`,
      cpp: `class Solution {\npublic:\n    int maxDepth(TreeNode* root) {\n        if (!root) return 0;\n        return 1 + max(maxDepth(root->left), maxDepth(root->right));\n    }\n};`,
      java: `class Solution {\n    public int maxDepth(TreeNode root) {\n        if (root == null) return 0;\n        return 1 + Math.max(maxDepth(root.left), maxDepth(root.right));\n    }\n}`,
      c: `int maxDepth(struct TreeNode* root) {\n    if (!root) return 0;\n    int l = maxDepth(root->left);\n    int r = maxDepth(root->right);\n    return 1 + (l > r ? l : r);\n}`,
    },
  },

  // 5. Binary Tree Level Order Traversal
  {
    spec: {
      id: "bench-level-order",
      title: "Binary Tree Level Order Traversal",
      difficulty: "Medium",
      category: "Binary Trees",
      description: "Given the root of a binary tree, return the level order traversal of its nodes' values (from left to right, level by level).",
      constraints: "0 <= Number of nodes <= 2000",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "levelOrder",
      parameters: [{ name: "root", type: "TreeNode" }],
      returnType: "int[][]",
      dataStructures: ["TreeNode"],
      comparisonMode: "MATRIX_EXACT",
      diagramConfig: { type: "binary_tree", primaryParam: "root" },
    },
    samples: [
      { input: '{"root":[3,9,20,null,null,15,7]}', expectedOutput: "[[3],[9,20],[15,7]]", explanation: "3 levels from top to bottom." },
      { input: '{"root":[1]}', expectedOutput: "[[1]]", explanation: "Single root node." },
    ],
    hidden: [
      { category: "normal", input: '{"root":[1,2,3,4,5,6,7]}', expectedOutput: "[[1],[2,3],[4,5,6,7]]", weight: 1 },
      { category: "min_boundary", input: '{"root":[]}', expectedOutput: "[]", weight: 1 },
      { category: "max_boundary", input: '{"root":[1,2,null,3,null,4]}', expectedOutput: "[[1],[2],[3],[4]]", weight: 2 },
      { category: "edge_case", input: '{"root":[1,null,2,null,3]}', expectedOutput: "[[1],[2],[3]]", weight: 1 },
      { category: "special_case", input: '{"root":[-1,-2,-3]}', expectedOutput: "[[-1],[-2,-3]]", weight: 1 },
      { category: "performance", input: '{"root":[1,2,3,null,4,null,5]}', expectedOutput: "[[1],[2,3],[4,5]]", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def levelOrder(self, root: Optional[TreeNode]) -> List[List[int]]:\n        if not root:\n            return []\n        res, q = [], collections.deque([root])\n        while q:\n            lvl = []\n            for _ in range(len(q)):\n                n = q.popleft()\n                lvl.append(n.val)\n                if n.left: q.append(n.left)\n                if n.right: q.append(n.right)\n            res.append(lvl)\n        return res`,
      cpp: `class Solution {\npublic:\n    vector<vector<int>> levelOrder(TreeNode* root) {\n        vector<vector<int>> res;\n        if (!root) return res;\n        queue<TreeNode*> q; q.push(root);\n        while (!q.empty()) {\n            int sz = q.size(); vector<int> lvl;\n            while (sz--) {\n                auto* n = q.front(); q.pop();\n                lvl.push_back(n->val);\n                if (n->left) q.push(n->left);\n                if (n->right) q.push(n->right);\n            }\n            res.push_back(lvl);\n        }\n        return res;\n    }\n};`,
      java: `class Solution {\n    public List<List<Integer>> levelOrder(TreeNode root) {\n        List<List<Integer>> res = new ArrayList<>();\n        if (root == null) return res;\n        Queue<TreeNode> q = new ArrayDeque<>(); q.add(root);\n        while (!q.isEmpty()) {\n            int sz = q.size(); List<Integer> lvl = new ArrayList<>();\n            for (int i = 0; i < sz; i++) {\n                TreeNode n = q.poll(); lvl.add(n.val);\n                if (n.left != null) q.add(n.left);\n                if (n.right != null) q.add(n.right);\n            }\n            res.add(lvl);\n        }\n        return res;\n    }\n}`,
      c: `int** levelOrder(struct TreeNode* root, int* returnSize, int** returnColumnSizes) {\n    *returnSize = 0; *returnColumnSizes = NULL;\n    if (!root) return NULL;\n    int** res = (int**)malloc(sizeof(int*) * 2000);\n    *returnColumnSizes = (int*)malloc(sizeof(int) * 2000);\n    struct TreeNode* q[2005]; int head = 0, tail = 0;\n    q[tail++] = root;\n    while (head < tail) {\n        int cnt = tail - head;\n        res[*returnSize] = (int*)malloc(sizeof(int) * cnt);\n        (*returnColumnSizes)[*returnSize] = cnt;\n        for (int i = 0; i < cnt; i++) {\n            struct TreeNode* n = q[head++];\n            res[*returnSize][i] = n->val;\n            if (n->left) q[tail++] = n->left;\n            if (n->right) q[tail++] = n->right;\n        }\n        (*returnSize)++;\n    }\n    return res;\n}`,
    },
  },

  // 6. Validate Binary Search Tree
  {
    spec: {
      id: "bench-validate-bst",
      title: "Validate Binary Search Tree",
      difficulty: "Medium",
      category: "Binary Search Trees",
      description: "Given the root of a binary tree, determine if it is a valid binary search tree (BST).",
      constraints: "1 <= Number of nodes <= 10^4\n-2^31 <= Node.val <= 2^31 - 1",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "isValidBST",
      parameters: [{ name: "root", type: "TreeNode" }],
      returnType: "boolean",
      dataStructures: ["TreeNode"],
      comparisonMode: "EXACT_BOOL",
      diagramConfig: { type: "bst", primaryParam: "root" },
    },
    samples: [
      { input: '{"root":[2,1,3]}', expectedOutput: "true", explanation: "Left 1 < 2 < Right 3." },
      { input: '{"root":[5,1,4,null,null,3,6]}', expectedOutput: "false", explanation: "Right child value is 4 < 5." },
    ],
    hidden: [
      { category: "normal", input: '{"root":[10,5,15,null,null,12,20]}', expectedOutput: "true", weight: 1 },
      { category: "min_boundary", input: '{"root":[1]}', expectedOutput: "true", weight: 1 },
      { category: "max_boundary", input: '{"root":[2147483647]}', expectedOutput: "true", weight: 2 },
      { category: "edge_case", input: '{"root":[2,2,2]}', expectedOutput: "false", weight: 1 },
      { category: "special_case", input: '{"root":[5,4,6,null,null,3,7]}', expectedOutput: "false", weight: 2 },
      { category: "performance", input: '{"root":[8,4,12,2,6,10,14]}', expectedOutput: "true", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def isValidBST(self, root: Optional[TreeNode]) -> bool:\n        def ok(n, lo, hi):\n            if not n: return True\n            if not (lo < n.val < hi): return False\n            return ok(n.left, lo, n.val) and ok(n.right, n.val, hi)\n        return ok(root, float("-inf"), float("inf"))`,
      cpp: `class Solution {\npublic:\n    bool ok(TreeNode* n, long long lo, long long hi) {\n        if (!n) return true;\n        if (n->val <= lo || n->val >= hi) return false;\n        return ok(n->left, lo, n->val) && ok(n->right, n->val, hi);\n    }\n    bool isValidBST(TreeNode* root) {\n        return ok(root, LLONG_MIN, LLONG_MAX);\n    }\n};`,
      java: `class Solution {\n    boolean ok(TreeNode n, long lo, long hi) {\n        if (n == null) return true;\n        if (n.val <= lo || n.val >= hi) return false;\n        return ok(n.left, lo, n.val) && ok(n.right, n.val, hi);\n    }\n    public boolean isValidBST(TreeNode root) {\n        return ok(root, Long.MIN_VALUE, Long.MAX_VALUE);\n    }\n}`,
      c: `#include <limits.h>\nbool _ok(struct TreeNode* n, long long lo, long long hi) {\n    if (!n) return true;\n    if ((long long)n->val <= lo || (long long)n->val >= hi) return false;\n    return _ok(n->left, lo, n->val) && _ok(n->right, n->val, hi);\n}\nbool isValidBST(struct TreeNode* root) {\n    return _ok(root, LLONG_MIN, LLONG_MAX);\n}`,
    },
  },

  // 7. Graph Traversal (BFS)
  {
    spec: {
      id: "bench-graph-bfs",
      title: "Graph BFS Traversal",
      difficulty: "Easy",
      category: "Graphs",
      description: "Given n vertices (0 to n-1) and undirected edges, return the Breadth-First Search traversal starting from vertex 0 (visiting neighbors in ascending order).",
      constraints: "1 <= n <= 1000\n0 <= edges.length <= 5000",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "bfsTraversal",
      parameters: [
        { name: "n", type: "int" },
        { name: "edges", type: "GraphAdj" },
      ],
      returnType: "int[]",
      dataStructures: ["Graph"],
      comparisonMode: "ARRAY_EXACT",
      diagramConfig: { type: "undirected_graph", primaryParam: "edges", directed: false, weighted: false },
    },
    samples: [
      { input: '{"n":4,"edges":[[0,1],[0,2],[1,3]]}', expectedOutput: "[0,1,2,3]", explanation: "BFS from 0 visits 1, 2, then 3." },
      { input: '{"n":3,"edges":[[0,2],[2,1]]}', expectedOutput: "[0,2,1]", explanation: "Visits 0 -> 2 -> 1." },
    ],
    hidden: [
      { category: "normal", input: '{"n":5,"edges":[[0,1],[0,4],[1,2],[1,3]]}', expectedOutput: "[0,1,4,2,3]", weight: 1 },
      { category: "min_boundary", input: '{"n":1,"edges":[]}', expectedOutput: "[0]", weight: 1 },
      { category: "max_boundary", input: '{"n":6,"edges":[[0,1],[1,2],[2,3],[3,4],[4,5]]}', expectedOutput: "[0,1,2,3,4,5]", weight: 2 },
      { category: "edge_case", input: '{"n":4,"edges":[[0,1],[2,3]]}', expectedOutput: "[0,1]", weight: 1 },
      { category: "special_case", input: '{"n":4,"edges":[[0,3],[0,1],[1,2],[2,3]]}', expectedOutput: "[0,1,3,2]", weight: 2 },
      { category: "performance", input: '{"n":5,"edges":[[0,4],[0,3],[0,2],[0,1]]}', expectedOutput: "[0,1,2,3,4]", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def bfsTraversal(self, n: int, edges: List[List[int]]) -> List[int]:\n        adj = [[] for _ in range(n)]\n        for u, v in edges:\n            adj[u].append(v); adj[v].append(u)\n        for a in adj: a.sort()\n        vis = [False] * n; vis[0] = True\n        q = collections.deque([0]); res = []\n        while q:\n            u = q.popleft(); res.append(u)\n            for v in adj[u]:\n                if not vis[v]:\n                    vis[v] = True; q.append(v)\n        return res`,
      cpp: `class Solution {\npublic:\n    vector<int> bfsTraversal(int n, vector<vector<int>>& edges) {\n        vector<vector<int>> adj(n);\n        for (auto& e : edges) { adj[e[0]].push_back(e[1]); adj[e[1]].push_back(e[0]); }\n        for (auto& a : adj) sort(a.begin(), a.end());\n        vector<bool> vis(n, false); vis[0] = true;\n        queue<int> q; q.push(0); vector<int> res;\n        while (!q.empty()) {\n            int u = q.front(); q.pop(); res.push_back(u);\n            for (int v : adj[u]) if (!vis[v]) { vis[v] = true; q.push(v); }\n        }\n        return res;\n    }\n};`,
      java: `class Solution {\n    public int[] bfsTraversal(int n, int[][] edges) {\n        List<List<Integer>> adj = new ArrayList<>();\n        for (int i = 0; i < n; i++) adj.add(new ArrayList<>());\n        for (int[] e : edges) { adj.get(e[0]).add(e[1]); adj.get(e[1]).add(e[0]); }\n        for (List<Integer> a : adj) Collections.sort(a);\n        boolean[] vis = new boolean[n]; vis[0] = true;\n        Queue<Integer> q = new ArrayDeque<>(); q.add(0);\n        List<Integer> res = new ArrayList<>();\n        while (!q.isEmpty()) {\n            int u = q.poll(); res.add(u);\n            for (int v : adj.get(u)) if (!vis[v]) { vis[v] = true; q.add(v); }\n        }\n        return res.stream().mapToInt(Integer::intValue).toArray();\n    }\n}`,
      c: `int* bfsTraversal(int n, int** edges, int edgesSize, int* edgesColSize, int* returnSize) {\n    int* res = (int*)malloc(sizeof(int) * n);\n    bool* vis = (bool*)calloc(n, sizeof(bool));\n    int* q = (int*)malloc(sizeof(int) * n);\n    int head = 0, tail = 0;\n    vis[0] = true; q[tail++] = 0;\n    *returnSize = 0;\n    while (head < tail) {\n        int u = q[head++];\n        res[(*returnSize)++] = u;\n        int* nbrs = (int*)malloc(sizeof(int) * (edgesSize * 2 + 1)); int nc = 0;\n        for (int i = 0; i < edgesSize; i++) {\n            if (edges[i][0] == u) nbrs[nc++] = edges[i][1];\n            else if (edges[i][1] == u) nbrs[nc++] = edges[i][0];\n        }\n        for (int i = 0; i < nc; i++) for (int j = i + 1; j < nc; j++) if (nbrs[i] > nbrs[j]) { int t = nbrs[i]; nbrs[i] = nbrs[j]; nbrs[j] = t; }\n        for (int i = 0; i < nc; i++) if (!vis[nbrs[i]]) { vis[nbrs[i]] = true; q[tail++] = nbrs[i]; }\n        free(nbrs);\n    }\n    free(vis); free(q);\n    return res;\n}`,
    },
  },

  // 8. Number of Islands
  {
    spec: {
      id: "bench-num-islands",
      title: "Number of Islands",
      difficulty: "Medium",
      category: "Matrix & Graphs",
      description: "Given an m x n 2D binary grid which represents a map of '1's (land) and '0's (water), return the number of islands.",
      constraints: "1 <= m, n <= 300\ngrid[i][j] is '0' or '1'.",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "numIslands",
      parameters: [{ name: "grid", type: "char[][]" }],
      returnType: "int",
      dataStructures: ["Matrix"],
      comparisonMode: "EXACT_INT",
      diagramConfig: { type: "matrix", primaryParam: "grid" },
    },
    samples: [
      { input: '{"grid":[["1","1","1","1","0"],["1","1","0","1","0"],["1","1","0","0","0"],["0","0","0","0","0"]]}', expectedOutput: "1", explanation: "One connected landmass." },
      { input: '{"grid":[["1","1","0","0","0"],["1","1","0","0","0"],["0","0","1","0","0"],["0","0","0","1","1"]]}', expectedOutput: "3", explanation: "Three separate islands." },
    ],
    hidden: [
      { category: "normal", input: '{"grid":[["1","0","1"],["0","1","0"],["1","0","1"]]}', expectedOutput: "5", weight: 1 },
      { category: "min_boundary", input: '{"grid":[["0"]]}', expectedOutput: "0", weight: 1 },
      { category: "max_boundary", input: '{"grid":[["1"]]}', expectedOutput: "1", weight: 1 },
      { category: "edge_case", input: '{"grid":[["0","0"],["0","0"]]}', expectedOutput: "0", weight: 1 },
      { category: "special_case", input: '{"grid":[["1","1","1"],["0","1","0"],["1","1","1"]]}', expectedOutput: "1", weight: 2 },
      { category: "performance", input: '{"grid":[["1","0","1","0","1"],["1","0","1","0","1"]]}', expectedOutput: "3", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def numIslands(self, grid: List[List[str]]) -> int:\n        m, n = len(grid), len(grid[0])\n        def dfs(r, c):\n            if r < 0 or r >= m or c < 0 or c >= n or grid[r][c] != "1": return\n            grid[r][c] = "0"\n            dfs(r+1, c); dfs(r-1, c); dfs(r, c+1); dfs(r, c-1)\n        ans = 0\n        for r in range(m):\n            for c in range(n):\n                if grid[r][c] == "1": ans += 1; dfs(r, c)\n        return ans`,
      cpp: `class Solution {\npublic:\n    void dfs(vector<vector<char>>& g, int r, int c) {\n        if (r < 0 || r >= (int)g.size() || c < 0 || c >= (int)g[0].size() || g[r][c] != '1') return;\n        g[r][c] = '0';\n        dfs(g, r+1, c); dfs(g, r-1, c); dfs(g, r, c+1); dfs(g, r, c-1);\n    }\n    int numIslands(vector<vector<char>>& grid) {\n        int ans = 0;\n        for (int r = 0; r < (int)grid.size(); r++)\n            for (int c = 0; c < (int)grid[0].size(); c++)\n                if (grid[r][c] == '1') { ans++; dfs(grid, r, c); }\n        return ans;\n    }\n};`,
      java: `class Solution {\n    void dfs(char[][] g, int r, int c) {\n        if (r < 0 || r >= g.length || c < 0 || c >= g[0].length || g[r][c] != '1') return;\n        g[r][c] = '0';\n        dfs(g, r+1, c); dfs(g, r-1, c); dfs(g, r, c+1); dfs(g, r, c-1);\n    }\n    public int numIslands(char[][] grid) {\n        int ans = 0;\n        for (int r = 0; r < grid.length; r++)\n            for (int c = 0; c < grid[0].length; c++)\n                if (grid[r][c] == '1') { ans++; dfs(grid, r, c); }\n        return ans;\n    }\n}`,
      c: `void _dfs_isl(char** g, int m, int n, int r, int c) {\n    if (r < 0 || r >= m || c < 0 || c >= n || g[r][c] != '1') return;\n    g[r][c] = '0';\n    _dfs_isl(g, m, n, r+1, c); _dfs_isl(g, m, n, r-1, c);\n    _dfs_isl(g, m, n, r, c+1); _dfs_isl(g, m, n, r, c-1);\n}\nint numIslands(char** grid, int gridSize, int* gridColSize) {\n    int ans = 0;\n    for (int r = 0; r < gridSize; r++)\n        for (int c = 0; c < gridColSize[r]; c++)\n            if (grid[r][c] == '1') { ans++; _dfs_isl(grid, gridSize, gridColSize[r], r, c); }\n    return ans;\n}`,
    },
  },

  // 9. Shortest Path in Weighted Graph
  {
    spec: {
      id: "bench-shortest-path",
      title: "Shortest Path in Weighted Graph",
      difficulty: "Medium",
      category: "Weighted Graphs",
      description: "Given n nodes (0 to n-1), directed weighted edges [u, v, w] (w >= 0), source src and destination dst, return the minimum cost from src to dst, or -1 if unreachable.",
      constraints: "1 <= n <= 1000\n0 <= w <= 10^4",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "shortestPath",
      parameters: [
        { name: "n", type: "int" },
        { name: "edges", type: "WeightedEdges" },
        { name: "src", type: "int" },
        { name: "dst", type: "int" },
      ],
      returnType: "int",
      dataStructures: ["Graph"],
      comparisonMode: "EXACT_INT",
      diagramConfig: { type: "weighted_graph", primaryParam: "edges", directed: true, weighted: true },
    },
    samples: [
      { input: '{"n":4,"edges":[[0,1,4],[0,2,1],[2,1,2],[1,3,1],[2,3,5]],"src":0,"dst":3}', expectedOutput: "4", explanation: "0 -> 2 -> 1 -> 3 has cost 1 + 2 + 1 = 4." },
      { input: '{"n":3,"edges":[[0,1,5]],"src":0,"dst":2}', expectedOutput: "-1", explanation: "Node 2 is unreachable." },
    ],
    hidden: [
      { category: "normal", input: '{"n":3,"edges":[[0,1,2],[1,2,3],[0,2,10]],"src":0,"dst":2}', expectedOutput: "5", weight: 1 },
      { category: "min_boundary", input: '{"n":1,"edges":[],"src":0,"dst":0}', expectedOutput: "0", weight: 1 },
      { category: "max_boundary", input: '{"n":4,"edges":[[0,1,10000],[1,2,10000],[2,3,10000]],"src":0,"dst":3}', expectedOutput: "30000", weight: 2 },
      { category: "edge_case", input: '{"n":3,"edges":[[1,0,2]],"src":0,"dst":1}', expectedOutput: "-1", weight: 1 },
      { category: "special_case", input: '{"n":3,"edges":[[0,1,0],[1,2,0]],"src":0,"dst":2}', expectedOutput: "0", weight: 2 },
      { category: "performance", input: '{"n":5,"edges":[[0,1,1],[1,2,1],[2,3,1],[3,4,1],[0,4,10]],"src":0,"dst":4}', expectedOutput: "4", weight: 2 },
    ],
    solutions: {
      python: `import heapq\nclass Solution:\n    def shortestPath(self, n: int, edges: List[List[int]], src: int, dst: int) -> int:\n        adj = [[] for _ in range(n)]\n        for u, v, w in edges: adj[u].append((v, w))\n        dist = [10**18] * n; dist[src] = 0\n        pq = [(0, src)]\n        while pq:\n            d, u = heapq.heappop(pq)\n            if d > dist[u]: continue\n            if u == dst: return d\n            for v, w in adj[u]:\n                if d + w < dist[v]:\n                    dist[v] = d + w; heapq.heappush(pq, (dist[v], v))\n        return -1`,
      cpp: `class Solution {\npublic:\n    int shortestPath(int n, vector<vector<int>>& edges, int src, int dst) {\n        vector<vector<pair<int,int>>> adj(n);\n        for (auto& e : edges) adj[e[0]].push_back({e[1], e[2]});\n        vector<long long> dist(n, 1e18); dist[src] = 0;\n        priority_queue<pair<long long,int>, vector<pair<long long,int>>, greater<>> pq;\n        pq.push({0, src});\n        while (!pq.empty()) {\n            auto [d, u] = pq.top(); pq.pop();\n            if (d > dist[u]) continue;\n            if (u == dst) return (int)d;\n            for (auto [v, w] : adj[u]) if (d + w < dist[v]) { dist[v] = d + w; pq.push({dist[v], v}); }\n        }\n        return -1;\n    }\n};`,
      java: `class Solution {\n    public int shortestPath(int n, int[][] edges, int src, int dst) {\n        List<List<int[]>> adj = new ArrayList<>();\n        for (int i = 0; i < n; i++) adj.add(new ArrayList<>());\n        for (int[] e : edges) adj.get(e[0]).add(new int[]{e[1], e[2]});\n        int[] dist = new int[n]; Arrays.fill(dist, Integer.MAX_VALUE); dist[src] = 0;\n        PriorityQueue<int[]> pq = new PriorityQueue<>(Comparator.comparingInt(a -> a[0]));\n        pq.add(new int[]{0, src});\n        while (!pq.isEmpty()) {\n            int[] cur = pq.poll(); int d = cur[0], u = cur[1];\n            if (d > dist[u]) continue;\n            if (u == dst) return d;\n            for (int[] nx : adj.get(u)) if (d + nx[1] < dist[nx[0]]) {\n                dist[nx[0]] = d + nx[1]; pq.add(new int[]{dist[nx[0]], nx[0]});\n            }\n        }\n        return -1;\n    }\n}`,
      c: `int shortestPath(int n, int** edges, int edgesSize, int* edgesColSize, int src, int dst) {\n    long long* dist = (long long*)malloc(sizeof(long long) * n);\n    bool* vis = (bool*)calloc(n, sizeof(bool));\n    for (int i = 0; i < n; i++) dist[i] = 1000000000000LL;\n    dist[src] = 0;\n    for (int step = 0; step < n; step++) {\n        int u = -1;\n        for (int i = 0; i < n; i++) if (!vis[i] && (u == -1 || dist[i] < dist[u])) u = i;\n        if (u == -1 || dist[u] >= 1000000000000LL) break;\n        vis[u] = true;\n        for (int i = 0; i < edgesSize; i++) {\n            if (edges[i][0] == u && dist[u] + edges[i][2] < dist[edges[i][1]])\n                dist[edges[i][1]] = dist[u] + edges[i][2];\n        }\n    }\n    int ans = dist[dst] >= 1000000000000LL ? -1 : (int)dist[dst];\n    free(dist); free(vis);\n    return ans;\n}`,
    },
  },

  // 10. Rotate Image (In-Place Matrix Processing)
  {
    spec: {
      id: "bench-rotate-image",
      title: "Rotate Matrix 90 Degrees",
      difficulty: "Medium",
      category: "Matrix Processing",
      description: "Given an n x n 2D matrix, rotate the matrix by 90 degrees clockwise in-place.",
      constraints: "1 <= n <= 20\n-1000 <= matrix[i][j] <= 1000",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "rotate",
      parameters: [{ name: "matrix", type: "int[][]", mutable: true }],
      returnType: "void",
      dataStructures: ["Matrix"],
      comparisonMode: "IN_PLACE_ARRAY",
      diagramConfig: { type: "matrix", primaryParam: "matrix" },
    },
    samples: [
      { input: '{"matrix":[[1,2,3],[4,5,6],[7,8,9]]}', expectedOutput: "[[7,4,1],[8,5,2],[9,6,3]]", explanation: "Rotated 90 degrees clockwise." },
      { input: '{"matrix":[[1,2],[3,4]]}', expectedOutput: "[[3,1],[4,2]]", explanation: "2x2 clockwise rotation." },
    ],
    hidden: [
      { category: "normal", input: '{"matrix":[[5,1,9,11],[2,4,8,10],[13,3,6,7],[15,14,12,16]]}', expectedOutput: "[[15,13,2,5],[14,3,4,1],[12,6,8,9],[16,7,10,11]]", weight: 2 },
      { category: "min_boundary", input: '{"matrix":[[42]]}', expectedOutput: "[[42]]", weight: 1 },
      { category: "max_boundary", input: '{"matrix":[[1000,-1000],[0,999]]}', expectedOutput: "[[0,1000],[999,-1000]]", weight: 1 },
      { category: "edge_case", input: '{"matrix":[[-1,-2],[-3,-4]]}', expectedOutput: "[[-3,-1],[-4,-2]]", weight: 1 },
      { category: "special_case", input: '{"matrix":[[1,1],[1,1]]}', expectedOutput: "[[1,1],[1,1]]", weight: 1 },
      { category: "performance", input: '{"matrix":[[1,2,3],[4,5,6],[7,8,9]]}', expectedOutput: "[[7,4,1],[8,5,2],[9,6,3]]", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def rotate(self, matrix: List[List[int]]) -> None:\n        n = len(matrix)\n        for i in range(n):\n            for j in range(i + 1, n):\n                matrix[i][j], matrix[j][i] = matrix[j][i], matrix[i][j]\n        for row in matrix:\n            row.reverse()`,
      cpp: `class Solution {\npublic:\n    void rotate(vector<vector<int>>& matrix) {\n        int n = matrix.size();\n        for (int i = 0; i < n; i++)\n            for (int j = i + 1; j < n; j++)\n                swap(matrix[i][j], matrix[j][i]);\n        for (auto& r : matrix) reverse(r.begin(), r.end());\n    }\n};`,
      java: `class Solution {\n    public void rotate(int[][] matrix) {\n        int n = matrix.length;\n        for (int i = 0; i < n; i++)\n            for (int j = i + 1; j < n; j++) {\n                int t = matrix[i][j]; matrix[i][j] = matrix[j][i]; matrix[j][i] = t;\n            }\n        for (int i = 0; i < n; i++) {\n            for (int l = 0, r = n - 1; l < r; l++, r--) {\n                int t = matrix[i][l]; matrix[i][l] = matrix[i][r]; matrix[i][r] = t;\n            }\n        }\n    }\n}`,
      c: `void rotate(int** matrix, int matrixSize, int* matrixColSize) {\n    int n = matrixSize;\n    for (int i = 0; i < n; i++)\n        for (int j = i + 1; j < n; j++) {\n            int t = matrix[i][j]; matrix[i][j] = matrix[j][i]; matrix[j][i] = t;\n        }\n    for (int i = 0; i < n; i++)\n        for (int l = 0, r = n - 1; l < r; l++, r--) {\n            int t = matrix[i][l]; matrix[i][l] = matrix[i][r]; matrix[i][r] = t;\n        }\n}`,
    },
  },

  // 11. Climbing Stairs (Dynamic Programming)
  {
    spec: {
      id: "bench-climb-stairs",
      title: "Climbing Stairs",
      difficulty: "Easy",
      category: "Dynamic Programming",
      description: "You are climbing a staircase. It takes n steps to reach the top. Each time you can either climb 1 or 2 steps. In how many distinct ways can you climb to the top?",
      constraints: "1 <= n <= 45",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "climbStairs",
      parameters: [{ name: "n", type: "int" }],
      returnType: "int",
      dataStructures: [],
      comparisonMode: "EXACT_INT",
      diagramConfig: { type: "none" },
    },
    samples: [
      { input: '{"n":2}', expectedOutput: "2", explanation: "1+1 or 2." },
      { input: '{"n":3}', expectedOutput: "3", explanation: "1+1+1, 1+2, or 2+1." },
    ],
    hidden: [
      { category: "normal", input: '{"n":5}', expectedOutput: "8", weight: 1 },
      { category: "min_boundary", input: '{"n":1}', expectedOutput: "1", weight: 1 },
      { category: "max_boundary", input: '{"n":45}', expectedOutput: "1836311903", weight: 2 },
      { category: "edge_case", input: '{"n":4}', expectedOutput: "5", weight: 1 },
      { category: "special_case", input: '{"n":10}', expectedOutput: "89", weight: 1 },
      { category: "performance", input: '{"n":40}', expectedOutput: "165580141", weight: 2 },
    ],
    solutions: {
      python: `class Solution:\n    def climbStairs(self, n: int) -> int:\n        a, b = 1, 1\n        for _ in range(n):\n            a, b = b, a + b\n        return a`,
      cpp: `class Solution {\npublic:\n    int climbStairs(int n) {\n        long long a = 1, b = 1;\n        for (int i = 0; i < n; i++) { long long c = a + b; a = b; b = c; }\n        return (int)a;\n    }\n};`,
      java: `class Solution {\n    public int climbStairs(int n) {\n        int a = 1, b = 1;\n        for (int i = 0; i < n; i++) { int c = a + b; a = b; b = c; }\n        return a;\n    }\n}`,
      c: `int climbStairs(int n) {\n    long long a = 1, b = 1;\n    for (int i = 0; i < n; i++) { long long c = a + b; a = b; b = c; }\n    return (int)a;\n}`,
    },
  },

  // 12. Design Min Stack
  {
    spec: {
      id: "bench-min-stack",
      title: "Design Min Stack",
      difficulty: "Medium",
      category: "Design & OOP",
      description: "Design a stack that supports push, pop, top, and retrieving the minimum element in constant time.",
      constraints: "-2^31 <= val <= 2^31 - 1\nAt most 3 * 10^4 calls.",
      executionMode: "FUNCTION",
      schemaVersion: 1,
      harnessVersion: "1.0.0",
      functionName: "MinStack",
      parameters: [{ name: "operations", type: "DesignSequence" }],
      returnType: "DesignOutput",
      dataStructures: ["Stack"],
      comparisonMode: "DESIGN_SEQUENCE",
      diagramConfig: { type: "none" },
      designClassName: "MinStack",
      designMethods: [
        { name: "push", params: [{ name: "val", type: "int" }], returnType: "void" },
        { name: "pop", params: [], returnType: "void" },
        { name: "top", params: [], returnType: "int" },
        { name: "getMin", params: [], returnType: "int" },
      ],
    },
    samples: [
      {
        input: '{"operations":["MinStack","push","push","push","getMin","pop","top","getMin"],"args":[[],[-2],[0],[-3],[],[],[],[]]}',
        expectedOutput: "[null,null,null,null,-3,null,0,-2]",
        explanation: "Minimum updates correctly after pop.",
      },
      {
        input: '{"operations":["MinStack","push","push","getMin","top"],"args":[[],[5],[2],[],[]]}',
        expectedOutput: "[null,null,null,2,2]",
        explanation: "Minimum and top are both 2.",
      },
    ],
    hidden: [
      { category: "normal", input: '{"operations":["MinStack","push","push","getMin","pop","getMin"],"args":[[],[10],[3],[],[],[]]}', expectedOutput: "[null,null,null,3,null,10]", weight: 1 },
      { category: "min_boundary", input: '{"operations":["MinStack","push","top","getMin"],"args":[[],[0],[],[]]}', expectedOutput: "[null,null,0,0]", weight: 1 },
      { category: "max_boundary", input: '{"operations":["MinStack","push","push","getMin"],"args":[[],[2147483647],[-2147483648],[]]}', expectedOutput: "[null,null,null,-2147483648]", weight: 2 },
      { category: "edge_case", input: '{"operations":["MinStack","push","push","pop","getMin"],"args":[[],[1],[1],[],[]]}', expectedOutput: "[null,null,null,null,1]", weight: 1 },
      { category: "special_case", input: '{"operations":["MinStack","push","push","push","pop","getMin"],"args":[[],[2],[0],[3],[],[]]}', expectedOutput: "[null,null,null,null,null,0]", weight: 1 },
      { category: "performance", input: '{"operations":["MinStack","push","push","push","getMin","pop","getMin"],"args":[[],[9],[8],[7],[],[],[]]}', expectedOutput: "[null,null,null,null,7,null,8]", weight: 2 },
    ],
    solutions: {
      python: `class MinStack:\n    def __init__(self):\n        self.st = []\n        self.mn = []\n    def push(self, val: int) -> None:\n        self.st.append(val)\n        self.mn.append(val if not self.mn else min(val, self.mn[-1]))\n    def pop(self) -> None:\n        self.st.pop(); self.mn.pop()\n    def top(self) -> int:\n        return self.st[-1]\n    def getMin(self) -> int:\n        return self.mn[-1]`,
      cpp: `class MinStack {\n    vector<int> st, mn;\npublic:\n    MinStack() {}\n    void push(int val) { st.push_back(val); mn.push_back(mn.empty() ? val : min(val, mn.back())); }\n    void pop() { st.pop_back(); mn.pop_back(); }\n    int top() { return st.back(); }\n    int getMin() { return mn.back(); }\n};`,
      java: `class MinStack {\n    Deque<Integer> st = new ArrayDeque<>(), mn = new ArrayDeque<>();\n    public MinStack() {}\n    public void push(int val) { st.push(val); mn.push(mn.isEmpty() ? val : Math.min(val, mn.peek())); }\n    public void pop() { st.pop(); mn.pop(); }\n    public int top() { return st.peek(); }\n    public int getMin() { return mn.peek(); }\n}`,
      c: `typedef struct {\n    int st[30005];\n    int mn[30005];\n    int sz;\n} MinStack;\nMinStack* minstackCreate() { return (MinStack*)calloc(1, sizeof(MinStack)); }\nvoid minstackPush(MinStack* obj, int val) {\n    int m = obj->sz == 0 ? val : (val < obj->mn[obj->sz - 1] ? val : obj->mn[obj->sz - 1]);\n    obj->st[obj->sz] = val; obj->mn[obj->sz] = m; obj->sz++;\n}\nvoid minstackPop(MinStack* obj) { if (obj->sz > 0) obj->sz--; }\nint minstackTop(MinStack* obj) { return obj->st[obj->sz - 1]; }\nint minstackGetMin(MinStack* obj) { return obj->mn[obj->sz - 1]; }\nvoid minstackFree(MinStack* obj) { free(obj); }`,
    },
  },
];
