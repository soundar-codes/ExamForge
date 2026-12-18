import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const actionSchema = z.object({
  action: z.enum(["WARN", "EXTEND_TIME", "FORCE_END", "ANNOUNCE", "OVERRIDE_TERMINATION", "RESOLVE_EVENT", "DISMISS_EVENT"]),
  examId: z.string(),
  attemptId: z.string().optional(),
  eventId: z.string().optional(),
  message: z.string().optional(),
  reason: z.string().optional(),
  extraMinutes: z.number().int().min(1).max(120).optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const access = await assertExamAccess(d.examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });

  if (d.action === "ANNOUNCE" && d.message) {
    await prisma.notification.create({
      data: { examId: d.examId, senderId: auth.user!.sub, message: d.message },
    });
    await publishRealtimeEvent(`exam:${d.examId}`, "exam:announcement", {
      message: d.message,
      createdAt: new Date().toISOString(),
    });
  } else if (d.action === "WARN" && d.attemptId && d.message) {
    await publishRealtimeEvent(`attempt:${d.attemptId}`, "admin:warn", { message: d.message });
  } else if (d.action === "EXTEND_TIME" && d.attemptId && d.extraMinutes) {
    const attempt = await prisma.attempt.findUnique({ where: { id: d.attemptId } });
    if (attempt) {
      const nextExpires = new Date(attempt.expiresAt.getTime() + d.extraMinutes * 60_000);
      await prisma.attempt.update({
        where: { id: d.attemptId },
        data: {
          expiresAt: nextExpires,
          extraTimeMinutes: { increment: d.extraMinutes },
        },
      });
      await publishRealtimeEvent(`attempt:${d.attemptId}`, "admin:extend_time", {
        expiresAt: nextExpires.toISOString(),
      });
    }
  } else if (d.action === "FORCE_END" && d.attemptId) {
    await prisma.attempt.updateMany({
      where: { id: d.attemptId, isLocked: false },
      data: {
        isLocked: true,
        status: "AUTO_SUBMITTED_VIOLATIONS",
        submittedAt: new Date(),
        forceEndedBy: auth.user!.sub,
      },
    });
    await publishRealtimeEvent(`attempt:${d.attemptId}`, "admin:force_end", {
      reason: "FORCE_END",
    });
  } else if (d.action === "OVERRIDE_TERMINATION" && d.attemptId) {
    if (!d.reason || d.reason.trim().length < 3) {
      return NextResponse.json({ error: "Mandatory audit reason required for termination override" }, { status: 400 });
    }
    const existing = await prisma.attempt.findUnique({ where: { id: d.attemptId } });
    if (existing) {
      await prisma.attempt.update({
        where: { id: d.attemptId },
        data: {
          isLocked: false,
          status: "IN_PROGRESS",
          securityState: "ACTIVE",
          securityReason: null,
          suspendedAt: null,
          terminationReason: null,
          violationCount: Math.max(0, existing.violationCount - 1),
          ...(d.extraMinutes
            ? { expiresAt: new Date(Math.max(Date.now(), existing.expiresAt.getTime()) + d.extraMinutes * 60_000) }
            : {}),
        },
      });
      await publishRealtimeEvent(`attempt:${d.attemptId}`, "admin:warn", {
        message: `Termination overridden by proctor (${d.reason}). You may resume.`,
      });
    }
  } else if ((d.action === "RESOLVE_EVENT" || d.action === "DISMISS_EVENT") && d.eventId) {
    await prisma.proctorEvent.update({
      where: { id: d.eventId },
      data: {
        resolutionStatus: d.action === "RESOLVE_EVENT" ? "RESOLVED" : "DISMISSED",
        resolvedBy: auth.user!.sub,
        resolvedAt: new Date(),
      },
    });
  }

  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: `PROCTOR_${d.action}`,
      entityType: d.attemptId ? "Attempt" : "Exam",
      entityId: d.attemptId || d.examId,
      metadata: { message: d.message, reason: d.reason, extraMinutes: d.extraMinutes },
    },
  });

  return NextResponse.json({ ok: true });
}
