import { normalizeLineEndings, type NormalizedQuestion, type TestCaseItem } from "@exam/question-schema";

export interface ParsedNumericBounds {
  nMin: number;
  nMax: number;
  valMin: number;
  valMax: number;
  allowsEmpty: boolean;
  allowsNegative: boolean;
}

export interface TestGenOptions {
  count?: number;
  seed?: number;
  weight?: number;
}

function createMulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseUpperPower(expr: string): number | null {
  const pow = expr.match(/10\s*\^\s*(\d+)/);
  if (pow) return Math.pow(10, Math.min(9, Number(pow[1])));
  const num = Number(expr.replace(/,/g, ""));
  return Number.isFinite(num) ? num : null;
}

export function parseConstraintBounds(constraints: string): ParsedNumericBounds {
  const text = constraints || "";
  let nMin = 1;
  let nMax = 1000;
  let valMin = -1000;
  let valMax = 1000;

  const nMatch = text.match(/(-?\d+(?:\s*\^\s*\d+)?)\s*(?:<=|≤)\s*[nN]\s*(?:<=|≤)\s*(10\s*\^\s*\d+|\d+)/);
  if (nMatch) {
    const lo = parseUpperPower(nMatch[1]);
    const hi = parseUpperPower(nMatch[2]);
    if (lo !== null) nMin = Math.max(0, lo);
    if (hi !== null) nMax = Math.max(nMin, Math.min(hi, 10000));
  }

  const vMatch = text.match(/(-?10\s*\^\s*\d+|-?\d+)\s*(?:<=|≤)\s*[a-zA-Z_]\w*(?:\[i\])?\s*(?:<=|≤)\s*(10\s*\^\s*\d+|\d+)/);
  if (vMatch) {
    const negPow = vMatch[1].startsWith("-") ? -(parseUpperPower(vMatch[1].slice(1)) ?? 1000) : parseUpperPower(vMatch[1]);
    const hi = parseUpperPower(vMatch[2]);
    if (negPow !== null) valMin = negPow;
    if (hi !== null) valMax = Math.max(valMin, hi);
  }

  return {
    nMin,
    nMax,
    valMin,
    valMax,
    allowsEmpty: nMin === 0,
    allowsNegative: valMin < 0,
  };
}

function inferProblemKind(q: NormalizedQuestion): "string" | "two_ints" | "array" {
  const text = `${q.title}\n${q.description}\n${q.inputFormat}`.toLowerCase();
  if (/\b(string|palindrome|anagram|substring|characters|vowel|lowercase|uppercase)\b/.test(text)) {
    return "string";
  }
  if (/\b(two integers|a and b|sum of two|add two|pair of integers)\b/.test(text) && !/\barray\b/.test(text)) {
    return "two_ints";
  }
  return "array";
}

/**
 * Generates deterministic, constraint-aware hidden test inputs.
 * Never fabricates expected outputs: generated cases are marked UNVERIFIED (verified: false)
 * until a staff-provided or isolated reference solution computes & verifies expectedOutput.
 */
