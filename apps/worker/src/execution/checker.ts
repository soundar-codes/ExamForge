import { CheckerMode, normalizeLineEndings } from "@exam/shared";

export function compareOutputs(
  actual: string,
  expected: string,
  mode: CheckerMode,
  floatTolerance = 1e-6,
  customConfig?: { caseSensitive?: boolean; ignoreExtraNewlines?: boolean } | null
): boolean {
  let a = normalizeLineEndings(actual);
  let e = normalizeLineEndings(expected);

  if (customConfig?.ignoreExtraNewlines) {
    a = a.replace(/\n+/g, "\n");
    e = e.replace(/\n+/g, "\n");
  }
  if (customConfig?.caseSensitive === false) {
    a = a.toLowerCase();
    e = e.toLowerCase();
  }

  if (mode === "exact") {
    return a === e;
  }

  if (mode === "ignore_whitespace") {
    const tokensA = a.trim().split(/\s+/).filter(Boolean);
    const tokensB = e.trim().split(/\s+/).filter(Boolean);
    if (tokensA.length !== tokensB.length) return false;
    return tokensA.every((t, i) => t === tokensB[i]);
  }

  if (mode === "float_tolerance") {
    const tokensA = a.trim().split(/\s+/).filter(Boolean);
    const tokensB = e.trim().split(/\s+/).filter(Boolean);
    if (tokensA.length !== tokensB.length) return false;
    return tokensA.every((t, i) => {
      const nA = Number(t);
      const nB = Number(tokensB[i]);
      if (!Number.isNaN(nA) && !Number.isNaN(nB)) {
        return Math.abs(nA - nB) <= floatTolerance;
      }
      return t === tokensB[i];
    });
  }

  return a === e;
}
