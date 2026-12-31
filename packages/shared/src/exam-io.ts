/** Preserve every character of stdin/expected output apart from platform line endings. */
export function normalizeTestCaseText(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

/**
 * Exact, manually reviewed correction for an already-imported sample in the
 * exam coordinator/prefix-sums question. Never infer missing separators in
 * arbitrary numeric inputs (e.g. 510 can be either 510 or 5 followed by 10).
 * The original 3 queries evaluate to 60, 140 and 40.
 */
export function restoreReviewedSample<T extends { input: string; expectedOutput: string; isHidden?: boolean }>(
  statement: string, test: T,
): T {
  const input = normalizeTestCaseText(test.input);
  const expectedOutput = normalizeTestCaseText(test.expectedOutput);
  if (!test.isHidden && /An exam coordinator stores marks of students in registration order/i.test(statement)
    && input.trim() === "510 20 30 40 5031 32 54 4" && expectedOutput.trim() === "6014040") {
    return { ...test, input: "5\n10 20 30 40 50\n3\n1 3\n2 5\n4 4", expectedOutput: "60\n140\n40" };
  }
  return { ...test, input, expectedOutput };
}

/** Match worker template assembly without altering saved student code. */
export function assembleExecutionCode(language: string, code: string, template?: { headCode: string; tailCode: string }): string {
  const standalone = (language === "java" && /\bclass\s+Main\b/.test(code)) ||
    ((language === "c" || language === "cpp") && /\bint\s+main\s*\(/.test(code)) ||
    (language === "python" && /\bif\s+__name__\s*==\s*['"]__main__['"]/.test(code));
  return template && !standalone && (template.headCode || template.tailCode)
    ? [template.headCode, code, template.tailCode].join("\n") : code;
}

// NPTEL-style halfway unlock: students may finalize only after 50% of exam duration has elapsed.
export function submitEligibleAt(startedMs: number, durationMinutes: number): number {
  const durMs = Math.max(0, Number(durationMinutes) || 0) * 60_000;
  return startedMs + Math.floor(durMs / 2);
}
/**
 * NPTEL-style synchronized halfway Final Submit eligibility for scheduled exams:
 * unlocks simultaneously for every student at Scheduled Start + 50% of Scheduled Duration.
 */
export function globalSubmitEligibleAt(examStartMs: number, examEndMs: number): number {
  const spanMs = Math.max(0, examEndMs - examStartMs);
  return examStartMs + Math.floor(spanMs / 2);
}
export function countdownSeconds(deadlineMs: number, serverNowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - serverNowMs) / 1000));
}

export const CODING_QUESTION_MAX_MARKS = 10;

export function computeFixedTenMarkScore(passedHidden: number, totalHidden: number): {
  rawMarks: number;
  displayMarks: number;
  maxMarks: 10;
  passedHidden: number;
  totalHidden: number;
} {
  if (!Number.isFinite(totalHidden) || totalHidden <= 0) {
    return { rawMarks: 0, displayMarks: 0, maxMarks: 10, passedHidden: 0, totalHidden: 0 };
  }
  const clampedPassed = Math.max(0, Math.min(totalHidden, Math.floor(passedHidden)));
  const rawMarks = (clampedPassed / totalHidden) * CODING_QUESTION_MAX_MARKS;
  const displayMarks = Math.round(rawMarks * 100) / 100;
  return { rawMarks, displayMarks, maxMarks: 10, passedHidden: clampedPassed, totalHidden };
}

export function roundMarks2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Deterministic FNV-1a 32-bit hash for seeding per-attempt shuffling. */
function fnv1aHash(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic Fisher-Yates shuffle (mulberry32 PRNG). Does not mutate input. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  const result = items.slice();
  if (result.length <= 1) return result;
  let state = fnv1aHash(seed) || 1;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

const ORDER_DEPENDENT_OPTION_RE =
  /\b(all of the above|none of the above|all the above|none of these|all of these|both\s+[a-d1-4]\s+and\s+[a-d1-4]|neither\s+[a-d1-4]\s+nor\s+[a-d1-4])\b/i;

export function isOrderDependentOption(label: string): boolean {
  return ORDER_DEPENDENT_OPTION_RE.test(label);
}

/** Safe to shuffle MCQ options only when no option references option order/position. */
export function shouldShuffleOptions(options: readonly { label: string }[]): boolean {
  return options.length > 1 && !options.some((o) => isOrderDependentOption(o.label));
}
