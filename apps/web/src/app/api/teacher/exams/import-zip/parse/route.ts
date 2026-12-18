import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { parseExamZip } from "@/lib/zip-exam-parser";

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const form = await req.formData().catch(() => null);
  const file = form?.get("file") as File | null;
  if (!file) {
    return NextResponse.json({ error: "ZIP file is required" }, { status: 400 });
  }
  if (!file.name.toLowerCase().endsWith(".zip")) {
    return NextResponse.json({ error: "Only .zip packages are supported" }, { status: 400 });
  }

  let teacherId = auth.user!.teacherId;
  if (!teacherId) {
    const t = await prisma.teacher.findFirst({ select: { id: true } });
    if (!t) return NextResponse.json({ error: "No teacher profile found" }, { status: 400 });
    teacherId = t.id;
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const parsed = await parseExamZip(buffer);
  if (parsed.error) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");
  const batch = await prisma.importBatch.create({
    data: {
      teacherId,
      fileName: file.name,
      fileSize: buffer.length,
      fileHash,
      totalFound: parsed.questions.length,
      status: "PENDING",
    },
  });

  return NextResponse.json({
    batchId: batch.id,
    exam: parsed.exam,
    questions: parsed.questions,
    warnings: parsed.warnings,
    totalFound: parsed.questions.length,
    validCount: parsed.questions.filter((q) => q.warnings.length === 0).length,
  });
}
