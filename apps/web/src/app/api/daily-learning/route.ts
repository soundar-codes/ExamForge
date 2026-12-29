import { NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { ensureCuratedDailyLearningSeeded } from "@/lib/tech-intelligence";

const LEARNING_CATEGORIES = [
  "DSA",
  "SQL_DBMS",
  "OS",
  "NETWORKS",
  "PROGRAMMING",
  "CYBERSECURITY",
  "INTERVIEW",
] as const;

export async function GET() {
  await ensureCuratedDailyLearningSeeded();

  const allActive = await prisma.dailyLearningContent.findMany({
    where: { isActive: true },
    orderBy: [{ dayIndex: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });

  const istMs = Date.now() + 330 * 60_000;
  const day = Math.floor(istMs / 86_400_000);
  const ttl = Math.max(1, Math.min(300, Math.floor((86_400_000 - istMs % 86_400_000) / 1000)));
  const dailyItems = LEARNING_CATEGORIES.map((cat) => {
    const pool = allActive.filter((x) => x.category === cat);
    if (pool.length === 0) return null;
    return pool[day % pool.length];
  }).filter(Boolean);

  return NextResponse.json({
    items: dailyItems,
    totalCount: allActive.length,
  }, { headers: { "Cache-Control": `public, max-age=0, s-maxage=${ttl}` } });
}
