import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { extractQuestionsFromFile, parseStructuredTextQuestions } from "@/lib/question-parser";
import { buildContentBlocksFromQuestion } from "@exam/shared";

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let teacherId = auth.user!.teacherId;
  if (!teacherId && auth.user!.role === Role.ADMIN) {
    teacherId = (await prisma.teacher.findFirst())?.id;
  }
  if (!teacherId) return NextResponse.json({ error: "Teacher profile required" }, { status: 400 });

  const formData = await req.formData().catch(() => null);
  const ocrTextRaw = formData?.get("ocrText");
  const file = formData?.get("file");

  // Browser-side OCR path for scanned/mixed PDFs (zero server OCR cost, same validation pipeline)
  if (typeof ocrTextRaw === "string" && ocrTextRaw.trim().length > 0) {
    const fileName = file instanceof File ? file.name : "scanned.pdf";
    const fileSize = file instanceof File ? file.size : Buffer.byteLength(ocrTextRaw, "utf8");
    const questions = parseStructuredTextQuestions(ocrTextRaw.slice(0, 500_000)).map((q) => ({
      ...q,
      contentBlocks: buildContentBlocksFromQuestion(q),
    }));
    if (questions.length === 0) {
      return NextResponse.json(
        { error: "No readable questions could be structured from the OCR text. Please check document clarity or use a supported format." },
        { status: 400 }
      );
    }
    const fileHash = crypto.createHash("sha256").update(ocrTextRaw).digest("hex");
    const batch = await prisma.importBatch.create({
      data: {
        teacherId,
        fileName: fileName.slice(0, 200),
        fileSize,
        fileHash,
        status: "PARSED",
        totalFound: questions.length,
      },
    });
    return NextResponse.json({
      batchId: batch.id,
      fileName,
      totalFound: questions.length,
      aiUsed: false,
      ocrUsed: true,
      questions,
    });
  }

  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "File upload required" }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const extracted = await extractQuestionsFromFile(buffer, file.name);
  if (extracted.error) {
    const needsOcr = /OCR required/i.test(extracted.error);
    return NextResponse.json(
      { error: extracted.error, needsOcr },
      { status: 400 }
    );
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
