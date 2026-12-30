import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { restoreReviewedSample } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { getExecutionQueue, getRedis } from "@/lib/queue";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const auth = await requireRole([Role.STUDENT, Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { jobId } = await params;

  if (jobId.startsWith("exam-sub-")) {
    // Authenticated database result remains available after Redis job eviction or outage.
    const state = await prisma.codeSubmission.findUnique({
      where: { id: jobId },
      select: { id: true, verdict: true, isFinal: true, attempt: { select: { studentId: true } } },
    });
    if (!state) return NextResponse.json({ status: "unknown" }, { status: 404 });
    if (auth.user!.role !== Role.STUDENT || state.attempt.studentId !== auth.user!.studentId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!state.isFinal) {
      if (state.verdict === "Queued") return NextResponse.json({ status: "waiting" });
      return NextResponse.json({ status: "failed", failedReason: state.verdict === "Cancelled"
        ? "Submission cancelled because the attempt was not eligible for grading."
        : "The execution service could not complete this submission. Contact your administrator; no grade was assigned." });
    }
    const receipt = await prisma.codeSubmission.findUnique({
      where: { id: jobId },
      select: { id: true, questionId: true, language: true, verdict: true, passedTests: true,
        totalTests: true, score: true, runtimeMs: true,
        attempt: { select: { studentId: true, examId: true, student: { select: { userId: true } } } },
        question: { select: { statement: true, marks: true } },
        caseResults: { include: { testCase: true } },
      },
    });
    if (!receipt || receipt.attempt.studentId !== auth.user!.studentId) return NextResponse.json({ status: "unknown" }, { status: 404 });
    // Fresh Redis payload includes transient visible diagnostics. Never depend on
    // this cache for the durable verdict and do not block the DB result on Redis.
    const raw = await Promise.race([
      getRedis().get(`job:result:${jobId}`).catch(() => null),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 500)),
    ]);
    if (raw) {
      try {
        const cached = JSON.parse(raw);
        if (cached.userId === auth.user!.sub && cached.submissionId === receipt.id) {
          return NextResponse.json({ status: "completed", result: cached });
        }
      } catch { /* use durable result */ }
    }
    const examQ = await prisma.examQuestion.findUnique({
      where: { examId_questionId: { examId: receipt.attempt.examId, questionId: receipt.questionId } },
      select: { marks: true },
    });
    return NextResponse.json({
      status: "completed",
      result: {
        jobId, userId: receipt.attempt.student.userId, type: "SUBMIT", questionId: receipt.questionId,
        submissionId: receipt.id, language: receipt.language, verdict: receipt.verdict, passedTests: receipt.passedTests,
        totalTests: receipt.totalTests, score: receipt.score, maxMarks: examQ?.marks ?? receipt.question.marks,
        runtimeMs: receipt.runtimeMs,
        results: [...receipt.caseResults].sort((a, b) => a.testCase.position - b.testCase.position).map((r, i) => ({
          caseNumber: i + 1, isHidden: r.testCase.isHidden, verdict: r.verdict, runtimeMs: r.runtimeMs,
          memoryMb: r.memoryMb,
          ...(r.testCase.isHidden ? {} : {
            input: restoreReviewedSample(receipt.question.statement, r.testCase).input,
            expectedOutput: restoreReviewedSample(receipt.question.statement, r.testCase).expectedOutput, actualOutput: r.actualOutput,
          }),
        })),
      },
    });
  }

  const job = await getExecutionQueue().getJob(jobId);
  if (job && auth.user!.role === Role.STUDENT && job.data?.userId !== auth.user!.sub) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const cached = await getRedis().get(`job:result:${jobId}`);
  if (cached) {
    const parsed = JSON.parse(cached) as { userId?: string };
    if (auth.user!.role === Role.STUDENT && parsed.userId !== auth.user!.sub) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ status: "completed", result: parsed });
  }
  if (!job) return NextResponse.json({ status: "unknown" }, { status: 404 });
  const state = await job.getState();
  return NextResponse.json({ status: state, result: job.returnvalue ?? null, failedReason: job.failedReason ?? null });
}
