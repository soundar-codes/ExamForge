import type { ComparisonMode } from "./types";

function tryParseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw.trim()) };
  } catch {
    return { ok: false };
  }
}

function normalizeScalar(v: unknown): string {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v === null || v === undefined) return "null";
  return String(v).trim();
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as Record<string, unknown>).sort();
    const kb = Object.keys(b as Record<string, unknown>).sort();
    if (ka.length !== kb.length) return false;
    return ka.every((k, i) => k === kb[i] && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

export function compareStructuredOutput(params: {
  actualRaw: string;
  expectedRaw: string;
  mode: ComparisonMode;
  floatTolerance?: number;
}): { passed: boolean; normalizedActual: string; normalizedExpected: string; reason: string } {
  const actualTrim = (params.actualRaw || "").replace(/\r\n/g, "\n").trim();
  const expectedTrim = (params.expectedRaw || "").replace(/\r\n/g, "\n").trim();
  const tol = params.floatTolerance ?? 1e-6;

  if (params.mode === "EXACT_INT") {
    const a = Number(actualTrim);
    const e = Number(expectedTrim);
    const passed = Number.isInteger(a) && Number.isInteger(e) && a === e;
    return {
      passed,
      normalizedActual: actualTrim,
      normalizedExpected: expectedTrim,
      reason: passed ? "Exact integer match" : `Expected ${expectedTrim}, got ${actualTrim}`,
    };
  }

  if (params.mode === "EXACT_BOOL") {
    const norm = (s: string) => (s.toLowerCase() === "true" || s === "1" ? "true" : s.toLowerCase() === "false" || s === "0" ? "false" : s.toLowerCase());
    const a = norm(actualTrim);
    const e = norm(expectedTrim);
    const passed = a === e;
    return {
      passed,
      normalizedActual: a,
      normalizedExpected: e,
      reason: passed ? "Boolean match" : `Expected ${e}, got ${a}`,
    };
  }

  if (params.mode === "FLOAT_TOLERANCE") {
    const a = Number(actualTrim);
    const e = Number(expectedTrim);
    const passed = Number.isFinite(a) && Number.isFinite(e) && Math.abs(a - e) <= tol;
    return {
      passed,
      normalizedActual: actualTrim,
      normalizedExpected: expectedTrim,
      reason: passed ? `Matched within tolerance ${tol}` : `Expected ${expectedTrim} (±${tol}), got ${actualTrim}`,
    };
  }

  if (params.mode === "EXACT_STRING") {
    const aParsed = tryParseJson(actualTrim);
    const eParsed = tryParseJson(expectedTrim);
    const aStr = aParsed.ok && typeof aParsed.value === "string" ? aParsed.value : actualTrim;
    const eStr = eParsed.ok && typeof eParsed.value === "string" ? eParsed.value : expectedTrim;
    const passed = aStr === eStr;
    return {
      passed,
      normalizedActual: aStr,
      normalizedExpected: eStr,
      reason: passed ? "Exact string match" : `Expected "${eStr}", got "${aStr}"`,
    };
  }

  // Structured JSON modes: arrays, matrices, linked lists, trees, graphs, design sequences
  const aJson = tryParseJson(actualTrim);
  const eJson = tryParseJson(expectedTrim);

  if (!aJson.ok || !eJson.ok) {
    const passed = normalizeScalar(actualTrim) === normalizeScalar(expectedTrim);
    return {
      passed,
      normalizedActual: actualTrim,
      normalizedExpected: expectedTrim,
      reason: passed ? "Text match" : `Expected ${expectedTrim}, got ${actualTrim}`,
    };
  }

  if (params.mode === "ARRAY_UNORDERED" || params.mode === "GRAPH") {
    if (Array.isArray(aJson.value) && Array.isArray(eJson.value)) {
      const sortFn = (x: unknown, y: unknown) => JSON.stringify(x).localeCompare(JSON.stringify(y));
      const aSorted = [...aJson.value].sort(sortFn);
      const eSorted = [...eJson.value].sort(sortFn);
      const passed = deepEqual(aSorted, eSorted);
      return {
        passed,
        normalizedActual: JSON.stringify(aJson.value),
        normalizedExpected: JSON.stringify(eJson.value),
        reason: passed ? "Order-independent collection match" : `Expected ${JSON.stringify(eJson.value)}, got ${JSON.stringify(aJson.value)}`,
      };
    }
  }

  if (params.mode === "MATRIX_UNORDERED_ROWS") {
    if (Array.isArray(aJson.value) && Array.isArray(eJson.value)) {
      const normRows = (m: unknown[]) =>
        m.map((r) => (Array.isArray(r) ? [...r].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))) : r))
          .sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
      const passed = deepEqual(normRows(aJson.value), normRows(eJson.value));
      return {
        passed,
        normalizedActual: JSON.stringify(aJson.value),
        normalizedExpected: JSON.stringify(eJson.value),
        reason: passed ? "Unordered matrix match" : `Expected ${JSON.stringify(eJson.value)}, got ${JSON.stringify(aJson.value)}`,
      };
    }
  }

  const passed = deepEqual(aJson.value, eJson.value);
  return {
    passed,
    normalizedActual: JSON.stringify(aJson.value),
    normalizedExpected: JSON.stringify(eJson.value),
    reason: passed
      ? `${params.mode} match`
      : `Expected ${JSON.stringify(eJson.value)}, got ${JSON.stringify(aJson.value)}`,
  };
}
