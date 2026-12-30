import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const precheckSchema = z.object({
  latencyMs: z.number().min(0),
  downloadMbps: z.number().min(0),
  jitterMs: z.number().min(0).default(0),
  wsConnected: z.boolean(),
  cameraOk: z.boolean(),
  browserOk: z.boolean(),
  passed: z.boolean(),
  extensionVerified: z.boolean().default(false),
  extensionConfirmed: z.boolean().default(false),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: {
      id: true,
      title: true,
      isPractice: true,
      durationMinutes: true,
      instructions: true,
      proctoringConfig: true,
      status: true,
      examMode: true,
      allowedLanguages: true,
      examQuestions: { select: { question: { select: { type: true, allowedLanguages: true } } } },
    },
  });
  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });

  const requiredLanguages = exam.examMode === "MCQ_ONLY" ? [] : [...new Set(exam.examQuestions.flatMap(({ question }) =>
    question.type === "SQL" ? ["sql"] : question.type === "CODING" ? (question.allowedLanguages.length ? question.allowedLanguages : exam.allowedLanguages) : []))];
  const { examQuestions, allowedLanguages, ...publicExam } = exam;
  return NextResponse.json({ exam: { ...publicExam, requiredLanguages }, pingPayload: "0".repeat(32 * 1024) });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const body = await req.json().catch(() => null);
  const parsed = precheckSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const enrollment = await prisma.examStudent.findUnique({ where: { examId_studentId: { examId, studentId: auth.user!.studentId! } }, select: { exam: { select: { isPractice: true, deletedAt: true } } } });
  if (!enrollment || enrollment.exam.deletedAt) return NextResponse.json({ error: "Exam not available" }, { status: 403 });
  if (!enrollment.exam.isPractice && (!d.extensionVerified || !d.extensionConfirmed || !d.cameraOk || !d.browserOk || !d.passed)) {
    return NextResponse.json({ error: "Complete the extension check, confirmation, camera and browser checks before starting the exam." }, { status: 403 });
  }
  const result = await prisma.$transaction(async tx => {
    const check = await tx.systemCheckResult.create({
    data: {
      studentId: auth.user!.studentId!,
      examId,
      latencyMs: d.latencyMs,
      downloadMbps: d.downloadMbps,
      jitterMs: d.jitterMs,
      wsConnected: d.wsConnected,
      cameraOk: d.cameraOk,
      browserOk: d.browserOk,
      passed: d.passed,
    },
    });
    if (!enrollment.exam.isPractice) await tx.auditLog.create({ data: { actorId: auth.user!.sub, action: "EXAM_EXTENSION_PRECHECK", entityType: "exam", entityId: examId,
      metadata: { systemCheckId: check.id, extensionVerified: d.extensionVerified, extensionConfirmed: d.extensionConfirmed } } });
    return check;
  });

  return NextResponse.json({ result });
}
