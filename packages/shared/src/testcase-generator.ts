import { EXTRA_DSA_ORACLES } from "./oracles-dsa";

export type TestCaseSource = "original_sample" | "examforge_generated" | "teacher_added";
export type ValidationConfidenceStatus =
  | "Oracle Verified"
  | "Reference Solution Verified"
  | "Needs Manual Validation"
  | "Unsupported Problem";

export interface GeneratedTestCase {
  input: string;
  expectedOutput: string;
  isSample: boolean;
  isHidden: boolean;
  source: TestCaseSource;
  category: string;
  validated: boolean;
  weight: number;
  groupName: string;
  explanation?: string;
}

export interface ExtractedProblemContent {
  statement: string;
  constraints?: string;
  ioFormat?: string;
  samples: GeneratedTestCase[];
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<\/(?:div|pre|tr)>/gi, "\n")
      .replace(/<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractProblemDetailsFromHtml(html: string, fallbackUrl: string): ExtractedProblemContent {
  const cleanText = stripTags(html);

  const constMatch = cleanText.match(/Constraints:\s*\n+([\s\S]*?)(?=\n+(?:Follow[- ]?up|Note|Example)|$)/i);
  const constraints = constMatch?.[1]?.trim();

  const inFmtMatch = cleanText.match(/Input(?:\s+Format)?:\s*\n([\s\S]*?)(?=\n(?:Output(?:\s+Format)?|Constraints|Sample|Example):)/i);
  const outFmtMatch = cleanText.match(/Output(?:\s+Format)?:\s*\n([\s\S]*?)(?=\n(?:Constraints|Sample|Example|Explanation):)/i);
  const ioFormat =
    [
      inFmtMatch ? `Input Format: ${inFmtMatch[1].trim()}` : "",
      outFmtMatch ? `Output Format: ${outFmtMatch[1].trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n") || undefined;

  const samples: GeneratedTestCase[] = [];
  const exRegex =
    /Input:\s*([^\n]+(?:\n(?!Output:|Explanation:|Example|Constraints)[^\n]+)*)\s*\nOutput:\s*([^\n]+(?:\n(?!Explanation:|Input:|Example|Constraints)[^\n]+)*)(?:\s*\nExplanation:\s*([^\n]+))?/gi;
  let m: RegExpExecArray | null;
  while ((m = exRegex.exec(cleanText)) !== null && samples.length < 5) {
    const inp = m[1].trim();
    const out = m[2].trim();
    if (inp && out) {
      samples.push({
        input: inp,
        expectedOutput: out,
        isSample: true,
        isHidden: false,
        source: "original_sample",
        category: "sample",
        validated: true,
        weight: 1,
        groupName: "original_sample",
        explanation: m[3]?.trim(),
      });
    }
  }

  return {
    statement: `${cleanText}\n\nAttribution: ${fallbackUrl}`.trim(),
    constraints,
    ioFormat,
    samples,
  };
}

function seededRand(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function mkHidden(idx: number, category: string, input: string, expectedOutput: string): GeneratedTestCase {
  return {
    input,
    expectedOutput,
    isSample: false,
    isHidden: true,
    source: "examforge_generated",
    category,
    validated: true,
    weight: 2,
    groupName: "examforge_generated",
    explanation: `ExamForge Generated Hidden Test #${idx + 1} (${category})`,
  };
}

interface OracleSpec {
  name?: string;
  match: (slugOrTitle: string) => boolean;
  generate: (seed: number) => GeneratedTestCase[];
}

function inferOracleName(slugOrTitle: string, oracle: { name?: string; match: (s: string) => boolean }): string {
  if (oracle.name) return oracle.name;
  const cleaned = slugOrTitle
    .replace(/https?:\/\/[^\s]+/gi, (u) => {
      const m = u.match(/\/(?:problems|challenges)\/([a-z0-9_-]+)/i);
      return m ? m[1] : u;
    })
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned) {
    return cleaned
      .split(" ")
      .slice(0, 8)
      .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
      .join(" ");
  }
  return "Built-in DSA Oracle";
}

