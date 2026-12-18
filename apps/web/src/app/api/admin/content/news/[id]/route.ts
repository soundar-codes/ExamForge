import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const body = await req.json().catch(() => ({}));

  const updated = await prisma.techNews.update({
    where: { id },
    data: {
      ...(typeof body.isHidden === "boolean" ? { isHidden: body.isHidden } : {}),
      ...(typeof body.isFeatured === "boolean" ? { isFeatured: body.isFeatured } : {}),
    },
  });

  return NextResponse.json({ ok: true, article: updated });
}
