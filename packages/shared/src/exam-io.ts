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
export function countdownSeconds(deadlineMs: number, serverNowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - serverNowMs) / 1000));
}
