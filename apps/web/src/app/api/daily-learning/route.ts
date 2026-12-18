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
    orderBy: [{ dayIndex: "asc" }, { createdAt: "asc" }],
  });

  const dayOfYear = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
  const dailyItems = LEARNING_CATEGORIES.map((cat) => {
    const pool = allActive.filter((x) => x.category === cat);
    if (pool.length === 0) return null;
    return pool[dayOfYear % pool.length];
  }).filter(Boolean);

  return NextResponse.json({
    items: dailyItems,
    totalCount: allActive.length,
  });
}
