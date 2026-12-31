import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById, type FinalizationReason } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { createNotificationForUser } from "@/lib/notifications";
import { globalSubmitEligibleAt, isSuspendedSecurityState, submitEligibleAt } from "@exam/shared";

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const body = await req.json().catch(() => ({}));
  const rawReason = String(body?.reason || "MANUAL").toUpperCase();
  const existing = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: { exam: true },
  });

  if (!existing || existing.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }
  if (existing.exam.deletedAt) {
    return NextResponse.json({ error: "Exam is no longer available" }, { status: 404 });
  }

  // Idempotent return if already locked
  if (existing.isLocked) {
    return NextResponse.json({ attempt: existing, alreadySubmitted: true });
  }

  // Authoritative server-side time checks (never trust client-supplied timestamps or reasons)
  const nowMs = Date.now();
  const effectiveExpiresMs = existing.exam.isPractice
    ? existing.expiresAt.getTime()
    : existing.exam.endTime.getTime();
  const isExpired = nowMs >= effectiveExpiresMs;
  if (rawReason === "TIMEOUT" && !isExpired) {
    return NextResponse.json(
      { error: "Exam deadline has not been reached.", serverTime: nowMs, expiresAt: new Date(effectiveExpiresMs).toISOString() },
      { status: 409 }
    );
  }
  const allowViolations =
    rawReason === "VIOLATIONS" && existing.violationCount >= existing.exam.maxViolations;

  const effectiveReason: FinalizationReason = isExpired
    ? "TIMEOUT"
    : allowViolations
    ? "VIOLATIONS"
    : "MANUAL";

  if (effectiveReason === "MANUAL") {
    if (!existing.exam.isPractice) {
      if (isSuspendedSecurityState(existing.securityState)) {
        return NextResponse.json(
          { error: existing.securityReason || "Examination is suspended. Complete security verification before submitting." },
          { status: 403 }
        );
      }
      if (existing.cameraState === "CAMERA_INVALID" || existing.cameraState === "CAMERA_RECOVERING") {
        return NextResponse.json({ error: "Camera validation required before final submission" }, { status: 403 });
      }
    }

    // Authoritative NPTEL-style halfway lock for scheduled (non-practice) examinations.
    if (!existing.exam.isPractice) {
      const eligibleMs = globalSubmitEligibleAt(
        existing.exam.startTime.getTime(),
        existing.exam.endTime.getTime()
      );
      if (nowMs < eligibleMs) {
        const remainingUnlockSec = Math.max(1, Math.ceil((eligibleMs - nowMs) / 1000));
        return NextResponse.json(
          {
            error: `Final Submit unlocks after 50% of the scheduled exam duration has elapsed (${Math.ceil(remainingUnlockSec / 60)} min remaining).`,
            eligibleAt: new Date(eligibleMs).toISOString(),
            serverTime: nowMs,
            remainingUnlockSec,
          },
          { status: 403 }
        );
      }
    }
  }

  const result = await finalizeAttemptById(attemptId, effectiveReason, auth.user!.sub);
  if (!result || !result.attempt) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }

  if (!result.alreadySubmitted) {
    const payload = {
      attemptId: result.attempt.id,
      examId: existing.examId,
      status: result.attempt.status,
      totalScore: result.attempt.totalScore,
      submittedAt: result.attempt.submittedAt,
      reason: effectiveReason,
    };
    await Promise.all([
      publishRealtimeEvent(`exam:${existing.examId}:monitors`, "student:submitted", payload).catch(() => {}),
      publishRealtimeEvent(`attempt:${attemptId}`, "attempt:finalized", payload).catch(() => {}),
      publishRealtimeEvent(`user:${result.studentUserId}`, "attempt:finalized", payload).catch(() => {}),
      createNotificationForUser({
        userId: result.studentUserId,
        examId: existing.examId,
        senderId: auth.user!.sub,
        title: effectiveReason === "TIMEOUT" ? "Exam Auto-Submitted" : "Exam Submitted",
        type: "EXAM_SUBMITTED",
        message: `Your attempt for "${existing.exam.title}" has been ${effectiveReason === "TIMEOUT" ? "automatically submitted at deadline" : "submitted"}.`,
        link: existing.exam.resultsPublished ? `/student/exam/${existing.examId}/result` : `/student/exam/${existing.examId}`,
        dedupeKey: `exam_submitted:${attemptId}`,
      }).catch(() => {}),
    ]);
  }

  return NextResponse.json({ attempt: result.attempt, alreadySubmitted: result.alreadySubmitted });
}
