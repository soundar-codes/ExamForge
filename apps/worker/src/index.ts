import { Worker, Job, Queue } from "bullmq";
import Redis from "ioredis";
import { prisma, finalizeAttemptById } from "@exam/db";
import {
  fetchSinglePlatformUrl,
  restoreReviewedSample,
  fetchParsedTechNewsItems,
  type SupportedLanguage,
  type CheckerMode,
  type PlatformSource,
} from "@exam/shared";
import { createExecutionService } from "./execution";
import { executeSqlCases } from "./execution/sql-runner";
import { acceptedSubmissionMayGrade, shouldApplyGrade } from "./execution/submission-policy";

if (process.env.NODE_ENV === "production" && (!process.env.REDIS_URL || !process.env.DATABASE_URL)) {
  throw new Error("Production worker requires REDIS_URL and DATABASE_URL.");
}
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const requestedConcurrency = Number(process.env.WORKER_CONCURRENCY || 4);
if (!Number.isSafeInteger(requestedConcurrency) || requestedConcurrency < 1) {
  throw new Error("WORKER_CONCURRENCY must be a positive integer.");
}
const CONCURRENCY = process.env.EXECUTION_DRIVER?.trim().toLowerCase() === "onlinecompiler"
  ? Math.min(4, requestedConcurrency) : requestedConcurrency;

const redisOpts = {
  maxRetriesPerRequest: null as null,
  connectTimeout: 5000,
  ...(REDIS_URL.startsWith("rediss://") ? { tls: { rejectUnauthorized: false } } : {}),
};
const redisConn = new Redis(REDIS_URL, redisOpts);
const pubClient = new Redis(REDIS_URL, redisOpts);
const execService = createExecutionService();

export interface CodeJobPayload {
  type: "RUN" | "SUBMIT" | "VALIDATE" | "VALIDATE_REFERENCE";
  userId?: string;
  attemptId: string;
  examId: string;
  questionId: string;
  language: SupportedLanguage;
  code: string;
  customInput?: string;
  submissionId?: string;
  sampleCases?: { input: string; expectedOutput: string }[];
  candidateInputs?: string[];
  importItemId?: string;
}

async function publishRealtime(room: string, event: string, data: unknown) {
  await pubClient.publish("realtime:emit", JSON.stringify({ room, event, data }));
}

