import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET() {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const logs = await prisma.auditLog.findMany({
    where: { actorId: auth.user!.sub },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const totalCount = await prisma.auditLog.count({
    where: { actorId: auth.user!.sub },
  });

  return NextResponse.json({ logs, totalCount });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  const ids: string[] | null = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === "string") : null;

  const result = await prisma.$transaction(async (tx) => {
    const del = await tx.auditLog.deleteMany({
      where: {
        actorId: auth.user!.sub,
        ...(ids && ids.length > 0 ? { id: { in: ids } } : {}),
      },
    });
    return del.count;
  });

  return NextResponse.json({ ok: true, deletedCount: result });
}
