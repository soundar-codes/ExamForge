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

// Keep the original configured 50% exam rule; derive both countdowns from the same server clock.
export function submitEligibleAt(startedMs: number, durationMinutes: number): number {
  return startedMs + durationMinutes * 30_000;
}
/**
 * Global NPTEL-style Final Submit unlock time for scheduled (non-practice) exams:
 * exactly 50% of the authoritative scheduled window.
 */
export function globalSubmitEligibleAt(examStartMs: number, examEndMs: number): number {
  return examStartMs + Math.max(0, examEndMs - examStartMs) / 2;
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
