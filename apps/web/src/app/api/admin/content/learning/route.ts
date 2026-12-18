import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const learningSchema = z.object({
  category: z.enum(["DSA", "SQL_DBMS", "OS", "NETWORKS", "PROGRAMMING", "CYBERSECURITY", "INTERVIEW"]),
  topic: z.string().trim().min(3).max(160),
  explanation: z.string().trim().min(10).max(1000),
  exampleCode: z.string().trim().min(2).max(2000),
  learnMoreUrl: z.string().url().optional().nullable(),
});

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = learningSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
  }

  const maxDay = await prisma.dailyLearningContent.aggregate({
    where: { category: parsed.data.category },
    _max: { dayIndex: true },
  });

  const item = await prisma.dailyLearningContent.create({
    data: {
      ...parsed.data,
      dayIndex: (maxDay._max.dayIndex ?? -1) + 1,
    },
  });

  return NextResponse.json({ ok: true, item }, { status: 201 });
}
