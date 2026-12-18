import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, CameraState } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const camStatusSchema = z.object({
  cameraState: z.enum(["CAMERA_PENDING", "CAMERA_ACTIVE", "CAMERA_INVALID", "CAMERA_RECOVERING", "CAMERA_VALIDATED"]).optional(),
  cameraStatus: z.enum(["Active", "Disconnected", "Recovery in progress", "Validation failed", "Recovered"]).optional(),
  reason: z.string().optional(),
  detectedFaceCount: z.number().int().min(0).max(20).optional(),
});

const STATUS_TO_STATE: Record<string, CameraState> = {
  Active: "CAMERA_ACTIVE",
  Disconnected: "CAMERA_INVALID",
  "Recovery in progress": "CAMERA_RECOVERING",
  "Validation failed": "CAMERA_INVALID",
  Recovered: "CAMERA_VALIDATED",
};

const STATE_TO_STATUS: Record<CameraState, string> = {
  CAMERA_PENDING: "Active",
  CAMERA_ACTIVE: "Active",
  CAMERA_INVALID: "Validation failed",
  CAMERA_RECOVERING: "Recovery in progress",
  CAMERA_VALIDATED: "Recovered",
};

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: { select: { isPractice: true } },
      student: { include: { user: { select: { fullName: true, email: true } } } },
    },
  });
  if (!attempt || attempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = camStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const nextState: CameraState =
    d.cameraState ?? (d.cameraStatus ? STATUS_TO_STATE[d.cameraStatus] : "CAMERA_ACTIVE");
  const nextStatus = d.cameraStatus ?? STATE_TO_STATUS[nextState];

  const updated = await prisma.attempt.update({
    where: { id: attemptId },
    data: {
      cameraState: nextState,
      cameraStatus: nextStatus,
      ...(typeof d.detectedFaceCount === "number" ? { detectedFaceCount: d.detectedFaceCount } : {}),
      ...(nextState === "CAMERA_INVALID"
        ? {
            cameraInvalidAt: new Date(),
            cameraInvalidReason: d.reason || "Camera validation failed",
            ...(!attempt.exam.isPractice && !attempt.isLocked
              ? {
                  securityState: "SUSPENDED_CAMERA",
                  securityReason: "Your camera was interrupted.",
                  suspendedAt: attempt.suspendedAt ?? new Date(),
                }
              : {}),
          }
        : nextState === "CAMERA_VALIDATED" || nextState === "CAMERA_ACTIVE"
        ? { cameraInvalidReason: null }
        : {}),
    },
  });

  if (nextState === "CAMERA_INVALID") {
    await prisma.proctorEvent.create({
      data: {
        attemptId,
        eventType: "camera_disconnected",
        severity: "medium",
        metadata: { reason: d.reason || "camera_invalid", confirmedViolation: false },
      },
    });
  }

  await publishRealtimeEvent(`exam:${attempt.examId}:monitors`, "camera:status", {
    attemptId,
    studentName: attempt.student.user.fullName,
    studentEmail: attempt.student.user.email,
    cameraStatus: nextStatus,
    cameraState: nextState,
    reason: d.reason,
    ts: Date.now(),
  });

  return NextResponse.json({
    ok: true,
    cameraState: updated.cameraState,
    cameraStatus: updated.cameraStatus,
    cameraInvalidAt: updated.cameraInvalidAt,
    cameraInvalidReason: updated.cameraInvalidReason,
  });
}
