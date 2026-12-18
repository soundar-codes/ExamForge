import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const modSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED", "HIDDEN", "PENDING"]).optional(),
  isFeatured: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = modSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid moderation payload" }, { status: 400 });
  }

  if (parsed.data.isFeatured === true) {
    const featuredCount = await prisma.userFeedback.count({
      where: { isFeatured: true, id: { not: id } },
    });
    if (featuredCount >= 3) {
      return NextResponse.json(
        { error: "Maximum 3 featured reviews are allowed on the homepage. Unfeature one first." },
        { status: 400 }
      );
    }
  }

  const updated = await prisma.userFeedback.update({
    where: { id },
    data: {
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
      ...(typeof parsed.data.isFeatured === "boolean" ? { isFeatured: parsed.data.isFeatured } : {}),
      ...(parsed.data.status && parsed.data.status !== "APPROVED" ? { isFeatured: false } : {}),
      moderatedBy: auth.user!.sub,
      moderatedAt: new Date(),
    },
  });

  return NextResponse.json({ ok: true, feedback: updated });
}
