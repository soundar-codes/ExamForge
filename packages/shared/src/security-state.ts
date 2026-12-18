export const EXAM_SECURITY_STATES = [
  "PRECHECK",
  "ACTIVE",
  "SUSPENDED_TAB_SWITCH",
  "SUSPENDED_WINDOW_BLUR",
  "SUSPENDED_FULLSCREEN",
  "SUSPENDED_CAMERA",
  "SUSPENDED_NETWORK",
  "SUBMITTING",
  "COMPLETED",
  "TERMINATED",
] as const;

export type ExamSecurityState = (typeof EXAM_SECURITY_STATES)[number];

export interface SecurityVerificationChecks {
  tabVisible: boolean;
  windowFocused: boolean;
  fullscreenOk: boolean;
  cameraActive: boolean;
  cameraUsable: boolean;
  faceCountOk: boolean;
}

export interface NormalizedProctoringConfig {
  maxFaces: number;
  sustainedFaceSamples: number;
  requireFullscreen: boolean;
  lockOnBlur: boolean;
  disableCopyPaste: boolean;
  disableWordWrap: boolean;
  cooldownMs: number;
  blurGraceMs: number;
}

export const DEFAULT_PROCTORING_CONFIG: NormalizedProctoringConfig = {
  maxFaces: 1, // Single-student monitoring: multiple faces are not accepted as valid
  sustainedFaceSamples: 2,
  requireFullscreen: true,
  lockOnBlur: true,
  disableCopyPaste: true,
  disableWordWrap: false,
  cooldownMs: 3000,
  blurGraceMs: 250,
};

export interface FaceMonitoringEvaluation {
  detectedCount: number;
  validSingleStudentState: boolean;
  reason?: string;
}

/**
 * Evaluates whether the detected face count represents a valid single-student monitoring state.
 * Multiple faces (> 1) are never accepted as valid.
 *
 * TODO(next-update): Add configurable face-count violation thresholds, automatic warnings,
 * strict continuous single-face verification, and automatic termination policy here.
 */
export function evaluateFaceMonitoringState(detectedCount: number): FaceMonitoringEvaluation {
  if (detectedCount === 1) {
    return { detectedCount, validSingleStudentState: true };
  }
  if (detectedCount <= 0) {
    return {
      detectedCount: Math.max(0, detectedCount),
      validSingleStudentState: false,
      reason: "No face detected in camera frame.",
    };
  }
  return {
    detectedCount,
    validSingleStudentState: false,
    reason: "Multiple faces detected. Only one student is permitted.",
  };
}

export function normalizeProctoringConfig(raw: unknown): NormalizedProctoringConfig {
  const cfg = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    // Multiple-faces-allowed configuration removed; always enforce maxFaces = 1 for single-student monitoring.
    // TODO(next-update): Restore configurable face-count thresholds only if institutional policy requires it.
    maxFaces: 1,
    sustainedFaceSamples:
      typeof cfg.sustainedFaceSamples === "number" && cfg.sustainedFaceSamples >= 1
        ? Math.floor(cfg.sustainedFaceSamples)
        : DEFAULT_PROCTORING_CONFIG.sustainedFaceSamples,
    requireFullscreen: cfg.requireFullscreen !== false,
    lockOnBlur: cfg.lockOnBlur !== false,
    disableCopyPaste: cfg.disableCopyPaste !== false,
    disableWordWrap: Boolean(cfg.disableWordWrap),
    cooldownMs: typeof cfg.cooldownMs === "number" && cfg.cooldownMs >= 0 ? cfg.cooldownMs : DEFAULT_PROCTORING_CONFIG.cooldownMs,
    blurGraceMs: typeof cfg.blurGraceMs === "number" && cfg.blurGraceMs >= 0 ? cfg.blurGraceMs : DEFAULT_PROCTORING_CONFIG.blurGraceMs,
  };
}

export const SECURITY_SUSPENSION_REASONS: Record<string, string> = {
  SUSPENDED_TAB_SWITCH: "You switched away from the examination.",
  SUSPENDED_WINDOW_BLUR: "Window focus was lost.",
  SUSPENDED_FULLSCREEN: "Fullscreen was exited.",
  SUSPENDED_CAMERA: "Your camera was interrupted.",
  SUSPENDED_NETWORK: "Network connection was interrupted.",
};

export function isSuspendedSecurityState(state: string | null | undefined): boolean {
  return Boolean(state && state.startsWith("SUSPENDED_"));
}

export function isEditorLockedForState(state: string | null | undefined): boolean {
  if (!state) return false;
  return state !== "ACTIVE";
}

export function allSecurityChecksPassed(checks: SecurityVerificationChecks): boolean {
  return (
    checks.tabVisible &&
    checks.windowFocused &&
    checks.fullscreenOk &&
    checks.cameraActive &&
    checks.cameraUsable &&
    checks.faceCountOk
  );
}
