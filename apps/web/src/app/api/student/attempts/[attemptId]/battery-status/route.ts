import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const batterySchema = z.object({
  batteryLevel: z.number().int().min(0).max(100),
  charging: z.boolean().optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const rl = checkRateLimit(`battery:${attemptId}`, 5, 10_000);
  if (!rl.allowed) {
    return NextResponse.json({ ok: true, throttled: true });
  }

  const body = await req.json().catch(() => null);
  const parsed = batterySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid battery payload" }, { status: 400 });
  }

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: { select: { id: true, title: true } },
      student: { include: { user: { select: { fullName: true } } } },
    },
  });

  if (!attempt || attempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }
  if (attempt.isLocked || attempt.status !== "IN_PROGRESS") {
    return NextResponse.json({ error: "Exam attempt is no longer active" }, { status: 409 });
  }

  const { batteryLevel } = parsed.data;
  const now = new Date();

  if (batteryLevel < 5) {
    if (!attempt.lowBatteryAlerted) {
      await prisma.attempt.update({
        where: { id: attemptId },
        data: {
          batteryLevel,
          lowBatteryAlerted: true,
          lowBatteryAlertAt: now,
        },
      });

      const alertPayload = {
        attemptId,
        examId: attempt.examId,
        examTitle: attempt.exam.title,
        studentName: attempt.student.user.fullName,
        rollNumber: attempt.student.rollNumber || "N/A",
        batteryLevel,
        timestamp: now.toISOString(),
        message: "Battery Low! Your device battery is below 5%. Please connect your charger immediately.",
      };

      await prisma.proctorEvent.create({
        data: {
          attemptId,
          eventType: "battery_low",
          severity: "low",
          metadata: alertPayload,
        },
      });

      await Promise.all([
        publishRealtimeEvent(`exam:${attempt.examId}:monitors`, "student:battery_low", alertPayload).catch(() => {}),
        publishRealtimeEvent("role:ADMIN", "student:battery_low", alertPayload).catch(() => {}),
      ]);

      return NextResponse.json({
        ok: true,
        lowBattery: true,
        alerted: true,
        message: alertPayload.message,
      });
    }

    await prisma.attempt.update({
      where: { id: attemptId },
      data: { batteryLevel },
    });

    return NextResponse.json({
      ok: true,
      lowBattery: true,
      alerted: false,
      message: "Battery Low! Your device battery is below 5%. Please connect your charger immediately.",
    });
  }

  const wasLow = attempt.lowBatteryAlerted;
  await prisma.attempt.update({
    where: { id: attemptId },
    data: {
      batteryLevel,
      lowBatteryAlerted: false,
      lowBatteryAlertAt: null,
    },
  });

  if (wasLow) {
    await publishRealtimeEvent(`exam:${attempt.examId}:monitors`, "student:battery_recovered", {
      attemptId,
      examId: attempt.examId,
      examTitle: attempt.exam.title,
      studentName: attempt.student.user.fullName,
      rollNumber: attempt.student.rollNumber || "N/A",
      batteryLevel,
      timestamp: now.toISOString(),
    }).catch(() => {});
  }

  return NextResponse.json({ ok: true, lowBattery: false, alerted: false, recovered: wasLow });
}
