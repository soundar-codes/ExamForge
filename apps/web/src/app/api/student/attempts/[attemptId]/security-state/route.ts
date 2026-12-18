import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import {
  EXAM_SECURITY_STATES,
  SECURITY_SUSPENSION_REASONS,
  allSecurityChecksPassed,
  isSuspendedSecurityState,
  type ExamSecurityState,
} from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const securityStateSchema = z.object({
  securityState: z.enum(EXAM_SECURITY_STATES),
  reason: z.string().max(300).optional(),
  detectedFaceCount: z.number().int().min(0).max(20).optional(),
  checks: z
    .object({
      tabVisible: z.boolean(),
      windowFocused: z.boolean(),
      fullscreenOk: z.boolean(),
      cameraActive: z.boolean(),
      cameraUsable: z.boolean(),
      faceCountOk: z.boolean(),
    })
    .optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const body = await req.json().catch(() => null);
  const parsed = securityStateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: { select: { isPractice: true, proctoringConfig: true } },
      student: { include: { user: { select: { fullName: true, email: true } } } },
    },
  });
  if (!attempt || attempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }
  if (attempt.isLocked) {
    return NextResponse.json({
      error: "Attempt is locked",
      securityState: attempt.status === "TERMINATED_VIOLATION" ? "TERMINATED" : "COMPLETED",
    }, { status: 409 });
  }

  const nextState: ExamSecurityState = parsed.data.securityState;
  const now = new Date();
  let durationMs: number | null = null;

  if (nextState === "ACTIVE" && isSuspendedSecurityState(attempt.securityState) && !attempt.exam.isPractice) {
    if (!parsed.data.checks || !allSecurityChecksPassed(parsed.data.checks)) {
      return NextResponse.json(
        { error: "All security verification checks must pass before resuming the examination." },
        { status: 403 }
      );
    }
    if (attempt.cameraState === "CAMERA_INVALID" || attempt.cameraState === "CAMERA_RECOVERING") {
      return NextResponse.json(
        { error: "Camera validation must complete before resuming the examination." },
        { status: 403 }
      );
    }
    if (attempt.suspendedAt) {
      durationMs = Math.max(0, now.getTime() - attempt.suspendedAt.getTime());
      const lastOpen = await prisma.proctorEvent.findFirst({
        where: { attemptId, durationMs: null },
        orderBy: { occurredAt: "desc" },
      });
      if (lastOpen) {
        await prisma.proctorEvent.update({
          where: { id: lastOpen.id },
          data: { durationMs },
        });
      }
    }
  }

  const nextReason = isSuspendedSecurityState(nextState)
    ? parsed.data.reason || SECURITY_SUSPENSION_REASONS[nextState] || "Security verification is required."
    : null;

  const updated = await prisma.attempt.update({
    where: { id: attemptId },
    data: {
      securityState: nextState,
      securityReason: nextReason,
      suspendedAt: isSuspendedSecurityState(nextState) ? attempt.suspendedAt ?? now : null,
      ...(typeof parsed.data.detectedFaceCount === "number"
        ? { detectedFaceCount: parsed.data.detectedFaceCount }
        : {}),
    },
  });

  await publishRealtimeEvent(`exam:${attempt.examId}:monitors`, "security:state", {
    attemptId,
    studentName: attempt.student.user.fullName,
    studentEmail: attempt.student.user.email,
    securityState: updated.securityState,
    securityReason: updated.securityReason,
    detectedFaceCount: updated.detectedFaceCount,
    durationMs,
    ts: Date.now(),
  });

  return NextResponse.json({
    ok: true,
    securityState: updated.securityState,
    securityReason: updated.securityReason,
    detectedFaceCount: updated.detectedFaceCount,
    durationMs,
  });
}
