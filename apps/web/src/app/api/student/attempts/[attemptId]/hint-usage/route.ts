import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const schema = z.object({
  questionId: z.string().min(1),
  hintLevel: z.number().int().min(1).max(3),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    select: { id: true, studentId: true },
  });
  if (!attempt || attempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }

  await prisma.hintUsageLog.upsert({
    where: {
      attemptId_questionId_hintLevel: {
        attemptId,
        questionId: parsed.data.questionId,
        hintLevel: parsed.data.hintLevel,
      },
    },
    update: {},
    create: {
      attemptId,
      questionId: parsed.data.questionId,
      studentId: attempt.studentId,
      hintLevel: parsed.data.hintLevel,
    },
  });

  return NextResponse.json({ ok: true });
}
