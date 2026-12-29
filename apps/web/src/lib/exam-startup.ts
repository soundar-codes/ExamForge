/** Validate the startup response before mounting the exam workspace or starting timers. */
export function examStartupError(data: any): string | null {
  if (!data?.exam || !data.attempt?.id || !Number.isFinite(data.serverTime) ||
      !Number.isFinite(new Date(data.attempt.expiresAt).getTime()) ||
      !Number.isFinite(new Date(data.attempt.startedAt).getTime()) ||
      !Number.isFinite(data.exam.durationMinutes) || !Array.isArray(data.questions)) {
    return "The server returned incomplete exam information. Please retry.";
  }
  if (data.questions.length === 0) {
    return "This exam has no questions assigned. Please contact your instructor.";
  }
  if (data.questions.some((q: any) => !q || typeof q.id !== "string" || !q.id ||
      !Array.isArray(q.allowedLanguages) || !q.templates || !Array.isArray(q.sampleCases) || !Array.isArray(q.mcqOptions))) {
    return "The server returned invalid question information. Please contact your instructor.";
  }
  if (!Array.isArray(data.answers)) return "Saved answers could not be loaded. Please retry.";
  return null;
}
