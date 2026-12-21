import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { refreshTechNewsFromFeeds } from "@/lib/tech-intelligence";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") || "local";
  const rl = checkRateLimit(`tech-news-refresh:${ip}`, 1, 15_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Please wait ${rl.retryAfterSec}s before refreshing again.` },
      { status: 429 }
    );
  }

  try {
    const result = await refreshTechNewsFromFeeds();
    if (result.sourcesSucceeded === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "Unable to reach upstream RSS feeds. Existing cached articles are preserved.",
          ...result,
          lastUpdated: result.lastSuccessfulRefreshAt,
        },
        { status: 502 }
      );
    }
    return NextResponse.json({
      ok: true,
      ...result,
      lastUpdated: result.lastSuccessfulRefreshAt,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to refresh feeds" },
      { status: 500 }
    );
  }
}
