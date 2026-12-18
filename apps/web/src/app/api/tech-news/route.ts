import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { ensureFreshTechNewsIfStale, TECH_CATEGORIES } from "@/lib/tech-intelligence";

export async function GET(req: NextRequest) {
  const category = req.nextUrl.searchParams.get("category")?.trim() || "";
  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  const featuredOnly = req.nextUrl.searchParams.get("featuredOnly") === "1";
  const limitParam = Number(req.nextUrl.searchParams.get("limit") || "40");
  const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 100) : 40;

  const { degraded } = await ensureFreshTechNewsIfStale();

  const where = {
    isHidden: false,
    ...(featuredOnly ? { isFeatured: true } : {}),
    ...(category && category !== "ALL" ? { category } : {}),
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: "insensitive" as const } },
            { summary: { contains: q, mode: "insensitive" as const } },
            { sourceName: { contains: q, mode: "insensitive" as const } },
            { category: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  let articles = await prisma.techNews.findMany({
    where,
    orderBy: [{ isFeatured: "desc" }, { publishedAt: "desc" }],
    take: limit,
  });

  // If featuredOnly requested but admin hasn't pinned any yet, fall back to latest non-hidden
  if (featuredOnly && articles.length === 0) {
    articles = await prisma.techNews.findMany({
      where: { isHidden: false },
      orderBy: { publishedAt: "desc" },
      take: limit,
    });
  }

  const latestFetch = await prisma.techNews.findFirst({
    orderBy: { fetchedAt: "desc" },
    select: { fetchedAt: true },
  });

  return NextResponse.json({
    articles,
    lastUpdated: latestFetch?.fetchedAt?.toISOString() ?? null,
    categories: TECH_CATEGORIES,
    degraded,
  });
}
