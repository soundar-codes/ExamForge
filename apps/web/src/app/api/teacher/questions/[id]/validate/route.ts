import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { LANGUAGES, SupportedLanguage } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { getExecutionQueue } from "@/lib/queue";
import { z } from "zod";

const validateSchema = z.object({
  language: z.enum(LANGUAGES).optional(),
  code: z.string().min(1).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const q = await prisma.question.findUnique({ where: { id: questionId } });
  if (!q || q.deletedAt) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  if (auth.user!.role === Role.TEACHER && !q.isPublic && q.createdByTeacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = validateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const language = (parsed.data.language || q.referenceLanguage || "python") as SupportedLanguage;
  const code = parsed.data.code || q.referenceSolution;
  if (!code) {
    return NextResponse.json({ error: "No reference solution provided" }, { status: 400 });
  }

  const job = await getExecutionQueue().add("validate", {
    type: "VALIDATE",
    userId: auth.user!.sub,
    attemptId: `validate-${questionId}`,
    examId: "",
    questionId,
    language,
    code,
  });

  return NextResponse.json({ jobId: job.id });
}
