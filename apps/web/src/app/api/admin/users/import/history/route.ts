import { NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET() {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const logs = await prisma.studentImportLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  return NextResponse.json({ logs });
}
