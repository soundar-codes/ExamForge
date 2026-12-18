import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

function buildLogWhere(params: {
  user?: string | null;
  role?: string | null;
  category?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
}) {
  const where: Record<string, unknown> = {};
  if (params.category) {
    where.action = { contains: params.category.trim(), mode: "insensitive" };
  }
  if (params.fromDate || params.toDate) {
    where.createdAt = {
      ...(params.fromDate ? { gte: new Date(params.fromDate) } : {}),
      ...(params.toDate ? { lte: new Date(params.toDate) } : {}),
    };
  }
  if (params.user || params.role) {
    where.actor = {
      ...(params.user
        ? {
            OR: [
              { email: { contains: params.user.trim(), mode: "insensitive" } },
              { fullName: { contains: params.user.trim(), mode: "insensitive" } },
            ],
          }
        : {}),
      ...(params.role && ["ADMIN", "TEACHER", "STUDENT"].includes(params.role) ? { role: params.role as Role } : {}),
    };
  }
  return where;
}

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const sp = req.nextUrl.searchParams;
  const where = buildLogWhere({
    user: sp.get("user"),
    role: sp.get("role"),
    category: sp.get("category"),
    fromDate: sp.get("fromDate"),
    toDate: sp.get("toDate"),
  });

  const [logs, totalCount] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 150,
      include: { actor: { select: { email: true, fullName: true, role: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);

  return NextResponse.json({ logs, totalCount });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === "string") : [];
  const clearAll = Boolean(body?.clearAll);

  if (!clearAll && ids.length === 0) {
    return NextResponse.json({ error: "Select logs to delete or confirm clearing all eligible logs." }, { status: 400 });
  }

  const where = clearAll
    ? buildLogWhere(body?.filters || {})
    : { id: { in: ids } };

  const deletedCount = await prisma.$transaction(async (tx) => {
    const del = await tx.auditLog.deleteMany({ where });
    return del.count;
  });

  return NextResponse.json({ ok: true, deletedCount });
}
