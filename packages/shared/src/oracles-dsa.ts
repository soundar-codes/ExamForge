import type { GeneratedTestCase } from "./testcase-generator";

export interface DsaOracle {
  name?: string;
  match: (s: string) => boolean;
  generate: (seed: number) => GeneratedTestCase[];
}

function makeCase(idx: number, cat: string, input: string, expectedOutput: string): GeneratedTestCase {
  return {
    input,
    expectedOutput,
    isSample: false,
    isHidden: true,
    source: "examforge_generated",
    category: cat,
    validated: true,
    weight: 2,
    groupName: "examforge_generated",
    explanation: `ExamForge Generated Hidden Test #${idx + 1} (${cat})`,
  };
}

function runList<T>(items: { v: T; cat: string }[], fmt: (v: T) => string, solve: (v: T) => string): GeneratedTestCase[] {
  return items.map((it, idx) => makeCase(idx, it.cat, fmt(it.v), solve(it.v)));
}

const CATS = ["normal", "normal_2", "edge", "boundary_min", "boundary_max", "duplicates", "negatives", "special", "large", "random"];

function pack<T>(vals: T[], fmt: (v: T) => string, solve: (v: T) => string): GeneratedTestCase[] {
  return runList(
    vals.map((v, i) => ({ v, cat: CATS[i % CATS.length] })),
    fmt,
    solve
  );
}

