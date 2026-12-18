import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const precheckSchema = z.object({
  latencyMs: z.number().min(0),
  downloadMbps: z.number().min(0),
  jitterMs: z.number().min(0).default(0),
  wsConnected: z.boolean(),
  cameraOk: z.boolean(),
  browserOk: z.boolean(),
  passed: z.boolean(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: {
      id: true,
      title: true,
      isPractice: true,
      durationMinutes: true,
      instructions: true,
      proctoringConfig: true,
      status: true,
    },
  });
  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });

  return NextResponse.json({ exam, pingPayload: "0".repeat(32 * 1024) });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const body = await req.json().catch(() => null);
  const parsed = precheckSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const result = await prisma.systemCheckResult.create({
    data: {
      studentId: auth.user!.studentId!,
      examId,
      latencyMs: d.latencyMs,
      downloadMbps: d.downloadMbps,
      jitterMs: d.jitterMs,
      wsConnected: d.wsConnected,
      cameraOk: d.cameraOk,
      browserOk: d.browserOk,
      passed: d.passed,
    },
  });

  return NextResponse.json({ result });
}
