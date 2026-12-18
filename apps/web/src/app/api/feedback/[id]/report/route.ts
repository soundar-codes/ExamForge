import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ip = req.headers.get("x-forwarded-for") || "local";
  const rl = checkRateLimit(`feedback-report:${ip}`, 3, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many reports. Please try again later." }, { status: 429 });
  }

  const { id } = await params;
  const existing = await prisma.userFeedback.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: "Feedback not found" }, { status: 404 });

  await prisma.userFeedback.update({
    where: { id },
    data: { reportCount: { increment: 1 } },
  });

  return NextResponse.json({ ok: true, message: "Report submitted for administrator review." });
}