export const EXTRA_DSA_ORACLES: DsaOracle[] = [
  // === ARRAYS & HASHING ===
  {
    match: (s) => /two[\s_-]?sum[\s_-]?ii/i.test(s),
    generate: () =>
      pack(
        [
          { a: [2, 7, 11, 15], t: 9 },
          { a: [2, 3, 4], t: 6 },
          { a: [-1, 0], t: -1 },
          { a: [1, 2], t: 3 },
          { a: [-1000, 1000], t: 0 },
          { a: [3, 3, 5], t: 6 },
          { a: [-5, -3, -1, 0], t: -4 },
          { a: [0, 0, 3, 4], t: 0 },
          { a: Array.from({ length: 50 }, (_, i) => i * 2), t: 194 },
          { a: [1, 4, 6, 8, 11], t: 15 },
        ],
        (x) => `numbers = ${JSON.stringify(x.a)}, target = ${x.t}`,
        ({ a, t }) => {
          let l = 0, r = a.length - 1;
          while (l < r) {
            const sum = a[l] + a[r];
            if (sum === t) return JSON.stringify([l + 1, r + 1]);
            if (sum < t) l++;
            else r--;
          }
          return "[]";
        }
      ),
  },
  {
    match: (s) => /\b3sum\b|three[\s_-]?sum/i.test(s),
    generate: () =>
      pack(
        [
          [-1, 0, 1, 2, -1, -4],
          [0, 1, 1],
          [0, 0, 0],
          [0, 0, 0, 0],
          [-2, 0, 1, 1, 2],
          [-4, -2, -2, -2, 0, 1, 2, 2, 2, 3, 3, 4],
          [-5, -1, 6],
          [1, 2, -2, -1],
          [-10, -5, 0, 5, 10, 15],
          [-3, -2, -1, 0, 1, 2, 3],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (nums) => {
          const a = [...nums].sort((x, y) => x - y);
          const out: number[][] = [];
          for (let i = 0; i < a.length - 2; i++) {
            if (i > 0 && a[i] === a[i - 1]) continue;
            let l = i + 1, r = a.length - 1;
            while (l < r) {
              const s = a[i] + a[l] + a[r];
              if (s === 0) {
                out.push([a[i], a[l], a[r]]);
                while (l < r && a[l] === a[l + 1]) l++;
                while (l < r && a[r] === a[r - 1]) r--;
                l++;
                r--;
              } else if (s < 0) l++;
              else r--;
            }
          }
          return JSON.stringify(out);
        }
      ),
  },
  {
    match: (s) => /product[\s_-]?of[\s_-]?array[\s_-]?except[\s_-]?self/i.test(s),
    generate: () =>
      pack(
        [
          [1, 2, 3, 4],
          [-1, 1, 0, -3, 3],
          [2, 3],
          [0, 0],
          [5, 5, 5, 5],
          [-2, -3, -4],
          [1, 0, 3, 4],
          [10, -10, 2, -2],
          Array.from({ length: 15 }, (_, i) => (i % 3) + 1),
          [3, 4, 5, 6],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => {
          const n = a.length, res = Array(n).fill(1);
          let p = 1;
          for (let i = 0; i < n; i++) { res[i] = p; p *= a[i]; }
          p = 1;
          for (let i = n - 1; i >= 0; i--) { res[i] *= p; p *= a[i]; }
          return JSON.stringify(res.map((v) => (Object.is(v, -0) ? 0 : v)));
        }
      ),
  },
  {
    match: (s) => /subarray[\s_-]?sum[\s_-]?equals[\s_-]?k/i.test(s),
    generate: () =>
      pack(
        [
          { a: [1, 1, 1], k: 2 },
          { a: [1, 2, 3], k: 3 },
          { a: [1], k: 1 },
          { a: [1], k: 0 },
          { a: [0, 0, 0], k: 0 },
          { a: [-1, -1, 1], k: 0 },
          { a: [3, 4, 7, 2, -3, 1, 4, 2], k: 7 },
          { a: [2, 2, 2, 2], k: 4 },
          { a: Array.from({ length: 30 }, () => 1), k: 5 },
          { a: [5, -5, 5, -5], k: 0 },
        ],
        (x) => `nums = ${JSON.stringify(x.a)}, k = ${x.k}`,
        ({ a, k }) => {
          const m = new Map<number, number>([[0, 1]]);
          let sum = 0, ans = 0;
          for (const x of a) {
            sum += x;
            ans += m.get(sum - k) || 0;
            m.set(sum, (m.get(sum) || 0) + 1);
          }
          return String(ans);
        }
      ),
  },
  {
    match: (s) => /longest[\s_-]?consecutive[\s_-]?sequence/i.test(s),
    generate: () =>
      pack(
        [
          [100, 4, 200, 1, 3, 2],
          [0, 3, 7, 2, 5, 8, 4, 6, 0, 1],
          [],
          [1],
          [1, 2, 2, 3],
          [-3, -2, -1, 0, 1],
          [10, 20, 30],
          [5, 5, 5],
          Array.from({ length: 50 }, (_, i) => 50 - i),
          [9, 1, 4, 7, 3, -1, 0, 5, 8, -1, 6],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => {
          const set = new Set(a);
          let best = 0;
          for (const x of set) {
            if (!set.has(x - 1)) {
              let y = x;
              while (set.has(y + 1)) y++;
              best = Math.max(best, y - x + 1);
            }
          }
          return String(best);
        }
      ),
  },
  {
    match: (s) => /container[\s_-]?with[\s_-]?most[\s_-]?water/i.test(s),
    generate: () =>
      pack(
        [
          [1, 8, 6, 2, 5, 4, 8, 3, 7],
          [1, 1],
          [4, 3, 2, 1, 4],
          [0, 0],
          [10000, 10000],
          [5, 5, 5, 5],
          [1, 2, 4, 3],
          [2, 3, 10, 5, 7, 8, 9],
          Array.from({ length: 40 }, (_, i) => i + 1),
          [6, 2, 5, 4, 5, 1, 6],
        ],
        (a) => `height = ${JSON.stringify(a)}`,
        (h) => {
          let l = 0, r = h.length - 1, best = 0;
          while (l < r) {
            best = Math.max(best, Math.min(h[l], h[r]) * (r - l));
            if (h[l] < h[r]) l++;
            else r--;
          }
          return String(best);
        }
      ),
  },
  {
    match: (s) => /trapping[\s_-]?rain[\s_-]?water/i.test(s),
    generate: () =>
      pack(
        [
          [0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1],
          [4, 2, 0, 3, 2, 5],
          [1],
          [0, 0, 0],
          [5, 4, 3, 2, 1],
          [1, 2, 3, 4, 5],
          [3, 0, 3],
          [2, 2, 2, 2],
          Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 10 : 0)),
          [5, 1, 2, 1, 5],
        ],
        (a) => `height = ${JSON.stringify(a)}`,
        (h) => {
          let l = 0, r = h.length - 1, lm = 0, rm = 0, ans = 0;
          while (l < r) {
            if (h[l] < h[r]) {
              lm = Math.max(lm, h[l]);
              ans += lm - h[l++];
            } else {
              rm = Math.max(rm, h[r]);
              ans += rm - h[r--];
            }
          }
          return String(ans);
        }
      ),
  },
  {
    match: (s) => /merge[\s_-]?intervals/i.test(s),
    generate: () =>
      pack(
        [
          [[1, 3], [2, 6], [8, 10], [15, 18]],
          [[1, 4], [4, 5]],
          [[1, 4]],
          [[0, 0], [0, 0]],
          [[1, 10], [2, 3], [4, 5]],
          [[5, 7], [1, 3], [2, 6]],
          [[1, 2], [3, 4], [5, 6]],
          [[1, 5], [1, 5]],
          Array.from({ length: 20 }, (_, i) => [i, i + 2]),
          [[2, 3], [4, 5], [6, 7], [8, 9], [1, 10]],
        ],
        (a) => `intervals = ${JSON.stringify(a)}`,
        (iv) => {
          const s = [...iv].sort((a, b) => a[0] - b[0]);
          const res: number[][] = [];
          for (const [l, r] of s) {
            if (!res.length || res[res.length - 1][1] < l) res.push([l, r]);
            else res[res.length - 1][1] = Math.max(res[res.length - 1][1], r);
          }
          return JSON.stringify(res);
        }
      ),
  },
  {
    match: (s) => /sort[\s_-]?colors/i.test(s),
    generate: () =>
      pack(
        [
          [2, 0, 2, 1, 1, 0],
          [2, 0, 1],
          [0],
          [1],
          [2],
          [0, 0, 0],
          [2, 2, 1, 1, 0, 0],
          [1, 2, 0, 1, 2, 0],
          Array.from({ length: 30 }, (_, i) => (2 - (i % 3))),
          [2, 1, 0, 2, 1, 0],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => JSON.stringify([...a].sort((x, y) => x - y))
      ),
  },
  {
    match: (s) => /rotate[\s_-]?array/i.test(s),
    generate: () =>
      pack(
        [
          { a: [1, 2, 3, 4, 5, 6, 7], k: 3 },
          { a: [-1, -100, 3, 99], k: 2 },
          { a: [1], k: 5 },
          { a: [1, 2], k: 0 },
          { a: [1, 2, 3], k: 3 },
          { a: [1, 2, 3], k: 7 },
          { a: [-5, -5, 5], k: 1 },
          { a: [0, 0, 1], k: 2 },
          { a: Array.from({ length: 25 }, (_, i) => i), k: 10 },
          { a: [9, 8, 7, 6], k: 2 },
        ],
        (x) => `nums = ${JSON.stringify(x.a)}, k = ${x.k}`,
        ({ a, k }) => {
          const n = a.length, r = k % n;
          return JSON.stringify([...a.slice(n - r), ...a.slice(0, n - r)]);
        }
      ),
  },
  {
    match: (s) => /find[\s_-]?the[\s_-]?duplicate[\s_-]?number/i.test(s),
    generate: () =>
      pack(
        [
          [1, 3, 4, 2, 2],
          [3, 1, 3, 4, 2],
          [1, 1],
          [1, 1, 2],
          [2, 2, 2, 2, 2],
          [5, 4, 3, 2, 1, 5],
          [1, 2, 3, 4, 4],
          [4, 3, 1, 4, 2],
          [...Array.from({ length: 30 }, (_, i) => i + 1), 17],
          [2, 5, 9, 6, 9, 3, 8, 9, 7, 1],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => {
          const s = new Set<number>();
          for (const x of a) {
            if (s.has(x)) return String(x);
            s.add(x);
          }
          return "0";
        }
      ),
  },
  {
    match: (s) => /remove[\s_-]?duplicates[\s_-]?from[\s_-]?sorted[\s_-]?array/i.test(s),
    generate: () =>
      pack(
        [
          [1, 1, 2],
          [0, 0, 1, 1, 1, 2, 2, 3, 3, 4],
          [1],
          [5, 5, 5, 5],
          [-3, -3, -1, 0, 0, 2],
          [1, 2, 3, 4],
          [-100, 100],
          [0, 0],
          Array.from({ length: 40 }, (_, i) => Math.floor(i / 2)),
          [2, 2, 3, 4, 4, 5],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => String(new Set(a).size)
      ),
  },
  {
    match: (s) => /intersection[\s_-]?of[\s_-]?two[\s_-]?arrays/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [
          { a: [1, 2, 2, 1], b: [2, 2] },
          { a: [4, 9, 5], b: [9, 4, 9, 8, 4] },
          { a: [1], b: [1] },
          { a: [1], b: [2] },
          { a: [0, 0], b: [0] },
          { a: [1, 2, 3], b: [4, 5, 6] },
          { a: [7, 7, 8], b: [8, 7] },
          { a: [10, 20, 30], b: [30, 10] },
          { a: Array.from({ length: 30 }, (_, i) => i), b: [5, 15, 25] },
          { a: [3, 1, 2], b: [2, 3] },
        ],
        (x) => `nums1 = ${JSON.stringify(x.a)}, nums2 = ${JSON.stringify(x.b)}`,
        ({ a, b }) => {
          const sb = new Set(b);
          return JSON.stringify([...new Set(a)].filter((x) => sb.has(x)).sort((x, y) => x - y));
        }
      ),
  },
  {
    match: (s) => /group[\s_-]?anagrams/i.test(s),
    generate: () =>
      pack(
        [
          ["eat", "tea", "tan", "ate", "nat", "bat"],
          [""],
          ["a"],
          ["ab", "ba", "abc"],
          ["aaa", "aaa"],
          ["listen", "silent", "enlist"],
          ["x", "y", "z"],
          ["cat", "dog", "tac", "god"],
          ["a", "b", "a", "b"],
          ["rat", "tar", "art", "star"],
        ],
        (a) => `strs = ${JSON.stringify(a)}`,
        (strs) => {
          const map = new Map<string, string[]>();
          for (const s of strs) {
            const k = s.split("").sort().join("");
            if (!map.has(k)) map.set(k, []);
            map.get(k)!.push(s);
          }
          return JSON.stringify(Array.from(map.values()));
        }
      ),
  },
  {
    match: (s) => /top[\s_-]?k[\s_-]?frequent/i.test(s),
    generate: () =>
      pack(
        [
          { a: [1, 1, 1, 2, 2, 3], k: 2 },
          { a: [1], k: 1 },
          { a: [4, 4, 4, 4], k: 1 },
          { a: [-1, -1, 2, 2, 2], k: 1 },
          { a: [1, 2, 3], k: 3 },
          { a: [5, 5, 6, 6, 7, 7, 7], k: 2 },
          { a: [0, 0, 1], k: 1 },
          { a: [10, 20, 10, 30, 10, 20], k: 2 },
          { a: [...Array(20).fill(9), ...Array(10).fill(8), 7], k: 2 },
          { a: [3, 3, 2, 2, 2, 1], k: 2 },
        ],
        (x) => `nums = ${JSON.stringify(x.a)}, k = ${x.k}`,
        ({ a, k }) => {
          const cnt = new Map<number, number>();
          for (const x of a) cnt.set(x, (cnt.get(x) || 0) + 1);
          return JSON.stringify(
            Array.from(cnt.entries())
              .sort((x, y) => y[1] - x[1])
              .slice(0, k)
              .map(([v]) => v)
          );
        }
      ),
  },

  // === STRINGS ===
  {
    match: (s) => /longest[\s_-]?substring[\s_-]?without[\s_-]?repeating/i.test(s),
    generate: () =>
      pack(
        [
          "abcabcbb",
          "bbbbb",
          "pwwkew",
          "",
          "a",
          "au",
          "dvdf",
          "abcdefg",
          "tmmzuxt",
          "a".repeat(20) + "bcdef",
        ],
        (s) => `s = "${s}"`,
        (s) => {
          const seen = new Map<string, number>();
          let l = 0, best = 0;
          for (let r = 0; r < s.length; r++) {
            if (seen.has(s[r]) && seen.get(s[r])! >= l) l = seen.get(s[r])! + 1;
            seen.set(s[r], r);
            best = Math.max(best, r - l + 1);
          }
          return String(best);
        }
      ),
  },
  {
    match: (s) => /longest[\s_-]?palindromic[\s_-]?substring/i.test(s),
    generate: () =>
      pack(
        ["babad", "cbbd", "a", "ac", "racecar", "aaaa", "abacaba", "xyzzyx", "bananas", "forgeeksskeegfor"],
        (s) => `s = "${s}"`,
        (s) => {
          let start = 0, maxLen = 1;
          const expand = (l: number, r: number) => {
            while (l >= 0 && r < s.length && s[l] === s[r]) {
              if (r - l + 1 > maxLen) { start = l; maxLen = r - l + 1; }
              l--; r++;
            }
          };
          for (let i = 0; i < s.length; i++) { expand(i, i); expand(i, i + 1); }
          return s.slice(start, start + maxLen);
        }
      ),
  },
  {
    match: (s) => /longest[\s_-]?common[\s_-]?prefix/i.test(s),
    generate: () =>
      pack(
        [
          ["flower", "flow", "flight"],
          ["dog", "racecar", "car"],
          ["a"],
          ["", "b"],
          ["same", "same", "same"],
          ["ab", "a"],
          ["interview", "internet", "internal"],
          ["prefix", "pre"],
          ["xyz", "xy", "x"],
          ["examforge", "exam", "example"],
        ],
        (a) => `strs = ${JSON.stringify(a)}`,
        (strs) => {
          if (!strs.length) return '""';
          let p = strs[0];
          for (const s of strs) while (!s.startsWith(p)) p = p.slice(0, -1);
          return JSON.stringify(p);
        }
      ),
  },
  {
    match: (s) => /reverse[\s_-]?string/i.test(s),
    generate: () =>
      pack(
        [
          ["h", "e", "l", "l", "o"],
          ["H", "a", "n", "n", "a", "h"],
          ["a"],
          ["a", "b"],
          ["x", "x", "x"],
          ["1", "2", "3", "4"],
          ["A", "B", "C"],
          ["r", "a", "c", "e"],
          Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)),
          ["z", "y", "x"],
        ],
        (a) => `s = ${JSON.stringify(a)}`,
        (a) => JSON.stringify([...a].reverse())
      ),
  },
  {
    match: (s) => /first[\s_-]?unique[\s_-]?character/i.test(s),
    generate: () =>
      pack(
        ["leetcode", "loveleetcode", "aabb", "a", "abcabc", "z", "aabbccd", "swiss", "examforge", "aabbccddeeff"],
        (s) => `s = "${s}"`,
        (s) => {
          const cnt = new Map<string, number>();
          for (const c of s) cnt.set(c, (cnt.get(c) || 0) + 1);
          for (let i = 0; i < s.length; i++) if (cnt.get(s[i]) === 1) return String(i);
          return "-1";
        }
      ),
  },
  {
    match: (s) => /is[\s_-]?subsequence/i.test(s),
    generate: () =>
      pack(
        [
          { s: "abc", t: "ahbgdc" },
          { s: "axc", t: "ahbgdc" },
          { s: "", t: "ahbgdc" },
          { s: "a", t: "" },
          { s: "aaa", t: "aaaaa" },
          { s: "abc", t: "abc" },
          { s: "ace", t: "abcde" },
          { s: "aec", t: "abcde" },
          { s: "z", t: "a".repeat(30) + "z" },
          { s: "exam", t: "e_x_a_m" },
        ],
        (x) => `s = "${x.s}", t = "${x.t}"`,
        ({ s, t }) => {
          let i = 0;
          for (const c of t) if (i < s.length && c === s[i]) i++;
          return i === s.length ? "true" : "false";
        }
      ),
  },
  {
    match: (s) => /roman[\s_-]?to[\s_-]?integer/i.test(s),
    generate: () =>
      pack(
        ["III", "LVIII", "MCMXCIV", "I", "IV", "IX", "XL", "XC", "CD", "MMMCMXCIX"],
        (s) => `s = "${s}"`,
        (s) => {
          const val: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
          let ans = 0;
          for (let i = 0; i < s.length; i++) {
            ans += val[s[i]] < (val[s[i + 1]] || 0) ? -val[s[i]] : val[s[i]];
          }
          return String(ans);
        }
      ),
  },
  {
    match: (s) => /length[\s_-]?of[\s_-]?last[\s_-]?word/i.test(s),
    generate: () =>
      pack(
        ["Hello World", "   fly me   to   the moon  ", "luffy is still joyboy", "a", "a ", "   day", "exam   ", "one two three", "   a   ", "programming"],
        (s) => `s = "${s}"`,
        (s) => String(s.trim().split(/\s+/).pop()!.length)
      ),
  },
  {
    match: (s) => /ransom[\s_-]?note/i.test(s),
    generate: () =>
      pack(
        [
          { r: "a", m: "b" },
          { r: "aa", m: "ab" },
          { r: "aa", m: "aab" },
          { r: "a", m: "a" },
          { r: "abc", m: "cba" },
          { r: "aaaa", m: "aaa" },
          { r: "exam", m: "example" },
          { r: "zz", m: "z" },
          { r: "hello", m: "lloheworld" },
          { r: "test", m: "sett" },
        ],
        (x) => `ransomNote = "${x.r}", magazine = "${x.m}"`,
        ({ r, m }) => {
          const cnt = new Map<string, number>();
          for (const c of m) cnt.set(c, (cnt.get(c) || 0) + 1);
          for (const c of r) {
            if (!cnt.get(c)) return "false";
            cnt.set(c, cnt.get(c)! - 1);
          }
          return "true";
        }
      ),
  },
  {
    match: (s) => /find[\s_-]?the[\s_-]?index[\s_-]?of[\s_-]?the[\s_-]?first[\s_-]?occurrence|strstr/i.test(s),
    generate: () =>
      pack(
        [
          { h: "sadbutsad", n: "sad" },
          { h: "leetcode", n: "leeto" },
          { h: "a", n: "a" },
          { h: "hello", n: "ll" },
          { h: "aaaaa", n: "bba" },
          { h: "mississippi", n: "issip" },
          { h: "abc", n: "c" },
          { h: "abc", n: "abcd" },
          { h: "a".repeat(30) + "b", n: "ab" },
          { h: "examforge", n: "forge" },
        ],
        (x) => `haystack = "${x.h}", needle = "${x.n}"`,
        ({ h, n }) => String(h.indexOf(n))
      ),
  },

  // === SEARCHING & SORTING ===
  {
    match: (s) => /search[\s_-]?insert[\s_-]?position/i.test(s),
    generate: () =>
      pack(
        [
          { a: [1, 3, 5, 6], t: 5 },
          { a: [1, 3, 5, 6], t: 2 },
          { a: [1, 3, 5, 6], t: 7 },
          { a: [1, 3, 5, 6], t: 0 },
          { a: [1], t: 1 },
          { a: [-10, -5, 0], t: -7 },
          { a: [2, 4, 6, 8], t: 9 },
          { a: [1, 2, 3], t: 1 },
          { a: Array.from({ length: 40 }, (_, i) => i * 2), t: 39 },
          { a: [10, 20, 30], t: 25 },
        ],
        (x) => `nums = ${JSON.stringify(x.a)}, target = ${x.t}`,
        ({ a, t }) => {
          let l = 0, r = a.length;
          while (l < r) {
            const m = (l + r) >> 1;
            if (a[m] < t) l = m + 1;
            else r = m;
          }
          return String(l);
        }
      ),
  },
  {
    match: (s) => /find[\s_-]?minimum[\s_-]?in[\s_-]?rotated[\s_-]?sorted[\s_-]?array/i.test(s),
    generate: () =>
      pack(
        [
          [3, 4, 5, 1, 2],
          [4, 5, 6, 7, 0, 1, 2],
          [11, 13, 15, 17],
          [1],
          [2, 1],
          [-5, -1, -10, -7],
          [5, 1, 2, 3, 4],
          [2, 3, 4, 5, 1],
          [...Array.from({ length: 20 }, (_, i) => i + 20), ...Array.from({ length: 20 }, (_, i) => i)],
          [9, 10, 1, 2, 3],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => String(Math.min(...a))
      ),
  },
  {
    match: (s) => /search[\s_-]?in[\s_-]?rotated[\s_-]?sorted[\s_-]?array/i.test(s),
    generate: () =>
      pack(
        [
          { a: [4, 5, 6, 7, 0, 1, 2], t: 0 },
          { a: [4, 5, 6, 7, 0, 1, 2], t: 3 },
          { a: [1], t: 0 },
          { a: [1], t: 1 },
          { a: [3, 1], t: 1 },
          { a: [5, 1, 3], t: 5 },
          { a: [-3, -1, -10, -5], t: -10 },
          { a: [6, 7, 1, 2, 3, 4, 5], t: 4 },
          { a: [...Array.from({ length: 20 }, (_, i) => i + 20), ...Array.from({ length: 20 }, (_, i) => i)], t: 15 },
          { a: [2, 3, 4, 1], t: 1 },
        ],
        (x) => `nums = ${JSON.stringify(x.a)}, target = ${x.t}`,
        ({ a, t }) => String(a.indexOf(t))
      ),
  },
  {
    match: (s) => /kth[\s_-]?largest[\s_-]?element/i.test(s),
    generate: () =>
      pack(
        [
          { a: [3, 2, 1, 5, 6, 4], k: 2 },
          { a: [3, 2, 3, 1, 2, 4, 5, 5, 6], k: 4 },
          { a: [1], k: 1 },
          { a: [-1, -2, -3], k: 1 },
          { a: [5, 5, 5, 5], k: 3 },
          { a: [0, 0, 1], k: 2 },
          { a: [-10000, 10000], k: 2 },
          { a: [10, 20, 30, 40], k: 1 },
          { a: Array.from({ length: 40 }, (_, i) => i), k: 5 },
          { a: [7, 2, 9, 4, 1], k: 3 },
        ],
        (x) => `nums = ${JSON.stringify(x.a)}, k = ${x.k}`,
        ({ a, k }) => String([...a].sort((x, y) => y - x)[k - 1])
      ),
  },
  {
    match: (s) => /squares[\s_-]?of[\s_-]?a[\s_-]?sorted[\s_-]?array/i.test(s),
    generate: () =>
      pack(
        [
          [-4, -1, 0, 3, 10],
          [-7, -3, 2, 3, 11],
          [0],
          [-5],
          [-3, -2, -1],
          [1, 2, 3],
          [-2, -2, 2, 2],
          [-10000, 10000],
          Array.from({ length: 30 }, (_, i) => i - 15),
          [-6, -1, 2, 5],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => JSON.stringify(a.map((x) => x * x).sort((x, y) => x - y))
      ),
  },
  {
    match: (s) => /\bsqrtx\b|sqrt\(x\)/i.test(s),
    generate: () =>
      pack(
        [4, 8, 0, 1, 2, 9, 15, 16, 2147395599, 2147483647],
        (x) => `x = ${x}`,
        (x) => String(Math.floor(Math.sqrt(x)))
      ),
  },

  // === LINKED LISTS (array-serialized) ===
  {
    match: (s) => /reverse[\s_-]?linked[\s_-]?list/i.test(s),
    generate: () =>
      pack(
        [[1, 2, 3, 4, 5], [1, 2], [], [1], [-5, 0, 5], [2, 2, 2], [9, 8, 7], [0, 0], Array.from({ length: 30 }, (_, i) => i), [10, 20, 30]],
        (a) => `head = ${JSON.stringify(a)}`,
        (a) => JSON.stringify([...a].reverse())
      ),
  },
  {
    match: (s) => /merge[\s_-]?two[\s_-]?sorted[\s_-]?lists/i.test(s),
    generate: () =>
      pack(
        [
          { a: [1, 2, 4], b: [1, 3, 4] },
          { a: [], b: [] },
          { a: [], b: [0] },
          { a: [1], b: [] },
          { a: [-5, -1], b: [-3, 2] },
          { a: [2, 2], b: [2, 2] },
          { a: [1, 3, 5], b: [2, 4, 6] },
          { a: [1, 2, 3], b: [4, 5, 6] },
          { a: Array.from({ length: 20 }, (_, i) => i * 2), b: Array.from({ length: 20 }, (_, i) => i * 2 + 1) },
          { a: [0, 5], b: [1, 4] },
        ],
        (x) => `list1 = ${JSON.stringify(x.a)}, list2 = ${JSON.stringify(x.b)}`,
        ({ a, b }) => JSON.stringify([...a, ...b].sort((x, y) => x - y))
      ),
  },
  {
    match: (s) => /middle[\s_-]?of[\s_-]?the[\s_-]?linked[\s_-]?list/i.test(s),
    generate: () =>
      pack(
        [[1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6], [1], [1, 2], [1, 2, 3], [5, 5, 5], [10, 20, 30, 40], [-1, 0, 1], Array.from({ length: 21 }, (_, i) => i), [7, 8, 9, 10]],
        (a) => `head = ${JSON.stringify(a)}`,
        (a) => JSON.stringify(a.slice(Math.floor(a.length / 2)))
      ),
  },
  {
    match: (s) => /palindrome[\s_-]?linked[\s_-]?list/i.test(s),
    generate: () =>
      pack(
        [[1, 2, 2, 1], [1, 2], [1], [1, 2, 1], [1, 2, 3, 2, 1], [0, 0], [1, 1, 1], [1, 2, 3, 4], [5, 6, 6, 5], [1, 2, 3, 1]],
        (a) => `head = ${JSON.stringify(a)}`,
        (a) => (JSON.stringify(a) === JSON.stringify([...a].reverse()) ? "true" : "false")
      ),
  },
  {
    match: (s) => /remove[\s_-]?duplicates[\s_-]?from[\s_-]?sorted[\s_-]?list/i.test(s),
    generate: () =>
      pack(
        [[1, 1, 2], [1, 1, 2, 3, 3], [], [1], [5, 5, 5], [-2, -2, 0, 0, 1], [1, 2, 3], [0, 0], Array.from({ length: 30 }, (_, i) => Math.floor(i / 3)), [2, 2, 4, 4]],
        (a) => `head = ${JSON.stringify(a)}`,
        (a) => JSON.stringify([...new Set(a)])
      ),
  },

  // === STACKS & QUEUES ===
  {
    match: (s) => /daily[\s_-]?temperatures/i.test(s),
    generate: () =>
      pack(
        [
          [73, 74, 75, 71, 69, 72, 76, 73],
          [30, 40, 50, 60],
          [30, 60, 90],
          [50],
          [80, 70, 60, 50],
          [55, 55, 55],
          [30, 30, 40],
          [90, 80, 100],
          Array.from({ length: 30 }, (_, i) => 50 + (i % 10)),
          [60, 65, 62, 70],
        ],
        (a) => `temperatures = ${JSON.stringify(a)}`,
        (t) => {
          const res = Array(t.length).fill(0), st: number[] = [];
          for (let i = 0; i < t.length; i++) {
            while (st.length && t[i] > t[st[st.length - 1]]) {
              const j = st.pop()!;
              res[j] = i - j;
            }
            st.push(i);
          }
          return JSON.stringify(res);
        }
      ),
  },
  {
    match: (s) => /evaluate[\s_-]?reverse[\s_-]?polish[\s_-]?notation/i.test(s),
    generate: () =>
      pack(
        [
          ["2", "1", "+", "3", "*"],
          ["4", "13", "5", "/", "+"],
          ["10", "6", "9", "3", "+", "-11", "*", "/", "*", "17", "+", "5", "+"],
          ["42"],
          ["5", "3", "-"],
          ["-6", "3", "/"],
          ["2", "3", "*", "4", "+"],
          ["0", "5", "*"],
          ["7", "-3", "/"],
          ["1", "2", "+", "3", "4", "+", "*"],
        ],
        (a) => `tokens = ${JSON.stringify(a)}`,
        (tokens) => {
          const st: number[] = [];
          for (const tk of tokens) {
            if (tk === "+" || tk === "-" || tk === "*" || tk === "/") {
              const b = st.pop()!, a = st.pop()!;
              st.push(tk === "+" ? a + b : tk === "-" ? a - b : tk === "*" ? a * b : Math.trunc(a / b));
            } else st.push(Number(tk));
          }
          return String(st[0]);
        }
      ),
  },
  {
    match: (s) => /backspace[\s_-]?string[\s_-]?compare/i.test(s),
    generate: () =>
      pack(
        [
          { s: "ab#c", t: "ad#c" },
          { s: "ab##", t: "c#d#" },
          { s: "a#c", t: "b" },
          { s: "#", t: "" },
          { s: "###", t: "#" },
          { s: "abc", t: "abc" },
          { s: "a##b", t: "b" },
          { s: "xywrrmp", t: "xywrrmu#p" },
          { s: "a".repeat(20) + "#".repeat(20), t: "" },
          { s: "ab#cd#", t: "ac" },
        ],
        (x) => `s = "${x.s}", t = "${x.t}"`,
        ({ s, t }) => {
          const norm = (str: string) => {
            const st: string[] = [];
            for (const c of str) c === "#" ? st.pop() : st.push(c);
            return st.join("");
          };
          return norm(s) === norm(t) ? "true" : "false";
        }
      ),
  },

  // === TREES (level-order arrays with null) ===
  {
    match: (s) => /maximum[\s_-]?depth[\s_-]?of[\s_-]?binary[\s_-]?tree/i.test(s),
    generate: () =>
      pack(
        [
          [3, 9, 20, null, null, 15, 7],
          [1, null, 2],
          [],
          [1],
          [1, 2, 3, 4, 5],
          [1, 2, null, 3, null, 4],
          [0, 0, 0],
          [1, null, 2, null, 3],
          [1, 2, 3, 4, 5, 6, 7, 8],
          [10, 5, 15, null, null, 12, 20],
        ],
        (a) => `root = ${JSON.stringify(a)}`,
        (a) => {
          if (!a.length || a[0] === null) return "0";
          const depth = (idx: number): number => (idx >= a.length || a[idx] === null ? 0 : 1 + Math.max(depth(2 * idx + 1), depth(2 * idx + 2)));
          return String(depth(0));
        }
      ),
  },
  {
    match: (s) => /invert[\s_-]?binary[\s_-]?tree/i.test(s),
    generate: () =>
      pack(
        [
          [4, 2, 7, 1, 3, 6, 9],
          [2, 1, 3],
          [],
          [1],
          [1, 2, null],
          [1, null, 2],
          [5, 5, 5],
          [-1, -2, -3],
          [1, 2, 3, 4, 5, 6, 7],
          [10, 20, 30],
        ],
        (a) => `root = ${JSON.stringify(a)}`,
        (a) => {
          if (!a.length) return "[]";
          const res = [...a];
          const swapAt = (idx: number) => {
            const l = 2 * idx + 1, r = 2 * idx + 2;
            if (l < res.length || r < res.length) {
              const tmp = res[l] ?? null;
              if (r < res.length || l < res.length) {
                res[l] = res[r] ?? null;
                res[r] = tmp;
              }
            }
          };
          for (let i = 0; i < res.length; i++) if (res[i] !== null) swapAt(i);
          while (res.length && res[res.length - 1] === null) res.pop();
          return JSON.stringify(res);
        }
      ),
  },
  {
    match: (s) => /same[\s_-]?tree/i.test(s),
    generate: () =>
      pack(
        [
          { p: [1, 2, 3], q: [1, 2, 3] },
          { p: [1, 2], q: [1, null, 2] },
          { p: [1, 2, 1], q: [1, 1, 2] },
          { p: [], q: [] },
          { p: [1], q: [1] },
          { p: [1], q: [2] },
          { p: [0, 0], q: [0, 0] },
          { p: [-1, -2], q: [-1, -2] },
          { p: [1, 2, 3, 4], q: [1, 2, 3, 4] },
          { p: [5, 6], q: [5] },
        ],
        (x) => `p = ${JSON.stringify(x.p)}, q = ${JSON.stringify(x.q)}`,
        ({ p, q }) => (JSON.stringify(p) === JSON.stringify(q) ? "true" : "false")
      ),
  },

  // === GRAPHS ===
  {
    match: (s) => /find[\s_-]?the[\s_-]?town[\s_-]?judge/i.test(s),
    generate: () =>
      pack(
        [
          { n: 2, t: [[1, 2]] },
          { n: 3, t: [[1, 3], [2, 3]] },
          { n: 3, t: [[1, 3], [2, 3], [3, 1]] },
          { n: 1, t: [] },
          { n: 2, t: [] },
          { n: 4, t: [[1, 3], [1, 4], [2, 3], [2, 4], [4, 3]] },
          { n: 3, t: [[1, 2], [2, 3]] },
          { n: 2, t: [[1, 2], [2, 1]] },
          { n: 5, t: [[1, 5], [2, 5], [3, 5], [4, 5]] },
          { n: 4, t: [[1, 2], [3, 2], [4, 2]] },
        ],
        (x) => `n = ${x.n}, trust = ${JSON.stringify(x.t)}`,
        ({ n, t }) => {
          const score = Array(n + 1).fill(0);
          for (const [a, b] of t) { score[a]--; score[b]++; }
          for (let i = 1; i <= n; i++) if (score[i] === n - 1) return String(i);
          return "-1";
        }
      ),
  },
  {
    match: (s) => /number[\s_-]?of[\s_-]?islands/i.test(s),
    generate: () =>
      pack(
        [
          [["1","1","1","1","0"],["1","1","0","1","0"],["1","1","0","0","0"],["0","0","0","0","0"]],
          [["1","1","0","0","0"],["1","1","0","0","0"],["0","0","1","0","0"],["0","0","0","1","1"]],
          [["0"]],
          [["1"]],
          [["0","0"],["0","0"]],
          [["1","1"],["1","1"]],
          [["1","0","1"],["0","1","0"],["1","0","1"]],
          [["1","1","1"],["0","0","0"],["1","1","1"]],
          [["1","0","1","0","1"]],
          [["1"],["0"],["1"],["0"]],
        ],
        (g) => `grid = ${JSON.stringify(g)}`,
        (g) => {
          const m = g.length, n = g[0].length, vis = g.map((r) => [...r]);
          const dfs = (i: number, j: number) => {
            if (i < 0 || j < 0 || i >= m || j >= n || vis[i][j] !== "1") return;
            vis[i][j] = "0";
            dfs(i + 1, j); dfs(i - 1, j); dfs(i, j + 1); dfs(i, j - 1);
          };
          let cnt = 0;
          for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) if (vis[i][j] === "1") { cnt++; dfs(i, j); }
          return String(cnt);
        }
      ),
  },
  {
    match: (s) => /find[\s_-]?if[\s_-]?path[\s_-]?exists[\s_-]?in[\s_-]?graph/i.test(s),
    generate: () =>
      pack(
        [
          { n: 3, e: [[0,1],[1,2],[2,0]], s: 0, d: 2 },
          { n: 6, e: [[0,1],[0,2],[3,5],[5,4],[4,3]], s: 0, d: 5 },
          { n: 1, e: [], s: 0, d: 0 },
          { n: 2, e: [], s: 0, d: 1 },
          { n: 4, e: [[0,1],[1,2],[2,3]], s: 0, d: 3 },
          { n: 4, e: [[0,1],[2,3]], s: 0, d: 3 },
          { n: 5, e: [[0,1],[1,2],[2,3],[3,4]], s: 4, d: 0 },
          { n: 3, e: [[0,1],[0,2]], s: 1, d: 2 },
          { n: 10, e: Array.from({ length: 9 }, (_, i) => [i, i + 1]), s: 0, d: 9 },
          { n: 4, e: [[0,2],[2,3]], s: 0, d: 3 },
        ],
        (x) => `n = ${x.n}, edges = ${JSON.stringify(x.e)}, source = ${x.s}, destination = ${x.d}`,
        ({ n, e, s, d }) => {
          const adj: number[][] = Array.from({ length: n }, () => []);
          for (const [u, v] of e) { adj[u].push(v); adj[v].push(u); }
          const vis = new Set([s]), q = [s];
          while (q.length) {
            const u = q.shift()!;
            if (u === d) return "true";
            for (const v of adj[u]) if (!vis.has(v)) { vis.add(v); q.push(v); }
          }
          return "false";
        }
      ),
  },

  // === DYNAMIC PROGRAMMING & GREEDY ===
  {
    match: (s) => /house[\s_-]?robber/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [[1, 2, 3, 1], [2, 7, 9, 3, 1], [5], [0, 0, 0], [2, 1, 1, 2], [10, 1, 1, 10], [4, 4, 4, 4], [1, 100, 1], Array.from({ length: 30 }, (_, i) => i + 1), [6, 7, 1, 3, 8, 2, 4]],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => {
          let p2 = 0, p1 = 0;
          for (const x of a) { const cur = Math.max(p1, p2 + x); p2 = p1; p1 = cur; }
          return String(p1);
        }
      ),
  },
  {
    match: (s) => /coin[\s_-]?change/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [
          { c: [1, 2, 5], a: 11 },
          { c: [2], a: 3 },
          { c: [1], a: 0 },
          { c: [1], a: 1 },
          { c: [1, 5, 10], a: 27 },
          { c: [2, 5, 10], a: 1 },
          { c: [3, 7], a: 11 },
          { c: [1, 2, 5], a: 100 },
          { c: [5, 5], a: 10 },
          { c: [1, 3, 4], a: 6 },
        ],
        (x) => `coins = ${JSON.stringify(x.c)}, amount = ${x.a}`,
        ({ c, a }) => {
          const dp = Array(a + 1).fill(Infinity);
          dp[0] = 0;
          for (let i = 1; i <= a; i++) for (const coin of c) if (i >= coin) dp[i] = Math.min(dp[i], dp[i - coin] + 1);
          return dp[a] === Infinity ? "-1" : String(dp[a]);
        }
      ),
  },
  {
    match: (s) => /longest[\s_-]?increasing[\s_-]?subsequence/i.test(s),
    generate: () =>
      pack(
        [
          [10, 9, 2, 5, 3, 7, 101, 18],
          [0, 1, 0, 3, 2, 3],
          [7, 7, 7, 7, 7],
          [1],
          [5, 4, 3, 2, 1],
          [1, 2, 3, 4, 5],
          [-5, -2, -3, 0, 2],
          [3, 10, 2, 1, 20],
          Array.from({ length: 30 }, (_, i) => i),
          [4, 10, 4, 3, 8, 9],
        ],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => {
          const tails: number[] = [];
          for (const x of a) {
            let l = 0, r = tails.length;
            while (l < r) { const m = (l + r) >> 1; if (tails[m] < x) l = m + 1; else r = m; }
            tails[l] = x;
          }
          return String(tails.length);
        }
      ),
  },
  {
    match: (s) => /unique[\s_-]?paths/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [
          { m: 3, n: 7 },
          { m: 3, n: 2 },
          { m: 1, n: 1 },
          { m: 1, n: 10 },
          { m: 10, n: 1 },
          { m: 2, n: 2 },
          { m: 5, n: 5 },
          { m: 7, n: 3 },
          { m: 10, n: 10 },
          { m: 4, n: 6 },
        ],
        (x) => `m = ${x.m}, n = ${x.n}`,
        ({ m, n }) => {
          const dp = Array(n).fill(1);
          for (let i = 1; i < m; i++) for (let j = 1; j < n; j++) dp[j] += dp[j - 1];
          return String(dp[n - 1]);
        }
      ),
  },
  {
    match: (s) => /min[\s_-]?cost[\s_-]?climbing[\s_-]?stairs/i.test(s),
    generate: () =>
      pack(
        [[10, 15, 20], [1, 100, 1, 1, 1, 100, 1, 1, 100, 1], [0, 0], [5, 10], [0, 1, 2, 2], [10, 10, 10, 10], [1, 2, 3], [0, 0, 0, 1], Array.from({ length: 30 }, (_, i) => i + 1), [20, 10, 5, 15]],
        (a) => `cost = ${JSON.stringify(a)}`,
        (c) => {
          let a = 0, b = 0;
          for (let i = 2; i <= c.length; i++) [a, b] = [b, Math.min(b + c[i - 1], a + c[i - 2])];
          return String(b);
        }
      ),
  },
  {
    match: (s) => /jump[\s_-]?game/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [[2, 3, 1, 1, 4], [3, 2, 1, 0, 4], [0], [1], [2, 0, 0], [1, 0, 1], [0, 2, 3], [5, 0, 0, 0, 0], Array.from({ length: 30 }, () => 1), [2, 5, 0, 0]],
        (a) => `nums = ${JSON.stringify(a)}`,
        (a) => {
          let reach = 0;
          for (let i = 0; i < a.length; i++) {
            if (i > reach) return "false";
            reach = Math.max(reach, i + a[i]);
          }
          return "true";
        }
      ),
  },
  {
    match: (s) => /assign[\s_-]?cookies/i.test(s),
    generate: () =>
      pack(
        [
          { g: [1, 2, 3], s: [1, 1] },
          { g: [1, 2], s: [1, 2, 3] },
          { g: [1], s: [] },
          { g: [5], s: [5] },
          { g: [10, 9, 8, 7], s: [5, 6, 7, 8] },
          { g: [2, 2, 2], s: [2, 2] },
          { g: [1, 1, 1], s: [1, 1, 1] },
          { g: [3, 4], s: [1, 2] },
          { g: Array.from({ length: 20 }, (_, i) => i + 1), s: Array.from({ length: 20 }, (_, i) => i + 1) },
          { g: [2, 4, 6], s: [1, 3, 5] },
        ],
        (x) => `g = ${JSON.stringify(x.g)}, s = ${JSON.stringify(x.s)}`,
        ({ g, s }) => {
          const ga = [...g].sort((a, b) => a - b), sa = [...s].sort((a, b) => a - b);
          let i = 0, j = 0;
          while (i < ga.length && j < sa.length) { if (sa[j] >= ga[i]) i++; j++; }
          return String(i);
        }
      ),
  },

  // === MATHEMATICS ===
  {
    match: (s) => /power[\s_-]?of[\s_-]?two/i.test(s),
    generate: () =>
      pack(
        [1, 16, 3, 0, -16, 2, 1024, 1023, 1073741824, 2147483647],
        (n) => `n = ${n}`,
        (n) => (n > 0 && (n & (n - 1)) === 0 ? "true" : "false")
      ),
  },
  {
    match: (s) => /power[\s_-]?of[\s_-]?three/i.test(s),
    generate: () =>
      pack(
        [27, 0, -1, 9, 1, 3, 45, 243, 1162261467, 1162261466],
        (n) => `n = ${n}`,
        (n) => (n > 0 && 1162261467 % n === 0 ? "true" : "false")
      ),
  },
  {
    match: (s) => /happy[\s_-]?number/i.test(s),
    generate: () =>
      pack(
        [19, 2, 1, 7, 4, 10, 100, 23, 99, 1111111],
        (n) => `n = ${n}`,
        (n) => {
          const seen = new Set<number>();
          let x = n;
          while (x !== 1 && !seen.has(x)) {
            seen.add(x);
            x = String(x).split("").reduce((a, d) => a + Number(d) ** 2, 0);
          }
          return x === 1 ? "true" : "false";
        }
      ),
  },
  {
    match: (s) => /count[\s_-]?primes/i.test(s),
    generate: () =>
      pack(
        [10, 0, 1, 2, 3, 20, 50, 100, 500, 1000],
        (n) => `n = ${n}`,
        (n) => {
          if (n <= 2) return "0";
          const isP = Array(n).fill(true);
          isP[0] = isP[1] = false;
          for (let i = 2; i * i < n; i++) if (isP[i]) for (let j = i * i; j < n; j += i) isP[j] = false;
          return String(isP.filter(Boolean).length);
        }
      ),
  },
  {
    match: (s) => /add[\s_-]?digits/i.test(s),
    generate: () =>
      pack(
        [38, 0, 9, 1, 10, 99, 12345, 999999, 2147483647, 5555],
        (n) => `num = ${n}`,
        (n) => (n === 0 ? "0" : String(1 + ((n - 1) % 9)))
      ),
  },
  {
    match: (s) => /number[\s_-]?of[\s_-]?1[\s_-]?bits/i.test(s),
    generate: () =>
      pack(
        [11, 128, 2147483645, 0, 1, 7, 15, 255, 1023, 2147483647],
        (n) => `n = ${n}`,
        (n) => String(n.toString(2).split("").filter((c) => c === "1").length)
      ),
  },
  {
    match: (s) => /counting[\s_-]?bits/i.test(s),
    generate: () =>
      pack(
        [2, 5, 0, 1, 3, 4, 8, 10, 15, 32],
        (n) => `n = ${n}`,
        (n) => JSON.stringify(Array.from({ length: n + 1 }, (_, i) => i.toString(2).split("").filter((c) => c === "1").length))
      ),
  },
  {
    match: (s) => /hamming[\s_-]?distance/i.test(s),
    generate: () =>
      pack(
        [
          { x: 1, y: 4 },
          { x: 3, y: 1 },
          { x: 0, y: 0 },
          { x: 7, y: 7 },
          { x: 0, y: 15 },
          { x: 1023, y: 0 },
          { x: 42, y: 24 },
          { x: 100, y: 200 },
          { x: 2147483647, y: 0 },
          { x: 123, y: 456 },
        ],
        (v) => `x = ${v.x}, y = ${v.y}`,
        ({ x, y }) => String((x ^ y).toString(2).split("").filter((c) => c === "1").length)
      ),
  },
  {
    match: (s) => /pascals[\s_-]?triangle/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [5, 1, 2, 3, 4, 6, 7, 8, 9, 10],
        (n) => `numRows = ${n}`,
        (n) => {
          const res: number[][] = [];
          for (let i = 0; i < n; i++) {
            const row = Array(i + 1).fill(1);
            for (let j = 1; j < i; j++) row[j] = res[i - 1][j - 1] + res[i - 1][j];
            res.push(row);
          }
          return JSON.stringify(res);
        }
      ),
  },
  {
    name: "Factorial Trailing Zeroes",
    match: (s) => /factorial[\s_-]?trailing[\s_-]?zeroes/i.test(s),
    generate: () =>
      pack(
        [3, 5, 0, 10, 25, 30, 100, 1000, 5000, 10000],
        (n) => `n = ${n}`,
        (n) => {
          let c = 0, x = n;
          while (x >= 5) { x = Math.floor(x / 5); c += x; }
          return String(c);
        }
      ),
  },
  // === ADDITIONAL REQUESTED DSA ORACLES ===
  {
    name: "Rotate Image",
    match: (s) => /rotate[\s_-]?image/i.test(s),
    generate: (seed) => {
      const rotateClockwise = (mat: number[][]): number[][] => {
        const n = mat.length;
        const copy = mat.map((row) => [...row]);
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            const tmp = copy[i][j];
            copy[i][j] = copy[j][i];
            copy[j][i] = tmp;
          }
        }
        for (let i = 0; i < n; i++) copy[i].reverse();
        return copy;
      };
      const mkGrid = (n: number, fn: (r: number, c: number) => number) =>
        Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => fn(r, c)));
      const cases = [
        { m: [[1, 2, 3], [4, 5, 6], [7, 8, 9]], cat: "normal_3x3" },
        { m: [[5, 1, 9, 11], [2, 4, 8, 10], [13, 3, 6, 7], [15, 14, 12, 16]], cat: "normal_4x4" },
        { m: [[1]], cat: "boundary_min_1x1" },
        { m: [[1, 2], [3, 4]], cat: "edge_2x2" },
        { m: [[-1000, 1000], [1000, -1000]], cat: "boundary_extremes" },
        { m: [[-5, -2, 0], [3, -1, 4], [7, -8, 9]], cat: "negatives" },
        { m: [[7, 7, 7], [7, 7, 7], [7, 7, 7]], cat: "duplicates" },
        { m: mkGrid(5, (r, c) => r * 5 + c - 12), cat: "special_5x5" },
        { m: mkGrid(6, (r, c) => ((r * 7 + c * 13 + seed) % 2001) - 1000), cat: "random_6x6" },
        { m: mkGrid(20, (r, c) => ((r * 20 + c) % 2001) - 1000), cat: "boundary_max_20x20" },
      ];
      return cases.map((c, idx) =>
        makeCase(idx, c.cat, `matrix = ${JSON.stringify(c.m)}`, JSON.stringify(rotateClockwise(c.m)))
      );
    },
  },
  {
    name: "String Compression",
    match: (s) => /string[\s_-]?compression/i.test(s),
    generate: () =>
      pack(
        [
          ["a", "a", "b", "b", "c", "c", "c"],
          ["a"],
          ["a", "b", "b", "b", "b", "b", "b", "b", "b", "b", "b", "b", "b"],
          ["a", "b", "c"],
          ["z", "z", "z", "z", "z"],
          ["1", "1", "2", "3", "3", "3"],
          ["x", "x", "y", "y", "x", "x"],
          Array(12).fill("k"),
          ["!", "!", "@", "#"],
          ["a", "a", "a", "b", "c", "c"],
        ],
        (chars) => `chars = ${JSON.stringify(chars)}`,
        (chars) => {
          let write = 0, read = 0;
          const a = [...chars];
          while (read < a.length) {
            const ch = a[read];
            let count = 0;
            while (read < a.length && a[read] === ch) { read++; count++; }
            a[write++] = ch;
            if (count > 1) {
              for (const d of String(count)) a[write++] = d;
            }
          }
          return String(write);
        }
      ),
  },
  {
    name: "Reverse Words in a String",
    match: (s) => /reverse[\s_-]?words[\s_-]?in[\s_-]?a[\s_-]?string/i.test(s) && !/\bii\b|\biii\b/i.test(s),
    generate: () =>
      pack(
        [
          "the sky is blue",
          "  hello world  ",
          "a good   example",
          "single",
          "  a  ",
          "one two three four five",
          "123 456 789",
          "Alice   Bob  Charlie",
          "   leading and trailing   ",
          "word1   word2",
        ],
        (s) => `s = ${JSON.stringify(s)}`,
        (s) => JSON.stringify(s.trim().split(/\s+/).reverse().join(" "))
      ),
  },
  {
    name: "Linked List Cycle",
    match: (s) => /linked[\s_-]?list[\s_-]?cycle/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [
          { h: [3, 2, 0, -4], pos: 1 },
          { h: [1, 2], pos: 0 },
          { h: [1], pos: -1 },
          { h: [], pos: -1 },
          { h: [1], pos: 0 },
          { h: [1, 2, 3, 4, 5], pos: 4 },
          { h: [1, 2, 3, 4, 5], pos: -1 },
          { h: [-10, -20, -30], pos: 1 },
          { h: [0, 0, 0], pos: 2 },
          { h: Array.from({ length: 30 }, (_, i) => i), pos: 15 },
        ],
        (x) => `head = ${JSON.stringify(x.h)}, pos = ${x.pos}`,
        (x) => String(x.pos >= 0 && x.pos < x.h.length)
      ),
  },
  {
    name: "Remove Nth Node From End of List",
    match: (s) => /remove[\s_-]?nth[\s_-]?node[\s_-]?from[\s_-]?end/i.test(s),
    generate: () =>
      pack(
        [
          { h: [1, 2, 3, 4, 5], n: 2 },
          { h: [1], n: 1 },
          { h: [1, 2], n: 1 },
          { h: [1, 2], n: 2 },
          { h: [10, 20, 30, 40], n: 4 },
          { h: [5, 5, 5], n: 2 },
          { h: [-1, -2, -3], n: 1 },
          { h: [0, 1, 2, 3], n: 3 },
          { h: [9, 8, 7, 6, 5, 4], n: 1 },
          { h: [1, 2, 3, 4, 5, 6, 7], n: 7 },
        ],
        (x) => `head = ${JSON.stringify(x.h)}, n = ${x.n}`,
        (x) => {
          const out = [...x.h];
          out.splice(out.length - x.n, 1);
          return JSON.stringify(out);
        }
      ),
  },
  {
    name: "Min Stack",
    match: (s) => /min[\s_-]?stack/i.test(s),
    generate: () =>
      pack(
        [
          { ops: ["MinStack", "push", "push", "push", "getMin", "pop", "top", "getMin"], args: [[], [-2], [0], [-3], [], [], [], []] },
          { ops: ["MinStack", "push", "getMin", "top"], args: [[], [5], [], []] },
          { ops: ["MinStack", "push", "push", "getMin", "pop", "getMin"], args: [[], [1], [1], [], [], []] },
          { ops: ["MinStack", "push", "push", "push", "getMin", "pop", "getMin", "pop", "getMin"], args: [[], [3], [2], [1], [], [], [], [], []] },
          { ops: ["MinStack", "push", "push", "getMin", "pop", "top"], args: [[], [-2147483648], [2147483647], [], [], []] },
          { ops: ["MinStack", "push", "push", "pop", "push", "getMin"], args: [[], [10], [5], [], [2], []] },
          { ops: ["MinStack", "push", "top", "getMin"], args: [[], [0], [], []] },
          { ops: ["MinStack", "push", "push", "push", "top", "getMin"], args: [[], [-1], [-5], [-3], [], []] },
          { ops: ["MinStack", "push", "push", "getMin", "push", "getMin"], args: [[], [4], [2], [], [1], []] },
          { ops: ["MinStack", "push", "push", "pop", "getMin"], args: [[], [7], [8], [], []] },
        ],
        (x) => `ops = ${JSON.stringify(x.ops)}, args = ${JSON.stringify(x.args)}`,
        (x) => {
          const stk: number[] = [];
          const mins: number[] = [];
          const res: (number | null)[] = [];
          for (let i = 0; i < x.ops.length; i++) {
            const op = x.ops[i];
            if (op === "MinStack") {
              res.push(null);
            } else if (op === "push") {
              const v = x.args[i][0];
              stk.push(v);
              mins.push(mins.length ? Math.min(mins[mins.length - 1], v) : v);
              res.push(null);
            } else if (op === "pop") {
              stk.pop();
              mins.pop();
              res.push(null);
            } else if (op === "top") {
              res.push(stk[stk.length - 1]);
            } else if (op === "getMin") {
              res.push(mins[mins.length - 1]);
            }
          }
          return JSON.stringify(res);
        }
      ),
  },
  {
    name: "Find First and Last Position of Element in Sorted Array",
    match: (s) => /find[\s_-]?first[\s_-]?and[\s_-]?last[\s_-]?position/i.test(s),
    generate: () =>
      pack(
        [
          { a: [5, 7, 7, 8, 8, 10], t: 8 },
          { a: [5, 7, 7, 8, 8, 10], t: 6 },
          { a: [], t: 0 },
          { a: [1], t: 1 },
          { a: [1], t: 2 },
          { a: [2, 2, 2, 2, 2], t: 2 },
          { a: [-10, -5, -5, 0, 3], t: -5 },
          { a: [1, 2, 3, 4, 5], t: 1 },
          { a: [1, 2, 3, 4, 5], t: 5 },
          { a: Array.from({ length: 40 }, (_, i) => Math.floor(i / 4)), t: 5 },
        ],
        (x) => `nums = ${JSON.stringify(x.a)}, target = ${x.t}`,
        (x) => JSON.stringify([x.a.indexOf(x.t), x.a.lastIndexOf(x.t)])
      ),
  },
  {
    name: "Word Break",
    match: (s) => /word[\s_-]?break/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [
          { s: "leetcode", d: ["leet", "code"] },
          { s: "applepenapple", d: ["apple", "pen"] },
          { s: "catsandog", d: ["cats", "dog", "sand", "and", "cat"] },
          { s: "a", d: ["a"] },
          { s: "a", d: ["b"] },
          { s: "aaaaaaa", d: ["aaaa", "aaa"] },
          { s: "aaaaaaa", d: ["aaaa", "aa"] },
          { s: "cars", d: ["car", "ca", "rs"] },
          { s: "goalspecial", d: ["go", "goal", "goals", "special"] },
          { s: "bb", d: ["a", "b", "bbb", "bbbb"] },
        ],
        (x) => `s = ${JSON.stringify(x.s)}, wordDict = ${JSON.stringify(x.d)}`,
        (x) => {
          const set = new Set(x.d);
          const dp = Array(x.s.length + 1).fill(false);
          dp[0] = true;
          for (let i = 1; i <= x.s.length; i++) {
            for (let j = 0; j < i; j++) {
              if (dp[j] && set.has(x.s.slice(j, i))) { dp[i] = true; break; }
            }
          }
          return String(dp[x.s.length]);
        }
      ),
  },
  {
    name: "Binary Tree Level Order Traversal",
    match: (s) => /binary[\s_-]?tree[\s_-]?level[\s_-]?order[\s_-]?traversal/i.test(s) && !/\bii\b/i.test(s),
    generate: () =>
      pack(
        [
          [3, 9, 20, null, null, 15, 7],
          [1],
          [],
          [1, 2, 3, 4, 5],
          [1, null, 2, null, 3],
          [1, 2, null, 3, null, 4],
          [-10, 9, 20, null, null, 15, 7],
          [5, 5, 5, 5, 5, 5, 5],
          [1, 2, 3, 4, null, null, 5],
          [10, 5, 15, 2, 7, 12, 20],
        ],
        (root) => `root = ${JSON.stringify(root)}`,
        (root) => {
          if (!root.length || root[0] === null) return "[]";
          type Node = { val: number; left: Node | null; right: Node | null };
          const nodes: (Node | null)[] = root.map((v) => (v === null ? null : { val: v, left: null, right: null }));
          let kid = 1;
          for (let i = 0; i < nodes.length && kid < nodes.length; i++) {
            if (nodes[i]) {
              if (kid < nodes.length) nodes[i]!.left = nodes[kid++];
              if (kid < nodes.length) nodes[i]!.right = nodes[kid++];
            }
          }
          const res: number[][] = [];
          const q: Node[] = [nodes[0]!];
          while (q.length) {
            const sz = q.length;
            const lvl: number[] = [];
            for (let i = 0; i < sz; i++) {
              const cur = q.shift()!;
              lvl.push(cur.val);
              if (cur.left) q.push(cur.left);
              if (cur.right) q.push(cur.right);
            }
            res.push(lvl);
          }
          return JSON.stringify(res);
        }
      ),
  },
  {
    name: "Flood Fill",
    match: (s) => /flood[\s_-]?fill/i.test(s),
    generate: () =>
      pack(
        [
          { img: [[1, 1, 1], [1, 1, 0], [1, 0, 1]], sr: 1, sc: 1, c: 2 },
          { img: [[0, 0, 0], [0, 0, 0]], sr: 0, sc: 0, c: 0 },
          { img: [[0]], sr: 0, sc: 0, c: 5 },
          { img: [[1, 2, 1], [2, 1, 2], [1, 2, 1]], sr: 1, sc: 1, c: 9 },
          { img: [[2, 2, 2], [2, 2, 2]], sr: 0, sc: 1, c: 3 },
          { img: [[1, 0, 1], [0, 1, 0], [1, 0, 1]], sr: 0, sc: 0, c: 4 },
          { img: [[3, 3, 1], [3, 1, 1], [1, 1, 2]], sr: 1, sc: 1, c: 7 },
          { img: [[0, 1], [1, 0]], sr: 0, sc: 1, c: 8 },
          { img: [[5, 5, 5, 5], [5, 1, 1, 5], [5, 5, 5, 5]], sr: 0, sc: 0, c: 6 },
          { img: [[1, 1, 2, 2], [1, 2, 2, 3], [2, 2, 3, 3]], sr: 1, sc: 2, c: 9 },
        ],
        (x) => `image = ${JSON.stringify(x.img)}, sr = ${x.sr}, sc = ${x.sc}, color = ${x.c}`,
        (x) => {
          const g = x.img.map((r) => [...r]);
          const orig = g[x.sr][x.sc];
          if (orig === x.c) return JSON.stringify(g);
          const R = g.length, C = g[0].length;
          const dfs = (r: number, c: number) => {
            if (r < 0 || r >= R || c < 0 || c >= C || g[r][c] !== orig) return;
            g[r][c] = x.c;
            dfs(r + 1, c); dfs(r - 1, c); dfs(r, c + 1); dfs(r, c - 1);
          };
          dfs(x.sr, x.sc);
          return JSON.stringify(g);
        }
      ),
  },
  {
    name: "Clone Graph",
    match: (s) => /clone[\s_-]?graph/i.test(s),
    generate: () =>
      pack(
        [
          [[2, 4], [1, 3], [2, 4], [1, 3]],
          [[]],
          [],
          [[2], [1]],
          [[2, 3], [1, 3], [1, 2]],
          [[2, 3, 4], [1], [1], [1]],
          [[2], [1, 3], [2, 4], [3]],
          [[2, 5], [1, 3], [2, 4], [3, 5], [4, 1]],
          [[2, 3], [1, 4], [1, 4], [2, 3]],
          [[2, 3, 4, 5], [1], [1], [1], [1]],
        ],
        (adj) => `adjList = ${JSON.stringify(adj)}`,
        (adj) => JSON.stringify(adj.map((nbrs) => [...nbrs]))
      ),
  },
];
