import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { LANGUAGES, isSuspendedSecurityState } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

export const preferredRegion = ["sin1"];

const examQCache = new Map<string, { allowed: string[]; type: string; exp: number }>();

const submitCodeSchema = z.object({
  questionId: z.string(),
  language: z.enum(LANGUAGES),
  code: z.string().max(100_000),
  requestId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { attemptId } = await params;
  const parsed = submitCodeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map(i => i.message).join("; ") }, { status: 400 });
  const d = parsed.data;
  const jobId = "exam-sub-" + (d.requestId ?? randomUUID());
  const rl = checkRateLimit(`submit:${auth.user!.sub}:${attemptId}`, 20, 10_000);
  if (!rl.allowed) return NextResponse.json({ error: `Please wait ${rl.retryAfterSec}s before submitting again.` }, { status: 429 });

  try {
    const accepted = await prisma.$transaction(async tx => {
      // Serialize acceptance with finalization and with concurrent submissions for this attempt.
      // The DB row is the durable queue receipt; no Redis/network call is made inside this lock.
      await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${attemptId} FOR UPDATE`;
      const attempt = await tx.attempt.findUnique({ where: { id: attemptId }, include: { exam: { select: { isPractice: true, examMode: true, deletedAt: true, endTime: true } } } });
      if (!attempt || attempt.studentId !== auth.user!.studentId || attempt.exam.deletedAt) {
        return { ok: false as const, status: 404, error: "Attempt not found" };
      }
      const effectiveExpiresMs = attempt.exam.isPractice
        ? attempt.expiresAt.getTime()
        : attempt.exam.endTime.getTime();
      const existing = await tx.codeSubmission.findUnique({ where: { id: jobId } });
      if (existing) {
        if (existing.attemptId !== attemptId || existing.questionId !== d.questionId || existing.code !== d.code || existing.language !== d.language) {
          return { ok: false as const, status: 409, error: "Submission request ID already used." };
        }
        return { ok: true as const, jobId: existing.id };
      }
      if (attempt.exam.examMode === "MCQ_ONLY") return { ok: false as const, status: 403, error: "Code submission is disabled for MCQ-only examinations." };
      if (attempt.isLocked) return { ok: false as const, status: 409, error: "Attempt is locked" };
      if (Date.now() >= effectiveExpiresMs) return { ok: false as const, status: 409, error: "Exam time expired.", expired: true };
      if (!attempt.exam.isPractice && isSuspendedSecurityState(attempt.securityState)) return { ok: false as const, status: 403, error: attempt.securityReason || "Examination is suspended." };
      if (!attempt.exam.isPractice && ["CAMERA_INVALID", "CAMERA_RECOVERING"].includes(attempt.cameraState)) return { ok: false as const, status: 403, error: "Camera validation required before submitting code." };

      const cacheKey = `${attempt.examId}:${d.questionId}`;
      const cachedEq = examQCache.get(cacheKey);
      const eqFresh = cachedEq && cachedEq.exp > Date.now() ? cachedEq : null;
      const [examQuestion, latest] = await Promise.all([
        eqFresh
          ? Promise.resolve(null)
          : tx.examQuestion.findUnique({
              where: { examId_questionId: { examId: attempt.examId, questionId: d.questionId } },
              select: { question: { select: { type: true, allowedLanguages: true } }, exam: { select: { allowedLanguages: true } } },
            }),
        tx.codeSubmission.findFirst({
          where: { attemptId, questionId: d.questionId },
          orderBy: { submissionSeq: "desc" },
          select: { id: true, code: true, language: true, submissionSeq: true },
        }),
      ]);
      let qType: string;
      let allowed: string[];
      if (eqFresh) {
        qType = eqFresh.type;
        allowed = eqFresh.allowed;
      } else {
        if (!examQuestion || !["CODING", "SQL"].includes(examQuestion.question.type)) {
          return { ok: false as const, status: 404, error: "Coding question not found in this exam." };
        }
        qType = examQuestion.question.type;
        allowed = qType === "SQL"
          ? ["sql"]
          : (examQuestion.question.allowedLanguages.length ? examQuestion.question.allowedLanguages : examQuestion.exam.allowedLanguages);
        if (examQCache.size >= 500) examQCache.clear();
        examQCache.set(cacheKey, { type: qType, allowed, exp: Date.now() + 10_000 });
      }
      if (!allowed.includes(d.language)) return { ok: false as const, status: 400, error: "This language is not allowed for this question." };

      // Decoupled durable submissions: students may submit ALL coding questions and resubmit
      // corrected code throughout the active exam regardless of pending evaluation jobs.
      // Same-source retries return the existing receipt (idempotent, no duplicates).
      if (latest && latest.code === d.code && latest.language === d.language) {
        return { ok: true as const, jobId: latest.id, duplicate: true };
      }
      const acceptedAt = new Date();
      if (acceptedAt.getTime() >= effectiveExpiresMs) return { ok: false as const, status: 409, error: "Exam time expired.", expired: true };
      await tx.answer.updateMany({ where: { attemptId, questionId: d.questionId }, data: { code: d.code, language: d.language } });
      if (latest) {
        await tx.codeSubmission.updateMany({
          where: { attemptId, questionId: d.questionId, isFinal: true },
          data: { isFinal: false },
        });
      }
      const receipt = await tx.codeSubmission.create({
        data: {
          id: jobId,
          attemptId,
          questionId: d.questionId,
          language: d.language,
          code: d.code,
          verdict: "Queued",
          isFinal: true,
          submissionSeq: (latest?.submissionSeq ?? 0) + 1,
          submittedAt: acceptedAt,
        },
        select: { id: true },
      });
      return { ok: true as const, jobId: receipt.id };
    }, { maxWait: 15000, timeout: 20000 });
    if (!accepted.ok) {
      if ("expired" in accepted && accepted.expired) {
        const fin = await finalizeAttemptById(attemptId, "TIMEOUT");
        if (fin?.attempt && !fin.alreadySubmitted) {
          await publishRealtimeEvent(`attempt:${attemptId}`, "attempt:finalized", { attemptId, status: fin.attempt.status, reason: "TIMEOUT" }).catch(() => {});
        }
      }
      return NextResponse.json({ error: accepted.error, expired: "expired" in accepted && accepted.expired }, { status: accepted.status });
    }
    // The hosted worker reconciles this durable row into BullMQ. A Redis outage
    // cannot make a successfully accepted exam submission disappear.
    return NextResponse.json({ jobId: accepted.jobId, queued: true }, { status: 202 });
  } catch (err) {
    const recovered = await prisma.codeSubmission.findUnique({ where: { id: jobId }, select: { id: true, attemptId: true } }).catch(() => null);
    if (recovered && recovered.attemptId === attemptId) {
      return NextResponse.json({ jobId: recovered.id, queued: true, duplicate: true }, { status: 202 });
    }
    console.error("[submit-code] Durable submission acceptance failed:", err instanceof Error ? err.name : "unknown");
    return NextResponse.json({ error: "Unable to confirm submission. Your original request ID can be checked or retried." }, { status: 503 });
  }
}
