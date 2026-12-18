import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const updateIssueSchema = z.object({
  status: z.enum(["NEW", "UNDER_REVIEW", "IN_PROGRESS", "RESOLVED", "CLOSED"]).optional(),
  adminNotes: z.string().max(2000).optional().nullable(),
  assignedAdminId: z.string().optional().nullable(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = updateIssueSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid issue update payload" }, { status: 400 });
  }

  const updated = await prisma.issueReport.update({
    where: { id },
    data: {
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
      ...(parsed.data.adminNotes !== undefined ? { adminNotes: parsed.data.adminNotes } : {}),
      ...(parsed.data.assignedAdminId !== undefined ? { assignedAdminId: parsed.data.assignedAdminId || null } : {}),
      updatedBy: auth.user!.sub,
    },
  });

  return NextResponse.json({ ok: true, issue: updated });
}
