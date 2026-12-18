import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { extractQuestionsFromFile } from "@/lib/question-parser";

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let teacherId = auth.user!.teacherId;
  if (!teacherId && auth.user!.role === Role.ADMIN) {
    teacherId = (await prisma.teacher.findFirst())?.id;
  }
  if (!teacherId) return NextResponse.json({ error: "Teacher profile required" }, { status: 400 });

  const formData = await req.formData().catch(() => null);
  const file = formData?.get("file");
  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "File upload required" }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const extracted = await extractQuestionsFromFile(buffer, file.name);
  if (extracted.error) {
    return NextResponse.json({ error: extracted.error }, { status: 400 });
  }
  if (extracted.questions.length === 0) {
    return NextResponse.json(
      { error: "No questions could be extracted from this file. Check the template format." },
      { status: 400 }
    );
  }

  const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");
  const batch = await prisma.importBatch.create({
    data: {
      teacherId,
      fileName: file.name.slice(0, 200),
      fileSize: buffer.length,
      fileHash,
      status: "PARSED",
      totalFound: extracted.questions.length,
    },
  });

  return NextResponse.json({
    batchId: batch.id,
    fileName: file.name,
    totalFound: extracted.questions.length,
    aiUsed: extracted.aiUsed,
    questions: extracted.questions,
  });
}
