import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { getPlatformImportQueue } from "@/lib/queue";

export async function POST(req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { jobId } = await params;
  const job = await prisma.platformImportJob.findUnique({ where: { id: jobId } });
  if (!job) return NextResponse.json({ error: "Import job not found" }, { status: 404 });
  if (auth.user!.role === Role.TEACHER && job.teacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const itemIds: string[] | undefined = Array.isArray(body?.itemIds) ? body.itemIds : undefined;

  const targetItems = await prisma.platformImportItem.findMany({
    where: {
      jobId,
      ...(itemIds?.length
        ? { id: { in: itemIds } }
        : { status: { in: ["Failed", "Invalid URL", "Needs Manual Validation", "Partially Imported"] } }),
    },
    select: { id: true },
  });

  if (targetItems.length === 0) {
    return NextResponse.json({ error: "No failed or incomplete items to retry" }, { status: 400 });
  }

  const ids = targetItems.map((t) => t.id);
  await prisma.platformImportItem.updateMany({
    where: { id: { in: ids } },
    data: { status: "Pending", errorMessage: null },
  });
  await prisma.platformImportJob.update({
    where: { id: jobId },
    data: { status: "PENDING" },
  });

  await getPlatformImportQueue().add("import-retry", { jobId, itemIds: ids });

  return NextResponse.json({ ok: true, retriedCount: ids.length });
}
