import { NextRequest, NextResponse } from "next/server";
import { refreshTechNewsFromFeeds } from "@/lib/tech-intelligence";

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = req.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  try {
    const result = await refreshTechNewsFromFeeds();
    if (result.sourcesSucceeded === 0) {
      return NextResponse.json(
        { ok: false, error: "All RSS sources failed", ...result },
        { status: 502 }
      );
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Cron refresh failed" },
      { status: 500 }
    );
  }
}
