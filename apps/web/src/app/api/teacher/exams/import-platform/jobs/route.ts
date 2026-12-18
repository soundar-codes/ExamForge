import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { detectPlatformFromUrl, type PlatformSource } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { getPlatformImportQueue } from "@/lib/queue";
import { z } from "zod";

const createJobSchema = z.object({
  platform: z.enum(["leetcode", "codechef", "hackerrank"]).default("leetcode"),
  urls: z.array(z.string()).min(1).max(200),
});

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = createJobSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid bulk import request", details: parsed.error.flatten() }, { status: 400 });
  }

  // Deduplicate URLs preserving order
  const uniqueUrls = Array.from(new Set(parsed.data.urls.map((u) => u.trim()).filter(Boolean)));
  if (uniqueUrls.length === 0) {
    return NextResponse.json({ error: "At least one URL is required" }, { status: 400 });
  }
  if (uniqueUrls.length > 100) {
    return NextResponse.json({ error: `Maximum 100 URLs per batch (received ${uniqueUrls.length}).` }, { status: 400 });
  }

  let teacherId = auth.user!.teacherId;
  if (!teacherId) {
    const t = await prisma.teacher.findFirst({ select: { id: true } });
    if (!t) return NextResponse.json({ error: "Teacher profile required" }, { status: 400 });
    teacherId = t.id;
  }

  const job = await prisma.platformImportJob.create({
    data: {
      teacherId,
      platform: parsed.data.platform,
      status: "PENDING",
      totalUrls: uniqueUrls.length,
      items: {
        create: uniqueUrls.map((url, idx) => ({
          position: idx,
          url,
          platform: detectPlatformFromUrl(url, parsed.data.platform as PlatformSource),
          status: "Pending",
        })),
      },
    },
    include: {
      items: { orderBy: { position: "asc" } },
    },
  });

  await getPlatformImportQueue().add("import-batch", { jobId: job.id });

  return NextResponse.json({
    ok: true,
    jobId: job.id,
    totalUrls: uniqueUrls.length,
    job,
  }, { status: 201 });
}

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const jobId = req.nextUrl.searchParams.get("jobId");
  let teacherId = auth.user!.teacherId;
  if (!teacherId && auth.user!.role === Role.ADMIN) {
    teacherId = (await prisma.teacher.findFirst({ select: { id: true } }))?.id;
  }

  const job = jobId
    ? await prisma.platformImportJob.findUnique({
        where: { id: jobId },
        include: { items: { orderBy: { position: "asc" } } },
      })
    : teacherId
    ? await prisma.platformImportJob.findFirst({
        where: { teacherId },
        orderBy: { createdAt: "desc" },
        include: { items: { orderBy: { position: "asc" } } },
      })
    : null;

  if (!job) {
    return NextResponse.json({ job: null, items: [], counts: { total: 0, success: 0, generating: 0, needsManual: 0, failed: 0 } });
  }

  if (auth.user!.role === Role.TEACHER && job.teacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const items = job.items;
  const counts = {
    total: items.length,
    success: items.filter((i) => i.status === "Ready for Approval").length,
    generating: items.filter((i) => ["Pending", "Fetching", "Extracted", "Generating Tests", "Validating Tests"].includes(i.status)).length,
    needsManual: items.filter((i) => i.status === "Partially Imported" || i.status === "Needs Manual Validation").length,
    failed: items.filter((i) => i.status === "Failed" || i.status === "Invalid URL").length,
  };

  return NextResponse.json({ job, items, counts });
}
