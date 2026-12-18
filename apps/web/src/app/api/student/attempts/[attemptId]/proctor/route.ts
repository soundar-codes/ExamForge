import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { PROCTOR_EVENT_SEVERITY, ProctorEventType } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const DEFAULT_COUNTED_CATEGORIES = new Set([
  "tab_switch",
  "focus_loss",
  "fullscreen_exit",
  "copy_paste",
  "camera_disconnected",
  "multiple_faces",
  "phone_detected",
  "devtools_attempt",
]);

const proctorSchema = z.object({
  eventType: z.enum([
    "tab_switch",
    "fullscreen_exit",
    "copy_paste",
    "face_not_found",
    "multiple_faces",
    "network_disconnect",
    "devtools_attempt",
    "phone_detected",
    "camera_disconnected",
    "focus_loss",
  ]),
  metadata: z.record(z.unknown()).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const body = await req.json().catch(() => null);
  const parsed = proctorSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const eventType = parsed.data.eventType as ProctorEventType;
  const severity = PROCTOR_EVENT_SEVERITY[eventType];
  const metadata = parsed.data.metadata ?? {};

  const preAttempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: true,
      student: { include: { user: { select: { fullName: true, email: true } } } },
    },
  });

  if (!preAttempt || preAttempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }
  if (preAttempt.isLocked) {
    return NextResponse.json({
      attempt: preAttempt,
      violationCount: preAttempt.violationCount,
      maxViolations: preAttempt.exam.maxViolations,
      terminated: preAttempt.status === "TERMINATED_VIOLATION",
      autoSubmitted: false,
    });
  }

  const cfg = (preAttempt.exam.proctoringConfig ?? {}) as {
    countedCategories?: string[];
    aiConfidenceThreshold?: number;
    cooldownMs?: number;
    maxFaces?: number;
  };
  const cooldownMs = typeof cfg.cooldownMs === "number" ? cfg.cooldownMs : 3000;
  const maxFaces = typeof cfg.maxFaces === "number" && cfg.maxFaces >= 1 ? cfg.maxFaces : 2;

  // Server-side debounce per (attemptId, eventType)
  if (cooldownMs > 0) {
    const rl = checkRateLimit(`proctor:${attemptId}:${eventType}`, 1, cooldownMs);
    if (!rl.allowed) {
      return NextResponse.json({
        deduplicated: true,
        violationCount: preAttempt.violationCount,
        maxViolations: preAttempt.exam.maxViolations,
        terminated: false,
        autoSubmitted: false,
      });
    }
  }

  const countedSet = Array.isArray(cfg.countedCategories)
    ? new Set(cfg.countedCategories)
    : DEFAULT_COUNTED_CATEGORIES;
  const aiThreshold = typeof cfg.aiConfidenceThreshold === "number" ? cfg.aiConfidenceThreshold : 0.7;

  // Determine whether this is a confirmed policy violation vs technical warning
  let isConfirmedViolation = countedSet.has(eventType);
  if (eventType === "network_disconnect" || eventType === "face_not_found") {
    isConfirmedViolation = false;
  }
  if (eventType === "multiple_faces") {
    const count = typeof metadata.count === "number" ? metadata.count : 0;
    if (count > 0 && count <= maxFaces) {
      isConfirmedViolation = false;
    }
  }
  if (eventType === "phone_detected") {
    const conf = typeof metadata.confidence === "number" ? metadata.confidence : 0;
    if (conf < aiThreshold) isConfirmedViolation = false;
  }

  const faceCountFromMeta =
    eventType === "face_not_found"
      ? 0
      : typeof metadata.count === "number"
      ? metadata.count
      : undefined;
  const durationMsFromMeta =
    typeof metadata.durationMs === "number" && metadata.durationMs >= 0
      ? Math.round(metadata.durationMs)
      : null;

  const txResult = await prisma.$transaction(async (tx) => {
    // Row-level lock to serialize concurrent violation updates on the same attempt
    await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${attemptId} FOR UPDATE`;

    const current = await tx.attempt.findUnique({ where: { id: attemptId } });
    if (!current || current.isLocked) {
      return {
        alreadyLocked: true,
        event: null,
        attempt: current,
        terminated: current?.status === "TERMINATED_VIOLATION",
      };
    }

    const event = await tx.proctorEvent.create({
      data: {
        attemptId,
        eventType,
        severity,
        durationMs: durationMsFromMeta,
        metadata: { ...metadata, confirmedViolation: isConfirmedViolation } as never,
      },
    });

    if (!isConfirmedViolation) {
      if (typeof faceCountFromMeta === "number") {
        await tx.attempt.update({
          where: { id: attemptId },
          data: { detectedFaceCount: faceCountFromMeta },
        });
      }
      return { alreadyLocked: false, event, attempt: current, terminated: false };
    }

    const nextCount = current.violationCount + 1;
    const shouldTerminate = !preAttempt.exam.isPractice && nextCount >= preAttempt.exam.maxViolations;
    const terminationReason = shouldTerminate
      ? `Automatic termination at ${nextCount}/${preAttempt.exam.maxViolations} violations (trigger: ${eventType})`
      : null;

    const updated = await tx.attempt.update({
      where: { id: attemptId },
      data: {
        violationCount: nextCount,
        ...(typeof faceCountFromMeta === "number" ? { detectedFaceCount: faceCountFromMeta } : {}),
        ...(shouldTerminate
          ? {
              isLocked: true,
              status: "TERMINATED_VIOLATION",
              securityState: "TERMINATED",
              securityReason: terminationReason,
              submittedAt: new Date(),
              terminationReason,
            }
          : {}),
      },
    });

    if (shouldTerminate) {
      await tx.auditLog.create({
        data: {
          actorId: auth.user!.sub,
          action: "AUTO_TERMINATE_VIOLATION",
          entityType: "Attempt",
          entityId: attemptId,
          metadata: {
            violationCount: nextCount,
            maxViolations: preAttempt.exam.maxViolations,
            triggerEvent: eventType,
            reason: terminationReason,
          },
        },
      });
    }

    return { alreadyLocked: false, event, attempt: updated, terminated: shouldTerminate };
  });

  if (txResult.event) {
    await publishRealtimeEvent(`exam:${preAttempt.examId}:monitors`, "proctor:alert", {
      id: txResult.event.id,
      attemptId,
      studentName: preAttempt.student.user.fullName,
      studentEmail: preAttempt.student.user.email,
      eventType,
      severity,
      confirmedViolation: isConfirmedViolation,
      violationCount: txResult.attempt?.violationCount ?? preAttempt.violationCount,
      maxViolations: preAttempt.exam.maxViolations,
      terminated: txResult.terminated,
      occurredAt: txResult.event.occurredAt,
    });
  }

  if (txResult.terminated && !txResult.alreadyLocked) {
    await publishRealtimeEvent(`exam:${preAttempt.examId}:monitors`, "student:terminated", {
      attemptId,
      studentName: preAttempt.student.user.fullName,
      studentEmail: preAttempt.student.user.email,
      violationCount: txResult.attempt?.violationCount,
      terminationReason: txResult.attempt?.terminationReason,
    });
    await publishRealtimeEvent(`attempt:${attemptId}`, "admin:force_end", {
      reason: "TERMINATED_VIOLATION",
      message: "Exam terminated due to maximum policy violations (5/5).",
    });
  }

  return NextResponse.json({
    event: txResult.event,
    confirmedViolation: isConfirmedViolation,
    violationCount: txResult.attempt?.violationCount ?? preAttempt.violationCount,
    maxViolations: preAttempt.exam.maxViolations,
    terminated: txResult.terminated,
    autoSubmitted: txResult.terminated,
    terminationReason: txResult.attempt?.terminationReason ?? null,
  });
}