const PROBLEM_ORACLES: OracleSpec[] = [
  {
    name: "Two Sum",
    match: (s) => /two[\s_-]?sum/i.test(s) && !/\bii\b|input[\s_-]?array[\s_-]?is[\s_-]?sorted/i.test(s),
    generate: (seed) => {
      const solve = (nums: number[], target: number): string => {
        const seen = new Map<number, number>();
        for (let i = 0; i < nums.length; i++) {
          const need = target - nums[i];
          if (seen.has(need)) return JSON.stringify([seen.get(need)!, i]);
          seen.set(nums[i], i);
        }
        throw new Error("No valid pair");
      };
      const rnd = seededRand(seed);
      const raw: { nums: number[]; target: number; cat: string }[] = [
        { nums: [2, 7, 11, 15], target: 9, cat: "normal" },
        { nums: [3, 2, 4], target: 6, cat: "normal" },
        { nums: [3, 3], target: 6, cat: "duplicates" },
        { nums: [1, 5, 5, 9], target: 10, cat: "duplicates" },
        { nums: [-3, 4, 3, 90], target: 0, cat: "negatives" },
        { nums: [-10, -20, -30, -40], target: -50, cat: "negatives" },
        { nums: [1, 2], target: 3, cat: "boundary_min" },
        { nums: [1000000000, -1000000000, 7], target: 0, cat: "boundary_max" },
        { nums: [0, 4, 3, 0], target: 0, cat: "special_zeroes" },
        { nums: Array.from({ length: 100 }, (_, i) => (i === 0 ? 13 : i === 99 ? 87 : i * 2 + 1000)), target: 100, cat: "large" },
      ];
      for (let r = 1; r <= 2; r++) {
        const len = 8 + Math.floor(rnd() * 8);
        const arr = Array.from({ length: len }, (_, i) => (i + 1) * 10 + Math.floor(rnd() * 5));
        raw.push({ nums: arr, target: arr[1] + arr[len - 2], cat: `random_${r}` });
      }
      return raw.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.nums)}, target = ${c.target}`, solve(c.nums, c.target)));
    },
  },
  {
    match: (s) => /palindrome[\s_-]?number/i.test(s),
    generate: (seed) => {
      const solve = (x: number) => (x >= 0 && String(x) === String(x).split("").reverse().join("") ? "true" : "false");
      const rnd = seededRand(seed);
      const inputs = [
        { x: 121, cat: "normal" },
        { x: 123, cat: "normal" },
        { x: 0, cat: "boundary_min" },
        { x: 7, cat: "edge_single_digit" },
        { x: -121, cat: "negatives" },
        { x: -1, cat: "negatives" },
        { x: 10, cat: "special_trailing_zero" },
        { x: 1221, cat: "special_even_digits" },
        { x: 2147447412, cat: "boundary_max" },
        { x: 2147483647, cat: "large" },
        { x: Number(`${Math.floor(rnd() * 900) + 100}${Math.floor(rnd() * 9) + 1}`), cat: "random_1" },
        { x: 123454321, cat: "random_2" },
      ];
      return inputs.map((c, idx) => mkHidden(idx, c.cat, `x = ${c.x}`, solve(c.x)));
    },
  },
  {
    match: (s) => /valid[\s_-]?parentheses/i.test(s),
    generate: () => {
      const solve = (s: string): string => {
        const st: string[] = [];
        const map: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
        for (const ch of s) {
          if (ch === "(" || ch === "[" || ch === "{") st.push(ch);
          else if (st.pop() !== map[ch]) return "false";
        }
        return st.length === 0 ? "true" : "false";
      };
      const cases = [
        { s: "()", cat: "normal" },
        { s: "()[]{}", cat: "normal" },
        { s: "(]", cat: "edge" },
        { s: "[", cat: "boundary_min" },
        { s: "]", cat: "boundary_min" },
        { s: "([)]", cat: "special_interleaved" },
        { s: "{[]}", cat: "special_nested" },
        { s: "((((()))))", cat: "duplicates" },
        { s: "((()))[]{}{[()]}", cat: "large" },
        { s: "(((", cat: "edge_unclosed" },
        { s: "{[()()]}", cat: "random_1" },
        { s: "{[(])}", cat: "random_2" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `s = "${c.s}"`, solve(c.s)));
    },
  },
  {
    match: (s) => /maximum[\s_-]?subarray/i.test(s),
    generate: (seed) => {
      const solve = (nums: number[]): string => {
        let best = nums[0], cur = nums[0];
        for (let i = 1; i < nums.length; i++) {
          cur = Math.max(nums[i], cur + nums[i]);
          best = Math.max(best, cur);
        }
        return String(best);
      };
      const rnd = seededRand(seed);
      const cases = [
        { nums: [-2, 1, -3, 4, -1, 2, 1, -5, 4], cat: "normal" },
        { nums: [5, 4, -1, 7, 8], cat: "normal" },
        { nums: [1], cat: "boundary_min" },
        { nums: [-5], cat: "boundary_min_negative" },
        { nums: [-3, -2, -5, -1], cat: "negatives" },
        { nums: [2, 2, 2, 2], cat: "duplicates" },
        { nums: [0, 0, -1, 0], cat: "special_zeroes" },
        { nums: [10000, -1, 10000], cat: "boundary_max" },
        { nums: Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? 10 : -3)), cat: "large" },
        { nums: Array.from({ length: 10 }, () => Math.floor(rnd() * 40) - 20), cat: "random_1" },
        { nums: Array.from({ length: 12 }, () => Math.floor(rnd() * 40) - 20), cat: "random_2" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.nums)}`, solve(c.nums)));
    },
  },
  {
    match: (s) => /best[\s_-]?time[\s_-]?to[\s_-]?buy[\s_-]?and[\s_-]?sell[\s_-]?stock/i.test(s),
    generate: (seed) => {
      const solve = (prices: number[]): string => {
        let minP = prices[0], best = 0;
        for (const p of prices) {
          minP = Math.min(minP, p);
          best = Math.max(best, p - minP);
        }
        return String(best);
      };
      const rnd = seededRand(seed);
      const cases = [
        { p: [7, 1, 5, 3, 6, 4], cat: "normal" },
        { p: [7, 6, 4, 3, 1], cat: "edge_decreasing" },
        { p: [5], cat: "boundary_min" },
        { p: [0, 10000], cat: "boundary_max" },
        { p: [3, 3, 3, 3], cat: "duplicates" },
        { p: [0, 0, 0], cat: "special_zeroes" },
        { p: [2, 4, 1], cat: "special_late_min" },
        { p: [1, 2, 3, 4, 5, 6], cat: "special_increasing" },
        { p: Array.from({ length: 60 }, (_, i) => (i === 59 ? 500 : 100 - (i % 20))), cat: "large" },
        { p: Array.from({ length: 10 }, () => Math.floor(rnd() * 100)), cat: "random_1" },
        { p: Array.from({ length: 12 }, () => Math.floor(rnd() * 100)), cat: "random_2" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `prices = ${JSON.stringify(c.p)}`, solve(c.p)));
    },
  },
  {
    match: (s) => /contains[\s_-]?duplicate/i.test(s),
    generate: (seed) => {
      const solve = (nums: number[]) => (new Set(nums).size !== nums.length ? "true" : "false");
      const rnd = seededRand(seed);
      const cases = [
        { a: [1, 2, 3, 1], cat: "normal" },
        { a: [1, 2, 3, 4], cat: "normal" },
        { a: [1], cat: "boundary_min" },
        { a: [0, 0], cat: "special_zeroes" },
        { a: [-5, -1, -5], cat: "negatives" },
        { a: [7, 7, 7, 7], cat: "duplicates" },
        { a: [-1000000000, 1000000000], cat: "boundary_max" },
        { a: Array.from({ length: 100 }, (_, i) => i), cat: "large_unique" },
        { a: [...Array.from({ length: 99 }, (_, i) => i), 0], cat: "large_dup" },
        { a: Array.from({ length: 10 }, () => Math.floor(rnd() * 15)), cat: "random_1" },
        { a: Array.from({ length: 10 }, () => Math.floor(rnd() * 50)), cat: "random_2" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.a)}`, solve(c.a)));
    },
  },
  {
    match: (s) => /single[\s_-]?number/i.test(s),
    generate: () => {
      const solve = (nums: number[]) => String(nums.reduce((a, b) => a ^ b, 0));
      const cases = [
        { a: [2, 2, 1], cat: "normal" },
        { a: [4, 1, 2, 1, 2], cat: "normal" },
        { a: [1], cat: "boundary_min" },
        { a: [0], cat: "special_zero" },
        { a: [-3, -3, -7], cat: "negatives" },
        { a: [-10, 5, -10], cat: "negatives_mixed" },
        { a: [30000, -30000, 30000], cat: "boundary_max" },
        { a: [9, 8, 7, 8, 9], cat: "duplicates" },
        { a: [...Array.from({ length: 20 }, (_, i) => i), ...Array.from({ length: 20 }, (_, i) => i), 999], cat: "large" },
        { a: [11, 22, 33, 22, 11], cat: "random_1" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.a)}`, solve(c.a)));
    },
  },
  {
    match: (s) => /plus[\s_-]?one/i.test(s),
    generate: () => {
      const solve = (digits: number[]) => {
        const res = [...digits];
        for (let i = res.length - 1; i >= 0; i--) {
          if (res[i] < 9) {
            res[i]++;
            return JSON.stringify(res);
          }
          res[i] = 0;
        }
        return JSON.stringify([1, ...res]);
      };
      const cases = [
        { d: [1, 2, 3], cat: "normal" },
        { d: [4, 3, 2, 1], cat: "normal" },
        { d: [0], cat: "boundary_min" },
        { d: [9], cat: "edge_carry" },
        { d: [9, 9, 9], cat: "special_all_nines" },
        { d: [1, 9, 9], cat: "special_partial_carry" },
        { d: [8, 9, 9], cat: "duplicates" },
        { d: [1, 0, 0, 0], cat: "special_zeroes" },
        { d: Array.from({ length: 50 }, () => 9), cat: "large_boundary_max" },
        { d: [5, 6, 7, 8, 9], cat: "random_1" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `digits = ${JSON.stringify(c.d)}`, solve(c.d)));
    },
  },
  {
    match: (s) => /valid[\s_-]?anagram/i.test(s),
    generate: () => {
      const solve = (s: string, t: string) =>
        s.split("").sort().join("") === t.split("").sort().join("") ? "true" : "false";
      const cases = [
        { s: "anagram", t: "nagaram", cat: "normal" },
        { s: "rat", t: "car", cat: "normal" },
        { s: "a", t: "a", cat: "boundary_min" },
        { s: "a", t: "b", cat: "boundary_min_diff" },
        { s: "ab", t: "a", cat: "edge_length_mismatch" },
        { s: "aaaa", t: "aaaa", cat: "duplicates" },
        { s: "aabbcc", t: "abcabc", cat: "duplicates_valid" },
        { s: "listen", t: "silent", cat: "special" },
        { s: "abcdefghijklmnopqrstuvwxyz", t: "zyxwvutsrqponmlkjihgfedcba", cat: "large" },
        { s: "examforge", t: "forgeexam", cat: "random_1" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `s = "${c.s}", t = "${c.t}"`, solve(c.s, c.t)));
    },
  },
  {
    match: (s) => /binary[\s_-]?search/i.test(s),
    generate: () => {
      const solve = (nums: number[], target: number) => {
        let l = 0, r = nums.length - 1;
        while (l <= r) {
          const m = (l + r) >> 1;
          if (nums[m] === target) return String(m);
          if (nums[m] < target) l = m + 1;
          else r = m - 1;
        }
        return "-1";
      };
      const cases = [
        { nums: [-1, 0, 3, 5, 9, 12], target: 9, cat: "normal" },
        { nums: [-1, 0, 3, 5, 9, 12], target: 2, cat: "normal_not_found" },
        { nums: [5], target: 5, cat: "boundary_min" },
        { nums: [5], target: -5, cat: "boundary_min_miss" },
        { nums: [-10, -5, -1], target: -5, cat: "negatives" },
        { nums: [0, 1, 2], target: 0, cat: "special_first" },
        { nums: [0, 1, 2], target: 2, cat: "special_last" },
        { nums: Array.from({ length: 100 }, (_, i) => i * 2), target: 198, cat: "large" },
        { nums: Array.from({ length: 100 }, (_, i) => i * 2), target: 199, cat: "large_miss" },
        { nums: [-9999, 0, 9999], target: 9999, cat: "boundary_max" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.nums)}, target = ${c.target}`, solve(c.nums, c.target)));
    },
  },
  {
    match: (s) => /climbing[\s_-]?stairs/i.test(s),
    generate: () => {
      const solve = (n: number) => {
        let a = 1, b = 1;
        for (let i = 2; i <= n; i++) [a, b] = [b, a + b];
        return String(b);
      };
      const ns = [
        { n: 2, cat: "normal" },
        { n: 3, cat: "normal" },
        { n: 1, cat: "boundary_min" },
        { n: 4, cat: "edge" },
        { n: 5, cat: "edge" },
        { n: 10, cat: "special" },
        { n: 20, cat: "large" },
        { n: 30, cat: "large" },
        { n: 40, cat: "large" },
        { n: 45, cat: "boundary_max" },
      ];
      return ns.map((c, idx) => mkHidden(idx, c.cat, `n = ${c.n}`, solve(c.n)));
    },
  },
  {
    match: (s) => /fizz[\s_-]?buzz/i.test(s),
    generate: () => {
      const solve = (n: number) =>
        JSON.stringify(
          Array.from({ length: n }, (_, i) => {
            const k = i + 1;
            return k % 15 === 0 ? "FizzBuzz" : k % 3 === 0 ? "Fizz" : k % 5 === 0 ? "Buzz" : String(k);
          })
        );
      const ns = [
        { n: 3, cat: "normal" },
        { n: 5, cat: "normal" },
        { n: 15, cat: "special_fizzbuzz" },
        { n: 1, cat: "boundary_min" },
        { n: 2, cat: "edge" },
        { n: 6, cat: "edge" },
        { n: 10, cat: "edge" },
        { n: 30, cat: "large" },
        { n: 45, cat: "large" },
        { n: 100, cat: "boundary_max" },
      ];
      return ns.map((c, idx) => mkHidden(idx, c.cat, `n = ${c.n}`, solve(c.n)));
    },
  },
  {
    match: (s) => /reverse[\s_-]?integer/i.test(s),
    generate: () => {
      const solve = (x: number) => {
        const sign = x < 0 ? -1 : 1;
        const rev = Number(String(Math.abs(x)).split("").reverse().join("")) * sign;
        return rev < -2147483648 || rev > 2147483647 ? "0" : String(rev);
      };
      const xs = [
        { x: 123, cat: "normal" },
        { x: -123, cat: "negatives" },
        { x: 120, cat: "special_trailing_zero" },
        { x: 0, cat: "boundary_min" },
        { x: 7, cat: "edge_single" },
        { x: -7, cat: "negatives_single" },
        { x: 1534236469, cat: "special_overflow" },
        { x: -2147483648, cat: "boundary_max_neg_overflow" },
        { x: 2147483647, cat: "boundary_max_pos_overflow" },
        { x: 1463847412, cat: "large_valid" },
      ];
      return xs.map((c, idx) => mkHidden(idx, c.cat, `x = ${c.x}`, solve(c.x)));
    },
  },
  {
    match: (s) => /missing[\s_-]?number/i.test(s),
    generate: () => {
      const solve = (nums: number[]) => {
        const n = nums.length;
        return String((n * (n + 1)) / 2 - nums.reduce((a, b) => a + b, 0));
      };
      const cases = [
        { a: [3, 0, 1], cat: "normal" },
        { a: [0, 1], cat: "edge_missing_n" },
        { a: [9, 6, 4, 2, 3, 5, 7, 0, 1], cat: "normal" },
        { a: [0], cat: "boundary_min" },
        { a: [1], cat: "boundary_min_zero_missing" },
        { a: [2, 1], cat: "edge" },
        { a: Array.from({ length: 50 }, (_, i) => i + 1), cat: "large_missing_0" },
        { a: Array.from({ length: 50 }, (_, i) => i), cat: "large_missing_n" },
        { a: Array.from({ length: 50 }, (_, i) => (i >= 25 ? i + 1 : i)), cat: "large_missing_mid" },
        { a: [4, 2, 1, 0], cat: "random_1" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.a)}`, solve(c.a)));
    },
  },
  {
    match: (s) => /move[\s_-]?zeroes/i.test(s),
    generate: () => {
      const solve = (nums: number[]) => {
        const nz = nums.filter((x) => x !== 0);
        return JSON.stringify([...nz, ...Array(nums.length - nz.length).fill(0)]);
      };
      const cases = [
        { a: [0, 1, 0, 3, 12], cat: "normal" },
        { a: [0], cat: "boundary_min" },
        { a: [1], cat: "boundary_min_nonzero" },
        { a: [0, 0, 0], cat: "special_all_zeroes" },
        { a: [1, 2, 3], cat: "edge_no_zeroes" },
        { a: [-5, 0, -2, 0], cat: "negatives" },
        { a: [2, 2, 0, 2, 0], cat: "duplicates" },
        { a: [0, 0, 0, 1], cat: "special_leading_zeroes" },
        { a: Array.from({ length: 40 }, (_, i) => (i % 3 === 0 ? 0 : i)), cat: "large" },
        { a: [5, 0, 4, 0, 3], cat: "random_1" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.a)}`, solve(c.a)));
    },
  },
  {
    match: (s) => /valid[\s_-]?palindrome/i.test(s),
    generate: () => {
      const solve = (s: string) => {
        const c = s.toLowerCase().replace(/[^a-z0-9]/g, "");
        return c === c.split("").reverse().join("") ? "true" : "false";
      };
      const cases = [
        { s: "A man, a plan, a canal: Panama", cat: "normal" },
        { s: "race a car", cat: "normal" },
        { s: " ", cat: "boundary_min_empty" },
        { s: "a", cat: "boundary_min_char" },
        { s: "0P", cat: "edge_alphanumeric" },
        { s: "12321", cat: "special_digits" },
        { s: ".,!?", cat: "special_punctuation" },
        { s: "aaaa", cat: "duplicates" },
        { s: "No lemon, no melon", cat: "special" },
        { s: "Madam, in Eden, I'm Adam", cat: "random_1" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `s = "${c.s}"`, solve(c.s)));
    },
  },
  {
    match: (s) => /majority[\s_-]?element/i.test(s),
    generate: () => {
      const solve = (nums: number[]) => {
        let cand = 0, cnt = 0;
        for (const x of nums) {
          if (cnt === 0) cand = x;
          cnt += x === cand ? 1 : -1;
        }
        return String(cand);
      };
      const cases = [
        { a: [3, 2, 3], cat: "normal" },
        { a: [2, 2, 1, 1, 1, 2, 2], cat: "normal" },
        { a: [1], cat: "boundary_min" },
        { a: [0, 0, 1], cat: "special_zeroes" },
        { a: [-5, -5, 2], cat: "negatives" },
        { a: [9, 9, 9, 9], cat: "duplicates" },
        { a: [-1000000000, -1000000000, 1], cat: "boundary_max" },
        { a: Array.from({ length: 51 }, (_, i) => (i < 26 ? 42 : i)), cat: "large" },
        { a: [7, 8, 7, 9, 7], cat: "random_1" },
        { a: [10, 20, 10, 10, 30], cat: "random_2" },
      ];
      return cases.map((c, idx) => mkHidden(idx, c.cat, `nums = ${JSON.stringify(c.a)}`, solve(c.a)));
    },
  },
  {
    match: (s) => /fibonacci[\s_-]?number/i.test(s),
    generate: () => {
      const solve = (n: number) => {
        if (n <= 1) return String(n);
        let a = 0, b = 1;
        for (let i = 2; i <= n; i++) [a, b] = [b, a + b];
        return String(b);
      };
      const ns = [
        { n: 2, cat: "normal" },
        { n: 3, cat: "normal" },
        { n: 4, cat: "normal" },
        { n: 0, cat: "boundary_min" },
        { n: 1, cat: "edge" },
        { n: 5, cat: "special" },
        { n: 10, cat: "special" },
        { n: 20, cat: "large" },
        { n: 25, cat: "large" },
        { n: 30, cat: "boundary_max" },
      ];
      return ns.map((c, idx) => mkHidden(idx, c.cat, `n = ${c.n}`, solve(c.n)));
    },
  },
  {
    match: (s) => /merge[\s_-]?sorted[\s_-]?array/i.test(s),
    generate: () => {
      const solve = (a: number[], m: number, b: number[], n: number) =>
        JSON.stringify([...a.slice(0, m), ...b.slice(0, n)].sort((x, y) => x - y));
      const cases = [
        { a: [1, 2, 3, 0, 0, 0], m: 3, b: [2, 5, 6], n: 3, cat: "normal" },
        { a: [1], m: 1, b: [], n: 0, cat: "boundary_min_empty_b" },
        { a: [0], m: 0, b: [1], n: 1, cat: "boundary_min_empty_a" },
        { a: [-5, -1, 0, 0], m: 2, b: [-3, 2], n: 2, cat: "negatives" },
        { a: [2, 2, 0, 0], m: 2, b: [2, 2], n: 2, cat: "duplicates" },
        { a: [4, 5, 6, 0, 0, 0], m: 3, b: [1, 2, 3], n: 3, cat: "special_disjoint" },
        { a: [1, 2, 3, 0, 0, 0], m: 3, b: [4, 5, 6], n: 3, cat: "special_ordered" },
        { a: [0, 0], m: 1, b: [0], n: 1, cat: "special_zeroes" },
        { a: [-1000000000, 0], m: 1, b: [1000000000], n: 1, cat: "boundary_max" },
        { a: [1, 3, 5, 7, 0, 0, 0], m: 4, b: [2, 4, 6], n: 3, cat: "random_1" },
      ];
      return cases.map((c, idx) =>
        mkHidden(idx, c.cat, `nums1 = ${JSON.stringify(c.a)}, m = ${c.m}, nums2 = ${JSON.stringify(c.b)}, n = ${c.n}`, solve(c.a, c.m, c.b, c.n))
      );
    },
  },
  {
    match: (s) => /sum[\s_-]?of[\s_-]?two|a[\s_-]?plus[\s_-]?b|solve[\s_-]?me[\s_-]?first/i.test(s),
    generate: (seed) => {
      const rnd = seededRand(seed);
      const pairs = [
        { a: 2, b: 3, cat: "normal" },
        { a: 10, b: 25, cat: "normal" },
        { a: 0, b: 0, cat: "boundary_min" },
        { a: -5, b: -8, cat: "negatives" },
        { a: -100, b: 100, cat: "special_zero_sum" },
        { a: 42, b: 42, cat: "duplicates" },
        { a: 1000000000, b: 1000000000, cat: "boundary_max" },
        { a: -1000000000, b: -1000000000, cat: "large_negative" },
        { a: Math.floor(rnd() * 1000), b: Math.floor(rnd() * 1000), cat: "random_1" },
        { a: Math.floor(rnd() * 5000) - 2500, b: Math.floor(rnd() * 5000) - 2500, cat: "random_2" },
      ];
      return pairs.map((p, idx) => mkHidden(idx, p.cat, `${p.a} ${p.b}`, String(p.a + p.b)));
    },
  },
];

export function generateProblemHiddenTests(
  slugOrTitle: string,
  seed = 20261217
): {
  cases: GeneratedTestCase[];
  oracleValidated: boolean;
  oracleName: string | null;
  validationStatus: ValidationConfidenceStatus;
  reason: string;
} {
  const normalized = slugOrTitle
    .replace(/https?:\/\/[^\s/]+\/(?:[^/]+\/)*(?:problems|challenges)\/([a-z0-9_-]+)\/?/gi, "$1 $&")
    .trim();

  for (const oracle of [...PROBLEM_ORACLES, ...EXTRA_DSA_ORACLES]) {
    if (oracle.match(normalized) || oracle.match(slugOrTitle)) {
      const cases = oracle.generate(seed);
      const oracleName = inferOracleName(slugOrTitle, oracle);
      return {
        cases,
        oracleValidated: true,
        oracleName,
        validationStatus: "Oracle Verified",
        reason: `Matched built-in oracle "${oracleName}" and generated ${cases.length} validated hidden test cases.`,
      };
    }
  }
  return {
    cases: [],
    oracleValidated: false,
    oracleName: null,
    validationStatus: "Needs Manual Validation",
    reason: `No built-in oracle matched "${slugOrTitle}". Provide a reference solution to validate against samples or add hidden test cases manually.`,
  };
}
