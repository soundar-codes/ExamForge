export interface SubmissionAttempt {
  expiresAt: Date;
  submittedAt: Date | null;
  isLocked: boolean;
  finalizationReason: string | null;
}
export function acceptedSubmissionMayGrade(acceptedAt: Date, attempt: SubmissionAttempt): boolean {
  if (acceptedAt.getTime() >= attempt.expiresAt.getTime()) return false;
  if (!attempt.isLocked) return true;
  // An accepted receipt remains valid after a normal finish, never after termination.
  return (attempt.finalizationReason === "MANUAL" || attempt.finalizationReason === "TIMEOUT")
    && attempt.submittedAt !== null
    && acceptedAt.getTime() <= attempt.submittedAt.getTime();
}
export function shouldApplyGrade(sequence: number, latestGradedSequence: number | undefined): boolean {
  return latestGradedSequence === undefined || sequence >= latestGradedSequence;
}
