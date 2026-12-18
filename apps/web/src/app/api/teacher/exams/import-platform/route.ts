import { NextRequest, NextResponse } from "next/server";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { fetchPlatformQuestions, type PlatformSource } from "@/lib/platform-importers";
import { z } from "zod";

const reqSchema = z.object({
  platform: z.enum(["leetcode", "codechef", "hackerrank"]),
  urls: z.array(z.string()).min(1).max(50),
});

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = reqSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid platform import request", details: parsed.error.flatten() }, { status: 400 });
  }

  const items = await fetchPlatformQuestions(parsed.data.platform as PlatformSource, parsed.data.urls);
  return NextResponse.json({ items });
}