export function generateConstraintAwareTestCases(
  question: NormalizedQuestion,
  options: TestGenOptions = {}
): TestCaseItem[] {
  const count = Math.min(30, Math.max(1, options.count ?? 10));
  const seed = options.seed ?? 20261230;
  const weight = options.weight ?? 10;
  const rng = createMulberry32(seed);
  const bounds = parseConstraintBounds(question.constraints);
  const kind = inferProblemKind(question);

  const randInt = (lo: number, hi: number) =>
    Math.floor(rng() * (hi - lo + 1)) + lo;

  const existingInputs = new Set(
    [...question.sampleTestCases, ...question.hiddenTestCases].map((tc) =>
      normalizeLineEndings(tc.input)
    )
  );

  const candidates: { category: string; input: string }[] = [];

  if (kind === "two_ints") {
    const lo = Math.max(-1_000_000_000, bounds.valMin);
    const hi = Math.min(1_000_000_000, bounds.valMax);
    candidates.push(
      { category: "min_boundary", input: `${lo} ${lo}` },
      { category: "max_boundary", input: `${hi} ${hi}` },
      { category: "zero", input: `${lo <= 0 && hi >= 0 ? 0 : lo} ${lo <= 0 && hi >= 0 ? 0 : hi}` },
      { category: "mixed_sign", input: `${bounds.allowsNegative ? -1 : lo} ${hi > 0 ? 1 : hi}` }
    );
    for (let i = candidates.length; i < count + 4; i++) {
      candidates.push({
        category: "random",
        input: `${randInt(Math.max(-10000, lo), Math.min(10000, hi))} ${randInt(Math.max(-10000, lo), Math.min(10000, hi))}`,
      });
    }
  } else if (kind === "string") {
    const alpha = "abcdefghijklmnopqrstuvwxyz";
    const mkStr = (len: number) =>
      Array.from({ length: len }, () => alpha[randInt(0, alpha.length - 1)]).join("");
    candidates.push(
      { category: "single_char", input: "a" },
      { category: "palindrome", input: "racecar" },
      { category: "duplicates", input: "aaaaaa" },
      { category: "mixed", input: "abacaba" }
    );
    for (let i = candidates.length; i < count + 4; i++) {
      candidates.push({ category: "random", input: mkStr(randInt(3, 25)) });
    }
  } else {
    const nLo = Math.max(1, bounds.nMin);
    const nHi = Math.min(50, Math.max(nLo, bounds.nMax));
    const vLo = Math.max(-100000, bounds.valMin);
    const vHi = Math.min(100000, bounds.valMax);
    const zeroOrLo = vLo <= 0 && vHi >= 0 ? 0 : vLo;

    if (bounds.allowsEmpty) {
      candidates.push({ category: "empty", input: "0\n" });
    }
    candidates.push(
      { category: "single_element", input: `1\n${zeroOrLo}` },
      { category: "all_duplicates", input: `5\n${Array(5).fill(Math.min(7, vHi)).join(" ")}` },
      { category: "sorted_asc", input: `6\n${Array.from({ length: 6 }, (_, i) => Math.min(vHi, Math.max(vLo, i + 1))).join(" ")}` },
      { category: "sorted_desc", input: `6\n${Array.from({ length: 6 }, (_, i) => Math.min(vHi, Math.max(vLo, 6 - i))).join(" ")}` },
      { category: "boundary_extremes", input: `2\n${vLo} ${vHi}` }
    );
    if (bounds.allowsNegative) {
      candidates.push({
        category: "all_negative",
        input: `4\n${Array.from({ length: 4 }, (_, i) => Math.max(vLo, -(i + 1))).join(" ")}`,
      });
    }
    for (let i = candidates.length; i < count + 6; i++) {
      const n = i === count ? Math.min(nHi, 50) : randInt(nLo, Math.min(15, nHi));
      const arr = Array.from({ length: n }, () => randInt(Math.max(-1000, vLo), Math.min(1000, vHi)));
      candidates.push({ category: i === count ? "large" : "random", input: `${n}\n${arr.join(" ")}` });
    }
  }

  const generated: TestCaseItem[] = [];
  for (let i = 0; i < candidates.length && generated.length < count; i++) {
    const normInput = normalizeLineEndings(candidates[i].input);
    if (existingInputs.has(normInput)) continue;
    existingInputs.add(normInput);
    generated.push({
      id: `gen-${generated.length + 1}`,
      input: normInput,
      expectedOutput: "",
      explanation: `Generated ${candidates[i].category} case (requires verified expected output before grading)`,
      isSample: false,
      isHidden: true,
      weight,
      category: candidates[i].category,
      origin: "GENERATED_UNVERIFIED",
      verified: false,
    });
  }

  return generated;
}
