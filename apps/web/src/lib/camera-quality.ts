export const CAMERA_THRESHOLDS = {
  BLACK_LUMA_THRESHOLD: 12,       // 0-255 mean luminance below which a frame is dark/black
  FROZEN_DIFF_THRESHOLD: 0.8,     // 0-255 mean abs pixel diff below which consecutive frames are frozen
  CONSECUTIVE_BLACK_FRAMES: 4,    // 4 consecutive dark samples (~2.8s-3.2s) before failing
  CONSECUTIVE_FROZEN_FRAMES: 4,   // 4 consecutive identical frame pairs before failing
  PROCTOR_COOLDOWN_MS: 4000,      // 4s per-event-type debounce
} as const;

export function analyzeFrameLuminance(rgba: Uint8ClampedArray): number {
  if (rgba.length < 4) return 0;
  let sum = 0;
  const pixels = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }
  return sum / pixels;
}

export function computeFrameDiff(prev: Uint8ClampedArray, curr: Uint8ClampedArray): number {
  const len = Math.min(prev.length, curr.length);
  if (len < 4) return 0;
  let diffSum = 0;
  const channels = (len / 4) * 3;
  for (let i = 0; i < len; i += 4) {
    diffSum += Math.abs(prev[i] - curr[i]);
    diffSum += Math.abs(prev[i + 1] - curr[i + 1]);
    diffSum += Math.abs(prev[i + 2] - curr[i + 2]);
  }
  return diffSum / channels;
}

export interface FrameSampleAssessment {
  passed: boolean;
  reason: string | null;
  meanLuminance: number;
}

export function assessFrameSequence(frames: Uint8ClampedArray[]): FrameSampleAssessment {
  if (frames.length === 0) {
    return { passed: false, reason: "Camera feed unavailable.", meanLuminance: 0 };
  }

  let consecutiveBlack = 0;
  let consecutiveFrozen = 0;
  let lastLuma = 0;

  for (let i = 0; i < frames.length; i++) {
    const luma = analyzeFrameLuminance(frames[i]);
    lastLuma = luma;
    if (luma < CAMERA_THRESHOLDS.BLACK_LUMA_THRESHOLD) {
      consecutiveBlack++;
    } else {
      consecutiveBlack = 0;
    }

    if (i > 0) {
      const diff = computeFrameDiff(frames[i - 1], frames[i]);
      if (diff < CAMERA_THRESHOLDS.FROZEN_DIFF_THRESHOLD) {
        consecutiveFrozen++;
      } else {
        consecutiveFrozen = 0;
      }
    }
  }

  if (consecutiveBlack >= CAMERA_THRESHOLDS.CONSECUTIVE_BLACK_FRAMES) {
    return { passed: false, reason: "Camera screen appears black.", meanLuminance: lastLuma };
  }
  if (consecutiveFrozen >= CAMERA_THRESHOLDS.CONSECUTIVE_FROZEN_FRAMES) {
    return { passed: false, reason: "Camera feed appears frozen.", meanLuminance: lastLuma };
  }

  return { passed: true, reason: null, meanLuminance: Math.round(lastLuma * 10) / 10 };
}

export function shouldEmitProctorEvent(
  lastTimestamps: Map<string, number>,
  eventType: string,
  now = Date.now(),
  cooldownMs: number = CAMERA_THRESHOLDS.PROCTOR_COOLDOWN_MS
): boolean {
  const prev = lastTimestamps.get(eventType) ?? 0;
  if (now - prev < cooldownMs) return false;
  lastTimestamps.set(eventType, now);
  return true;
}