async function processJob(job: Job<CodeJobPayload>) {
  const { type, attemptId, examId, questionId, language, code, customInput } = job.data;

  // For durable submits, the database receipt is the source of truth. A duplicate
  // delivery after an acknowledged DB commit must not consume compiler quota again.
  if (type === "SUBMIT" && job.data.submissionId) {
    const receipt = await prisma.codeSubmission.findUnique({
      where: { id: job.data.submissionId },
      include: { attempt: { include: { student: { select: { userId: true } } } } },
    });
    if (!receipt || receipt.attemptId !== attemptId || receipt.questionId !== questionId ||
        receipt.attempt.examId !== examId || receipt.attempt.student.userId !== job.data.userId ||
        receipt.language !== language || receipt.code !== code) {
      throw new Error("Invalid durable submission receipt.");
    }
    if (receipt.isFinal) return { type: "SUBMIT", submissionId: receipt.id, questionId, verdict: receipt.verdict };
    if (receipt.verdict !== "Queued") throw new Error("Submission is no longer queued.");
    if (!acceptedSubmissionMayGrade(receipt.submittedAt, receipt.attempt)) {
      await prisma.codeSubmission.updateMany({
        where: { id: receipt.id, verdict: "Queued", isFinal: false }, data: { verdict: "Cancelled" },
      });
      throw new Error("Submission is not eligible for grading.");
    }
  }

  if (type === "VALIDATE_REFERENCE") {
    const sampleCases = job.data.sampleCases || [];
    const candidateInputs = job.data.candidateInputs || [];

    if (sampleCases.length > 0) {
      const sampleRes = await execService.execute({
        language,
        code,
        cases: sampleCases.map((sc, i) => ({
          id: `sample-${i}`,
          input: sc.input,
          expectedOutput: sc.expectedOutput,
          isHidden: false,
        })),
        timeLimitMs: 3000,
        memoryLimitMb: 256,
        checkerMode: "ignore_whitespace",
      });

      const allPass =
        !sampleRes.compileError &&
        sampleRes.results.length === sampleCases.length &&
        sampleRes.results.every((r) => r.verdict === "Accepted");

      if (!allPass) {
        return {
          type: "VALIDATE_REFERENCE",
          verified: false,
          validationStatus: "Needs Manual Validation",
          error: sampleRes.compileError || "Reference solution failed against original sample cases.",
        };
      }
    }

    const genRes = await execService.execute({
      language,
      code,
      cases: candidateInputs.map((inp, i) => ({
        id: `cand-${i}`,
        input: inp,
        isHidden: true,
      })),
      timeLimitMs: 3000,
      memoryLimitMb: 256,
      checkerMode: "ignore_whitespace",
    });

    if (genRes.compileError) {
      return {
        type: "VALIDATE_REFERENCE",
        verified: false,
        validationStatus: "Needs Manual Validation",
        error: genRes.compileError,
      };
    }

    const validCases = genRes.results
      .map((r, i) => ({
        input: candidateInputs[i],
        expectedOutput: (r.actualOutput ?? "").trim(),
        verdict: r.verdict,
      }))
      .filter((x) => !["Runtime Error", "Time Limit Exceeded", "Compilation Error", "Memory Limit Exceeded"].includes(x.verdict) && x.expectedOutput.length > 0)
      .map((x, idx) => ({
        input: x.input,
        expectedOutput: x.expectedOutput,
        isSample: false,
        isHidden: true,
        source: "examforge_generated",
        category: `ref_verified_${idx + 1}`,
        validated: true,
        weight: 2,
        groupName: "examforge_generated",
        explanation: `Reference Solution Verified Hidden Test #${idx + 1}`,
      }));

    if (validCases.length < 5) {
      return {
        type: "VALIDATE_REFERENCE",
        verified: false,
        validationStatus: "Needs Manual Validation",
        error: `Only ${validCases.length} valid cases produced (minimum 5 required).`,
      };
    }

    if (job.data.importItemId) {
      const existingItem = await prisma.platformImportItem.findUnique({ where: { id: job.data.importItemId } });
      if (existingItem) {
        const existingSamples = ((existingItem.testCasesJson as unknown as { isSample?: boolean }[]) || []).filter((t) => t.isSample);
        await prisma.platformImportItem.update({
          where: { id: existingItem.id },
          data: {
            status: "Ready for Approval",
            validationStatus: "Reference Solution Verified",
            oracleValidated: true,
            approved: true,
            errorMessage: null,
            testCasesJson: [...existingSamples, ...validCases] as unknown as object[],
          },
        });
      }
    }

    return {
      type: "VALIDATE_REFERENCE",
      verified: true,
      validationStatus: "Reference Solution Verified",
      generatedCases: validCases,
    };
  }

  const attemptExists = await prisma.attempt.findUnique({
    where: { id: attemptId },
    select: { id: true },
  });
  if (!attemptExists) {
    return { aborted: true, reason: "Attempt or exam was deleted" };
  }

  const question = await prisma.question.findUnique({
    where: { id: questionId },
    include: {
      testCases: { orderBy: { position: "asc" } },
      codeTemplates: true,
    },
  });

  if (!question) {
    throw new Error("Question not found");
  }

  // Merge locked head/tail template if present
  const qTpl = question.codeTemplates.find((t) => t.scope === "QUESTION" && t.language === language);
  const eTpl = await prisma.codeTemplate.findFirst({
    where: { scope: "EXAM", examId, language },
  });
  const gTpl = await prisma.codeTemplate.findFirst({
    where: { scope: "GLOBAL", language },
  });
  const tpl = qTpl || eTpl || gTpl;
  const fnName = question.functionName || "solve";
  const applyVars = (s: string) => s.replaceAll("{{function_name}}", fnName);
  const isStandalone =
    (language === "java" && /\bclass\s+Main\b/.test(code)) ||
    ((language === "cpp" || language === "c") && /\bint\s+main\s*\(/.test(code)) ||
    (language === "python" && /\bif\s+__name__\s*==\s*['"]__main__['"]/.test(code));
  const usedHead = tpl && !isStandalone ? applyVars(tpl.headCode) : "";
  const headLineOffset = usedHead ? usedHead.split("\n").length : 0;
  const fullCode =
    tpl && !isStandalone
      ? `${usedHead}\n${code}\n${applyVars(tpl.tailCode)}`
      : code;

  if (type === "RUN") {
    const cases =
      customInput !== undefined
        ? [{ id: "custom", input: customInput.replace(/\r\n?/g, "\n"), isHidden: false }]
        : question.testCases
            .filter((tc) => !tc.isHidden)
            .map((tc) => ({
              id: tc.id,
              input: restoreReviewedSample(question.statement, tc).input,
              expectedOutput: restoreReviewedSample(question.statement, tc).expectedOutput,
              isHidden: false,
            }));

    const execRes =
      question.type === "SQL" || language === "sql"
        ? await executeSqlCases({
            studentSql: code,
            schemaSql: question.sqlSchema,
            seedSql: question.sqlSeedData,
            orderSensitive: question.sqlOrderSensitive,
            cases,
            timeLimitMs: question.timeLimitMs,
          })
        : await execService.execute({
            language,
            code: fullCode,
            cases,
            timeLimitMs: question.timeLimitMs,
            memoryLimitMb: question.memoryLimitMb,
            checkerMode: question.checkerMode as CheckerMode,
            floatTolerance: question.floatTolerance,
            customCheckerConfig: question.customCheckerConfig as never,
            headLineOffset,
          });

    const safeRunResults = execRes.results.map((r, idx) => ({
      caseNumber: idx + 1,
      isHidden: false,
      verdict: r.verdict,
      runtimeMs: r.runtimeMs,
      memoryMb: r.memoryMb,
      input: cases[idx]?.input,
      expectedOutput: "expectedOutput" in (cases[idx] ?? {}) ? (cases[idx] as { expectedOutput?: string }).expectedOutput : undefined,
      actualOutput: r.actualOutput,
      stderr: r.stderr,
      errorCategory: r.errorCategory,
      diagnostics: r.diagnostics,
    }));

    const resultPayload = {
      jobId: job.id,
      userId: job.data.userId,
      type: "RUN",
      questionId,
      compileError: execRes.compileError,
      diagnostics: execRes.diagnostics,
      results: safeRunResults,
    };

    await pubClient.set(`job:result:${job.id}`, JSON.stringify(resultPayload), "EX", 300);
    await publishRealtime(`attempt:${attemptId}`, "job:result", resultPayload);
    return resultPayload;
  }

  if (type === "VALIDATE") {
    const allCases = question.testCases.map((tc) => ({
      id: tc.id,
      input: restoreReviewedSample(question.statement, tc).input,
      expectedOutput: restoreReviewedSample(question.statement, tc).expectedOutput,
      isHidden: tc.isHidden,
    }));
    const execRes = await execService.execute({
      language,
      code: fullCode,
      cases: allCases,
      timeLimitMs: question.timeLimitMs,
      memoryLimitMb: question.memoryLimitMb,
      checkerMode: question.checkerMode as CheckerMode,
      floatTolerance: question.floatTolerance,
      customCheckerConfig: question.customCheckerConfig as never,
    });
    const passedTests = execRes.results.filter((r) => r.verdict === "Accepted").length;
    const payload = {
      jobId: job.id,
      userId: job.data.userId,
      type: "VALIDATE",
      questionId,
      passedTests,
      totalTests: allCases.length,
      compileError: execRes.compileError,
      results: execRes.results,
    };
    await pubClient.set(`job:result:${job.id}`, JSON.stringify(payload), "EX", 300);
    return payload;
  }

  // SUBMIT: evaluate all test cases (sample + hidden)
  const examQ = await prisma.examQuestion.findUnique({
    where: { examId_questionId: { examId, questionId } },
  });
  const maxMarks = examQ?.marks ?? question.marks;

  const allCases = question.testCases.map((tc) => ({
    id: tc.id,
    input: restoreReviewedSample(question.statement, tc).input,
    expectedOutput: restoreReviewedSample(question.statement, tc).expectedOutput,
    isHidden: tc.isHidden,
    weight: tc.weight,
  }));

  if (allCases.length === 0) throw new Error("No configured test cases for this question.");

  const execRes =
    question.type === "SQL" || language === "sql"
      ? await executeSqlCases({
          studentSql: code,
          schemaSql: question.sqlSchema,
          seedSql: question.sqlSeedData,
          orderSensitive: question.sqlOrderSensitive,
          cases: allCases,
          timeLimitMs: question.timeLimitMs,
        })
      : await execService.execute({
          language,
          code: fullCode,
          cases: allCases,
          timeLimitMs: question.timeLimitMs,
          memoryLimitMb: question.memoryLimitMb,
          checkerMode: question.checkerMode as CheckerMode,
          floatTolerance: question.floatTolerance,
          customCheckerConfig: question.customCheckerConfig as never,
          headLineOffset,
        });

  if (execRes.results.length !== allCases.length || execRes.results.some((r, i) => r.caseId !== allCases[i].id)) {
    throw new Error("Incomplete grading result; no marks have been assigned.");
  }

  const totalWeight = allCases.reduce((s, c) => s + (c.weight || 1), 0) || 1;
  let passedWeight = 0;
  let passedTests = 0;
  let maxRuntime = 0;
  let maxMemory = 0;

  for (let i = 0; i < execRes.results.length; i++) {
    const r = execRes.results[i];
    const tc = allCases[i];
    if (r.verdict === "Accepted") {
      passedTests++;
      passedWeight += tc?.weight || 1;
    }
    if (r.runtimeMs > maxRuntime) maxRuntime = r.runtimeMs;
    if (r.memoryMb > maxMemory) maxMemory = r.memoryMb;
  }

  const score = question.partialScoring
    ? Math.round(((passedWeight / totalWeight) * maxMarks) * 100) / 100
    : passedTests === allCases.length
    ? maxMarks
    : 0;
  const overallVerdict = execRes.compileError
    ? "Compilation Error"
    : passedTests === allCases.length
    ? "Accepted"
    : execRes.results.find((r) => r.verdict !== "Accepted")?.verdict ?? "Wrong Answer";

  const submission = await prisma.$transaction(async (tx) => {
    // The same row lock used by acceptance and finalization prevents total-score
    // races when multiple questions complete at the same time.
    await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${attemptId} FOR UPDATE`;
    const attempt = await tx.attempt.findUnique({ where: { id: attemptId } });
    if (!attempt) throw new Error("Attempt not found.");
    const receipt = job.data.submissionId
      ? await tx.codeSubmission.findUnique({ where: { id: job.data.submissionId } })
      : null;
    if (job.data.submissionId && (!receipt || receipt.attemptId !== attemptId || receipt.questionId !== questionId ||
        receipt.code !== code || receipt.language !== language)) throw new Error("Invalid durable submission receipt.");
    if (receipt?.isFinal) return receipt;
    if (receipt) {
      if (receipt.verdict !== "Queued") return null;
      if (!acceptedSubmissionMayGrade(receipt.submittedAt, attempt)) {
        await tx.codeSubmission.update({ where: { id: receipt.id }, data: { verdict: "Cancelled" } });
        return null;
      }
    } else if (attempt.isLocked) {
      // Legacy jobs have no pre-deadline durable receipt; never reopen an attempt.
      throw new Error("Attempt is already locked.");
    }
    const resultData = {
      verdict: overallVerdict, passedTests, totalTests: allCases.length, score,
      runtimeMs: maxRuntime, memoryMb: maxMemory, isFinal: true,
      caseResults: { create: execRes.results.map((r, idx) => ({
        testCaseId: allCases[idx].id, verdict: r.verdict, runtimeMs: r.runtimeMs,
        memoryMb: r.memoryMb, actualOutput: allCases[idx].isHidden ? null : r.actualOutput,
      })) },
    };
    const latest = await tx.codeSubmission.findFirst({
      where: { attemptId, questionId },
      orderBy: { submissionSeq: "desc" }, select: { submissionSeq: true },
    });
    const sub = receipt
      ? await tx.codeSubmission.update({ where: { id: receipt.id }, data: resultData })
      : await tx.codeSubmission.create({ data: { ...resultData, attemptId, questionId, language, code,
          submissionSeq: (latest?.submissionSeq ?? 0) + 1 } });
    const newestOtherGrade = await tx.codeSubmission.findFirst({
      where: { attemptId, questionId, isFinal: true, id: { not: sub.id } },
      orderBy: { submissionSeq: "desc" }, select: { submissionSeq: true },
    });
    if (shouldApplyGrade(sub.submissionSeq, newestOtherGrade?.submissionSeq)) {
      // Do not overwrite a newer autosaved draft with older submitted source.
      await tx.answer.upsert({
        where: { attemptId_questionId: { attemptId, questionId } },
        update: { answered: true, score, maxScore: maxMarks, isCorrect: overallVerdict === "Accepted" },
        create: { attemptId, questionId, code, language, answered: true, score, maxScore: maxMarks,
          isCorrect: overallVerdict === "Accepted" },
      });
      const allAnswers = await tx.answer.findMany({ where: { attemptId }, select: { score: true, overrideScore: true } });
      const totalScore = allAnswers.reduce((acc, a) => acc + (a.overrideScore ?? a.score), 0);
      await tx.attempt.update({ where: { id: attemptId }, data: { totalScore } });
    }
    return sub;
  });
  if (!submission) throw new Error("Submission is no longer eligible for grading.");

  // Strip all hidden test case inputs/outputs before sending to client or Redis
  const safeResults = execRes.results.map((r, idx) => {
    const isHidden = allCases[idx].isHidden;
    return {
      caseNumber: idx + 1,
      isHidden,
      verdict: r.verdict,
      runtimeMs: r.runtimeMs,
      memoryMb: r.memoryMb,
      ...(isHidden
        ? {}
        : {
            input: allCases[idx].input,
            expectedOutput: allCases[idx].expectedOutput,
            actualOutput: r.actualOutput,
            stderr: r.stderr,
            errorCategory: r.errorCategory,
            diagnostics: r.diagnostics,
          }),
    };
  });

  const resultPayload = {
    jobId: job.id,
    userId: job.data.userId,
    type: "SUBMIT",
    questionId,
    submissionId: submission.id,
    language,
    verdict: overallVerdict,
    passedTests,
    totalTests: allCases.length,
    score,
    maxMarks,
    runtimeMs: maxRuntime,
    compileError: execRes.compileError,
    diagnostics: execRes.diagnostics,
    results: safeResults,
  };

  await pubClient.set(`job:result:${job.id}`, JSON.stringify(resultPayload), "EX", 300);
  await publishRealtime(`attempt:${attemptId}`, "job:result", resultPayload);
  return resultPayload;
}

async function main() {
  await prisma.$queryRaw`SELECT 1`;
  await pubClient.ping();
  let driverStatus: Record<string, boolean> = { sql: true, python: true, javascript: true, c: true, cpp: true, java: true };
  if (execService.verifyStartup) {
    driverStatus = await execService.verifyStartup();
    console.log(`[worker] Startup language verification (${execService.driverName}):`, driverStatus);
  }
  try {
    const sql = await executeSqlCases({ studentSql: "SELECT 42", cases: [{ id: "sql-smoke", input: "", expectedOutput: "42" }] });
    driverStatus.sql = sql.results[0]?.verdict === "Accepted";
  } catch { driverStatus.sql = false; }
  const publishDriverStatus = () =>
    pubClient
      .set(
        "worker:driver:status",
        JSON.stringify({ driver: execService.driverName, status: driverStatus, concurrency: CONCURRENCY, updatedAt: Date.now() }),
        "EX",
        180
      )
      .catch(() => {});

  const worker = new Worker<CodeJobPayload>("code-execution", async job => {
    if (driverStatus[job.data.language] !== true) throw new Error("Execution language unavailable on this worker");
    return processJob(job);
  }, {
    connection: redisConn as never,
    concurrency: CONCURRENCY,
  });

  await worker.waitUntilReady();
  await publishDriverStatus();
  const driverHeartbeat = setInterval(publishDriverStatus, 60_000);
  let verifying = false;
  const recoveryTimer = setInterval(async () => {
    if (verifying || !execService.verifyStartup || Object.values(driverStatus).every(Boolean)) return;
    verifying = true;
    try {
      await worker.pause();
      const recovered = await execService.verifyStartup();
      const sql = await executeSqlCases({ studentSql: "SELECT 42", cases: [{ id: "sql-smoke", input: "", expectedOutput: "42" }] });
      driverStatus = { ...recovered, sql: sql.results[0]?.verdict === "Accepted" };
      await publishDriverStatus();
    } catch { console.error("[worker] Compiler readiness recheck failed."); }
    finally { verifying = false; worker.resume(); }
  }, 300_000);

  // Database-backed outbox: submit-code can accept a student even while the
  // Redis transport is unavailable. Stable job IDs deduplicate reconciliation.
  const receiptQueue = new Queue<CodeJobPayload>("code-execution", { connection: redisConn as never });
  const knownQueued = new Set<string>();
  let reconciling = false;
  let lastFailedSweep = 0;
  async function reconcileReceipts() {
    if (reconciling) return;
    reconciling = true;
    try {
      if (Date.now() - lastFailedSweep >= 60000) {
        lastFailedSweep = Date.now();
        const failed = await receiptQueue.getJobs(["failed"], 0, 199);
        const failedReceiptIds = failed.flatMap(j => j.data.submissionId ? [j.data.submissionId] : []);
        if (failedReceiptIds.length) await prisma.codeSubmission.updateMany({
          where: { id: { in: failedReceiptIds }, verdict: "Queued", isFinal: false },
          data: { verdict: "Execution unavailable" },
        });
      }
      const receipts = await prisma.codeSubmission.findMany({
        where: { id: { startsWith: "exam-sub-" }, verdict: "Queued", isFinal: false },
        orderBy: { submittedAt: "asc" }, take: 120,
        include: { attempt: { include: { student: { select: { userId: true } } } } },
      });
      const cancelled = receipts.filter(r => !acceptedSubmissionMayGrade(r.submittedAt, r.attempt));
      if (cancelled.length) await prisma.codeSubmission.updateMany({
        where: { id: { in: cancelled.map(r => r.id) }, verdict: "Queued", isFinal: false },
        data: { verdict: "Cancelled" },
      });
      const eligible = receipts.filter(r => acceptedSubmissionMayGrade(r.submittedAt, r.attempt) && driverStatus[r.language] === true && !knownQueued.has(r.id));
      if (eligible.length) {
        await receiptQueue.addBulk(eligible.map(r => ({
        name: "submit",
        data: { type: "SUBMIT" as const, submissionId: r.id, userId: r.attempt.student.userId,
          attemptId: r.attemptId, examId: r.attempt.examId, questionId: r.questionId,
          language: r.language as SupportedLanguage, code: r.code },
        opts: { jobId: r.id, attempts: 1, removeOnComplete: { age: 86400, count: 2000 },
          removeOnFail: { age: 86400, count: 2000 } },
      })));
        for (const r of eligible) knownQueued.add(r.id);
      }
      const stillPending = new Set(receipts.map(r => r.id));
      for (const id of knownQueued) if (!stillPending.has(id)) knownQueued.delete(id);
    } catch {
      console.error("[worker] Receipt reconciliation temporarily unavailable; will retry.");
    } finally { reconciling = false; }
  }
  void reconcileReceipts();
  const receiptTimer = setInterval(() => void reconcileReceipts(), 5000);

  worker.on("completed", job => { if (job.data.submissionId) knownQueued.delete(job.data.submissionId); });
  worker.on("failed", (job, err) => {
    if (job?.data.submissionId) knownQueued.delete(job.data.submissionId);
    console.error(`[worker] Job ${job?.id} failed:`, err.message);
    if (job?.data.submissionId) void prisma.codeSubmission.updateMany({
      where: { id: job.data.submissionId, verdict: "Queued", isFinal: false },
      data: { verdict: "Execution unavailable" },
    }).catch(() => {});
  });

  console.log(`[worker] BullMQ worker listening on queue 'code-execution' (concurrency=${CONCURRENCY})`);

  const scheduleTimer = setInterval(async () => {
    try {
      const now = new Date();
      const dueExams = await prisma.exam.findMany({
        where: {
          deletedAt: null,
          status: "SCHEDULED",
          startTime: { lte: now },
          endTime: { gt: now },
        },
        select: {
          id: true,
          title: true,
          createdBy: { select: { userId: true } },
        },
      });
      for (const ex of dueExams) {
        const updated = await prisma.exam.updateMany({
          where: { id: ex.id, status: "SCHEDULED" },
          data: { status: "LIVE" },
        });
        if (updated.count > 0) {
          await prisma.notification.create({
            data: {
              examId: ex.id,
              senderId: ex.createdBy.userId,
              message: `Exam Now Available: Your scheduled exam "${ex.title}" is now available.`,
            },
          }).catch(() => {});
          await publishRealtime(`exam:${ex.id}`, "exam:available", {
            examId: ex.id,
            title: ex.title,
            activatedAt: now.toISOString(),
          });
        }
      }
      // Reconcile expired active attempts (fallback + safety net if delayed job missed)
      const expiredAttempts = await prisma.attempt.findMany({
        where: {
          isLocked: false,
          status: "IN_PROGRESS",
          expiresAt: { lte: now },
        },
        select: {
          id: true,
          examId: true,
          student: { select: { userId: true } },
        },
        take: 50,
      });
      for (const exp of expiredAttempts) {
        const fin = await finalizeAttemptById(exp.id, "TIMEOUT").catch(() => null);
        if (fin?.attempt && !fin.alreadySubmitted) {
          const payload = {
            attemptId: fin.attempt.id,
            examId: exp.examId,
            status: fin.attempt.status,
            totalScore: fin.attempt.totalScore,
            submittedAt: fin.attempt.submittedAt,
            reason: "TIMEOUT",
          };
          await Promise.all([
            publishRealtime(`attempt:${exp.id}`, "attempt:finalized", payload).catch(() => {}),
            publishRealtime(`user:${exp.student.userId}`, "attempt:finalized", payload).catch(() => {}),
            publishRealtime(`exam:${exp.examId}:monitors`, "student:submitted", payload).catch(() => {}),
          ]);
        }
      }
    } catch {
      // non-fatal scheduler tick
    }
  }, 3000);

  const autoSubmitWorker = new Worker<{ attemptId: string }>(
    "attempt-auto-submit",
    async (job) => {
      const { attemptId } = job.data;
      const fin = await finalizeAttemptById(attemptId, "TIMEOUT");
      if (fin?.attempt && !fin.alreadySubmitted) {
        const payload = {
          attemptId: fin.attempt.id,
          examId: fin.attempt.examId,
          status: fin.attempt.status,
          totalScore: fin.attempt.totalScore,
          submittedAt: fin.attempt.submittedAt,
          reason: "TIMEOUT",
        };
        await Promise.all([
          publishRealtime(`attempt:${attemptId}`, "attempt:finalized", payload).catch(() => {}),
          publishRealtime(`user:${fin.studentUserId}`, "attempt:finalized", payload).catch(() => {}),
          publishRealtime(`exam:${fin.attempt.examId}:monitors`, "student:submitted", payload).catch(() => {}),
        ]);
      }
    },
    { connection: redisConn as never, concurrency: 4 }
  );

  const platformImportWorker = new Worker<{ jobId: string; itemIds?: string[] }>(
    "platform-import",
    async (job) => {
      const { jobId, itemIds } = job.data;
      const jobExists = await prisma.platformImportJob.findUnique({ where: { id: jobId }, select: { id: true } });
      if (!jobExists) return;

      await prisma.platformImportJob.update({
        where: { id: jobId },
        data: { status: "PROCESSING" },
      });

      const items = await prisma.platformImportItem.findMany({
        where: {
          jobId,
          ...(itemIds?.length ? { id: { in: itemIds } } : { status: { in: ["Pending", "Failed"] } }),
        },
        orderBy: { position: "asc" },
      });

      const CONCURRENCY = 4;
      for (let i = 0; i < items.length; i += CONCURRENCY) {
        const chunk = items.slice(i, i + CONCURRENCY);
        await Promise.all(
          chunk.map(async (item) => {
            try {
              await prisma.platformImportItem.update({
                where: { id: item.id },
                data: { status: "Fetching", errorMessage: null },
              });
              const res = await fetchSinglePlatformUrl(item.url, item.platform as PlatformSource);
              if (res.question) {
                await prisma.platformImportItem.update({
                  where: { id: item.id },
                  data: { status: "Validating Tests" },
                });
              }
              await prisma.platformImportItem.update({
                where: { id: item.id },
                data: {
                  platform: res.platform,
                  status: res.status,
                  validationStatus: res.validationStatus,
                  errorMessage: res.status === "Ready for Approval" ? null : res.message,
                  title: res.question?.title ?? item.title ?? item.url,
                  difficulty: res.question?.difficulty ?? "Medium",
                  subject: res.question?.subject ?? "Algorithms",
                  topic: res.question?.topic ?? "Problem Solving",
                  statement: res.question?.statement ?? null,
                  constraints: res.question?.constraints ?? null,
                  ioFormat: res.question?.ioFormat ?? null,
                  oracleValidated: res.oracleValidated,
                  oracleName: res.oracleName ?? null,
                  testCasesJson: (res.question?.testCases ?? []) as unknown as object[],
                  approved: res.status === "Ready for Approval",
                },
              });
            } catch (err) {
              await prisma.platformImportItem.update({
                where: { id: item.id },
                data: {
                  status: "Failed",
                  errorMessage: err instanceof Error ? err.message : "Unexpected fetch error",
                },
              });
            }
          })
        );

        const allItems = await prisma.platformImportItem.findMany({
          where: { jobId },
          select: { status: true },
        });
        const done = allItems.filter((x) => !["Pending", "Fetching", "Extracted", "Generating Tests", "Validating Tests"].includes(x.status)).length;
        const ok = allItems.filter((x) => x.status === "Ready for Approval").length;
        const fail = allItems.filter((x) => x.status === "Failed" || x.status === "Invalid URL").length;
        await prisma.platformImportJob.update({
          where: { id: jobId },
          data: { completedCount: done, successCount: ok, failedCount: fail },
        });
      }

      const finalItems = await prisma.platformImportItem.findMany({
        where: { jobId },
        select: { status: true },
      });
      const ok = finalItems.filter((x) => x.status === "Ready for Approval").length;
      const fail = finalItems.filter((x) => x.status === "Failed" || x.status === "Invalid URL").length;
      const finalStatus = ok === 0 && fail === finalItems.length ? "FAILED" : fail > 0 ? "PARTIAL" : "COMPLETED";
      await prisma.platformImportJob.update({
        where: { id: jobId },
        data: {
          status: finalStatus,
          completedCount: finalItems.length,
          successCount: ok,
          failedCount: fail,
        },
      });
    },
    { connection: redisConn as never, concurrency: 1 }
  );

  interface McqWorkerRow {
    rowNumber: number;
    type: "MCQ_SINGLE" | "MCQ_MULTI";
    title: string;
    statement: string;
    difficulty: string;
    subject: string;
    topic: string;
    marks: number;
    negativeMarks: number;
    options: string[];
    correctIndices: number[];
    duplicateInFile?: boolean;
    errors: string[];
  }

  const mcqImportWorker = new Worker<{ mcqJobId: string; rows: McqWorkerRow[] }>(
    "mcq-import",
    async (job) => {
      const { mcqJobId, rows } = job.data;
      const existingJob = await prisma.mcqImportJob.findUnique({ where: { id: mcqJobId } });
      if (!existingJob || existingJob.status === "COMPLETED") return;

      await prisma.mcqImportJob.update({
        where: { id: mcqJobId },
        data: { status: "PROCESSING" },
      });

      const existingTitles = new Set(
        (
          await prisma.question.findMany({
            where: { type: { in: ["MCQ_SINGLE", "MCQ_MULTI"] }, deletedAt: null },
            select: { title: true },
          })
        ).map((q) => q.title.trim().toLowerCase())
      );

      let processed = 0;
      let created = 0;
      let duplicates = 0;
      let skipped = 0;
      let failed = 0;
      const errorRows: { rowNumber: number; title: string; reason: string }[] = [];
      const createdIds: string[] = [];
      const seenBatchTitles = new Set<string>();

      const BATCH_SIZE = 50;
      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        const chunk = rows.slice(i, i + BATCH_SIZE);
        for (const r of chunk) {
          processed++;
          if (r.duplicateInFile) {
            duplicates++;
            skipped++;
            errorRows.push({
              rowNumber: r.rowNumber,
              title: r.title || `Row ${r.rowNumber}`,
              reason: "Duplicate question in file",
            });
            continue;
          }
          if (r.errors && r.errors.length > 0) {
            failed++;
            errorRows.push({ rowNumber: r.rowNumber, title: r.title || `Row ${r.rowNumber}`, reason: r.errors.join("; ") });
            continue;
          }
          const normTitle = r.title.trim().toLowerCase();
          if (seenBatchTitles.has(normTitle) || existingTitles.has(normTitle)) {
            duplicates++;
            skipped++;
            errorRows.push({
              rowNumber: r.rowNumber,
              title: r.title,
              reason: seenBatchTitles.has(normTitle) ? "Duplicate question in file" : "Question already exists in Question Bank",
            });
            continue;
          }
          seenBatchTitles.add(normTitle);
          existingTitles.add(normTitle);

          try {
            const q = await prisma.question.create({
              data: {
                type: r.type,
                title: r.title.trim().slice(0, 200),
                statement: r.statement.trim(),
                difficulty: r.difficulty === "Easy" || r.difficulty === "Hard" ? r.difficulty : "Medium",
                subject: r.subject || "General",
                topic: r.topic || "General",
                marks: Number(r.marks) > 0 ? Number(r.marks) : 1,
                negativeMarks: Number(r.negativeMarks) >= 0 ? Number(r.negativeMarks) : 0,
                createdByTeacherId: existingJob.teacherId,
                mcqOptions: {
                  create: r.options.map((label, idx) => ({
                    label: label.trim(),
                    isCorrect: r.correctIndices.includes(idx),
                    position: idx,
                  })),
                },
              },
              select: { id: true },
            });
            created++;
            createdIds.push(q.id);
          } catch (err) {
            failed++;
            errorRows.push({
              rowNumber: r.rowNumber,
              title: r.title || `Row ${r.rowNumber}`,
              reason: err instanceof Error ? err.message : "Database insert failed",
            });
          }
        }

        await prisma.mcqImportJob.update({
          where: { id: mcqJobId },
          data: {
            processedCount: processed,
            createdCount: created,
            duplicateCount: duplicates,
            skippedCount: skipped,
            failedCount: failed,
            errorRowsJson: errorRows as never,
            createdIdsJson: createdIds as never,
          },
        });
      }

      const finalStatus = created === 0 && failed > 0 ? "FAILED" : failed > 0 || duplicates > 0 ? "PARTIAL" : "COMPLETED";
      await prisma.mcqImportJob.update({
        where: { id: mcqJobId },
        data: {
          status: finalStatus,
          processedCount: rows.length,
          createdCount: created,
          duplicateCount: duplicates,
          skippedCount: skipped,
          failedCount: failed,
          errorRowsJson: errorRows as never,
          createdIdsJson: createdIds as never,
        },
      });
    },
    { connection: redisConn as never, concurrency: 2 }
  );

  async function runDailyTechNewsIfStale() {
    try {
      const metaRaw = await pubClient.get("tech_news:refresh_meta").catch(() => null);
      if (metaRaw) {
        const meta = JSON.parse(metaRaw) as { lastSuccessfulRefreshAt?: string | null };
        if (meta.lastSuccessfulRefreshAt) {
          const ageMs = Date.now() - new Date(meta.lastSuccessfulRefreshAt).getTime();
          if (ageMs < 24 * 60 * 60 * 1000) return;
        }
      }
      if (!(await pubClient.set("tech_news:refresh_gate", "1", "EX", 60, "NX"))) return;
      const { items, sourcesSucceeded, sourcesFailed, errors } = await fetchParsedTechNewsItems();
      const now = new Date();
      const { count: inserted } = await prisma.techNews.createMany({
        data: items.map(item => ({ ...item, fetchedAt: now })),
        skipDuplicates: true,
      });
      const skippedExisting = items.length - inserted;
      const prevMeta = metaRaw ? (JSON.parse(metaRaw) as { lastSuccessfulRefreshAt?: string | null }) : null;
      const nextMeta = {
        lastSuccessfulRefreshAt: sourcesSucceeded > 0 ? now.toISOString() : prevMeta?.lastSuccessfulRefreshAt ?? null,
        lastAttemptAt: now.toISOString(),
        inserted,
        skippedExisting,
        sourcesSucceeded,
        sourcesFailed,
        errors,
      };
      if (errors.length > 0) {
        console.error("[worker:tech-news] RSS fetch errors:", errors.join(" | "));
      }
      await pubClient.set("tech_news:refresh_meta", JSON.stringify(nextMeta), "EX", 7 * 24 * 3600).catch(() => {});
      console.log(`[worker:tech-news] Daily sync done: inserted=${inserted}, skipped=${skippedExisting}, ok=${sourcesSucceeded}, fail=${sourcesFailed}`);
    } catch (err) {
      console.error("[worker:tech-news] Failed daily sync:", err);
    }
  }
  void runDailyTechNewsIfStale();
  const techNewsTimer = setInterval(() => {
    void runDailyTechNewsIfStale();
  }, 6 * 60 * 60 * 1000);

  async function shutdown() {
    console.log("[worker] Shutting down gracefully...");
    clearInterval(scheduleTimer);
    clearInterval(driverHeartbeat);
    clearInterval(recoveryTimer);
    clearInterval(techNewsTimer);
    clearInterval(receiptTimer);
    await receiptQueue.close().catch(() => {});
    // Let the short-lived heartbeat expire; a replacement may already own the key.
    await Promise.allSettled([worker.close(), autoSubmitWorker.close(), platformImportWorker.close(), mcqImportWorker.close()]);
    await Promise.allSettled([redisConn.quit(), pubClient.quit(), prisma.$disconnect()]);
    process.exit(0);
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error("[worker] Fatal error:", e);
  process.exit(1);
});

