import { NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { ensureCuratedDailyLearningSeeded } from "@/lib/tech-intelligence";

export async function GET() {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await ensureCuratedDailyLearningSeeded();

  const [news, learning, feedback, issues, admins] = await Promise.all([
    prisma.techNews.findMany({ orderBy: { publishedAt: "desc" }, take: 80 }),
    prisma.dailyLearningContent.findMany({ orderBy: [{ category: "asc" }, { dayIndex: "asc" }] }),
    prisma.userFeedback.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.issueReport.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.user.findMany({
      where: { role: Role.ADMIN, deletedAt: null },
      select: { id: true, fullName: true },
    }),
  ]);

  return NextResponse.json({ news, learning, feedback, issues, admins });
}
