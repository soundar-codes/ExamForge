import { globalSubmitEligibleAt, restoreReviewedSample, seededShuffle, shouldShuffleOptions, submitEligibleAt } from "@exam/shared";
import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { ensureExamSnapshot } from "@/lib/exam-snapshot";
import { loadExamTemplates } from "@/lib/templates";
import { buildCanonicalQuestionSpec } from "@/lib/coding-engine/spec-builder";
import { formatStudentIoFormat, sanitizeStudentContentBlocks } from "@/lib/coding-engine/io-formatter";
import { generateStarterCodeForLanguage } from "@/lib/coding-engine/starter-generator";
import type { CodingLanguage } from "@/lib/coding-engine/types";
import { getAutoSubmitQueue } from "@/lib/queue";
import { syncStudentTargetedExams } from "@/lib/exam-eligibility";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const studentId = auth.user!.studentId!;
  const { id: examId } = await params;
  const body = await req.json().catch(() => ({}));

  await syncStudentTargetedExams(studentId).catch(() => 0);

  const enrollment = await prisma.examStudent.findUnique({
    where: { examId_studentId: { examId, studentId } },
    include: {
      exam: {
        include: {
          sections: { orderBy: { position: "asc" } },
          examQuestions: {
            orderBy: { position: "asc" },
            include: {
              question: {
                include: {
                  mcqOptions: { orderBy: { position: "asc" } },
                  // CRITICAL: Never fetch hidden test cases for student responses
                  testCases: {
                    where: { isHidden: false },
                    orderBy: { position: "asc" },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!enrollment) {
    return NextResponse.json({ error: "Not enrolled in this exam" }, { status: 403 });
  }

  const exam = enrollment.exam;
  if (exam.deletedAt || exam.status === "DRAFT" || exam.status === "CANCELLED") {
    return NextResponse.json({ error: "Exam is not available" }, { status: 403 });
  }
  if (exam.examQuestions.length === 0) {
    return NextResponse.json({ error: "This exam has no questions assigned. Please contact your instructor." }, { status: 409 });
  }
  const now = new Date();
  const effectiveStart = enrollment.availableFrom ?? exam.startTime;
  const effectiveEnd = enrollment.availableUntil ?? exam.endTime;
  const isWithinWindow = now >= effectiveStart && now <= effectiveEnd;
  const isStatusAllowed = exam.status === "LIVE" || (exam.status === "SCHEDULED" && isWithinWindow) || enrollment.isReassigned;

  if (!exam.isPractice && (!isStatusAllowed || !isWithinWindow)) {
    return NextResponse.json({ error: "Exam is not currently live" }, { status: 403 });
  }

  const rulesAccepted = await prisma.rulesAcceptance.findUnique({
    where: { studentId_rulesVersion: { studentId, rulesVersion: "1.0" } },
    select: { id: true },
  });
  if (!rulesAccepted) {
    return NextResponse.json(
      { error: "Rules and Regulations acceptance required before starting an examination.", requiresRulesAcceptance: true },
      { status: 403 }
    );
  }

  // Auto-transition SCHEDULED exam to LIVE once startTime arrives
  if (!exam.isPractice && exam.status === "SCHEDULED" && now >= exam.startTime && now <= exam.endTime) {
    await prisma.exam.updateMany({ where: { id: exam.id, status: "SCHEDULED" }, data: { status: "LIVE" } }).catch(() => {});
  }
  // Freeze immutable question & hidden-test snapshot before any student begins
  await ensureExamSnapshot(exam.id).catch(() => {});

  const latestCheck = await prisma.systemCheckResult.findFirst({
    where: { studentId, examId },
    orderBy: { checkedAt: "desc" },
  });

  const ip = req.headers.get("x-forwarded-for") || "local";
  const fp = typeof body?.deviceFingerprint === "string" ? body.deviceFingerprint : null;

  const allAttempts = await prisma.attempt.findMany({
    where: { examId, studentId },
    orderBy: { attemptNumber: "desc" },
  });
  let attempt = allAttempts[0] ?? null;

  if (attempt && attempt.isLocked && allAttempts.length >= enrollment.maxAttempts) {
    if (attempt.status === "TERMINATED_VIOLATION") {
      return NextResponse.json(
        { error: "Attempt terminated due to violations", terminated: true, status: attempt.status, terminationReason: attempt.terminationReason },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Exam attempt already completed. No additional attempts permitted." },
      { status: 403 }
    );
  }

  // If latest attempt is locked AND student was reassigned / has remaining maxAttempts, create next attempt
  if (attempt && attempt.isLocked && allAttempts.length < enrollment.maxAttempts) {
    await prisma.attempt.updateMany({ where: { examId, studentId }, data: { isLatest: false } });
    const nextNum = attempt.attemptNumber + 1;
    const rawExpiresMs = now.getTime() + exam.durationMinutes * 60 * 1000;
    const expiresAt = new Date(exam.isPractice ? rawExpiresMs : exam.endTime.getTime());
    attempt = await prisma.attempt.create({
      data: {
        examId,
        studentId,
        attemptNumber: nextNum,
        isLatest: true,
        expiresAt,
        startedAt: now,
        precheckLatencyMs: latestCheck?.latencyMs ?? null,
        precheckDownloadMbps: latestCheck?.downloadMbps ?? null,
        deviceFingerprint: fp,
        ipAddress: ip,
      },
    });
    if (exam.examQuestions.length > 0) {
      await prisma.answer.createMany({
        data: exam.examQuestions.map((eq, idx) => ({
          attemptId: attempt!.id,
          questionId: eq.questionId,
          position: idx,
          maxScore: eq.marks,
        })),
        skipDuplicates: true,
      });
    }
  } else if (!attempt) {
    const rawExpiresMs = now.getTime() + exam.durationMinutes * 60 * 1000;
    const expiresAt = new Date(exam.isPractice ? rawExpiresMs : exam.endTime.getTime());
    attempt = await prisma.attempt.create({
      data: {
        examId,
        studentId,
        attemptNumber: 1,
        isLatest: true,
        expiresAt,
        startedAt: now,
        precheckLatencyMs: latestCheck?.latencyMs ?? null,
        precheckDownloadMbps: latestCheck?.downloadMbps ?? null,
        deviceFingerprint: fp,
        ipAddress: ip,
      },
    });

    if (exam.examQuestions.length > 0) {
      await prisma.answer.createMany({
        data: exam.examQuestions.map((eq, idx) => ({
          attemptId: attempt!.id,
          questionId: eq.questionId,
          position: idx,
          maxScore: eq.marks,
        })),
        skipDuplicates: true,
      });
    }
    await getAutoSubmitQueue()
      .add("auto-submit", { attemptId: attempt.id }, { delay: Math.max(0, expiresAt.getTime() - Date.now()), jobId: `autosubmit-${attempt.id}` })
      .catch(() => {});
  } else {
    // Check IP/device change
    if (
      !exam.isPractice &&
      !attempt.isLocked &&
      ((attempt.deviceFingerprint && fp && attempt.deviceFingerprint !== fp) ||
        (attempt.ipAddress && attempt.ipAddress !== ip))
    ) {
      await prisma.proctorEvent.create({
        data: {
          attemptId: attempt.id,
          eventType: "network_disconnect",
          severity: "low",
          metadata: { reason: "ip_or_device_changed", oldIp: attempt.ipAddress, newIp: ip },
        },
      });
    }
  }

  const effectiveExpiresMs = exam.isPractice
    ? attempt.expiresAt.getTime()
    : exam.endTime.getTime();
  // NPTEL-style synchronized halfway Final Submit unlock based on common scheduled window.
  const effectiveEligibleMs = exam.isPractice
    ? attempt.startedAt.getTime()
    : globalSubmitEligibleAt(exam.startTime.getTime(), exam.endTime.getTime());

  if (!attempt.isLocked && Date.now() > effectiveExpiresMs) {
    const fin = await finalizeAttemptById(attempt.id, "TIMEOUT");
    return NextResponse.json(
      {
        error: "Time is up! Your exam has been automatically submitted successfully.",
        status: fin?.attempt?.status ?? "AUTO_SUBMITTED_TIMEOUT",
        expired: true,
        attempt: fin?.attempt ?? attempt,
      },
      { status: 409 }
    );
  }

  if (attempt.isLocked) {
    return NextResponse.json(
      {
        error: attempt.status === "TERMINATED_VIOLATION" ? "Exam terminated due to policy violations" : "Attempt already submitted",
        status: attempt.status,
        terminationReason: attempt.terminationReason,
        attempt,
      },
      { status: 409 }
    );
  }

  const [answers, submissions, templateFor] = await Promise.all([
    prisma.answer.findMany({
      where: { attemptId: attempt.id },
      orderBy: { position: "asc" },
    }),
    prisma.codeSubmission.findMany({
      where: { attemptId: attempt.id },
      orderBy: { submittedAt: "desc" },
      select: {
        id: true,
        questionId: true,
        language: true,
        verdict: true,
        passedTests: true,
        totalTests: true,
        score: true,
        runtimeMs: true,
        submissionSeq: true,
        submittedAt: true,
      },
    }),
    loadExamTemplates(exam.id, exam.examQuestions
      .filter(({ question }) => question.type === "CODING" || question.type === "SQL")
      .map(({ question }) => question.id)),
  ]);

  // Build sanitized questions payload (NO isCorrect, NO referenceSolution, NO expectedShortAnswer, NO hidden test cases)
  const sanitizedQuestions = await Promise.all(
    exam.examQuestions.map(async (eq) => {
      const q = eq.question;
      const qSpec = q.type === "CODING" ? buildCanonicalQuestionSpec(q) : null;
      const templates: Record<string, { headCode: string; bodyCode: string; tailCode: string }> = {};
      if (q.type === "CODING" || q.type === "SQL") {
        const langs =
          q.type === "SQL"
            ? ["sql"]
            : q.allowedLanguages.length > 0
            ? q.allowedLanguages
            : exam.allowedLanguages;
        await Promise.all(
          langs.map(async (lang) => {
            if (
              qSpec?.executionMode === "FUNCTION" &&
              (lang === "c" || lang === "cpp" || lang === "python" || lang === "java")
            ) {
              templates[lang] = {
                headCode: "",
                bodyCode: generateStarterCodeForLanguage(qSpec, lang as CodingLanguage),
                tailCode: "",
              };
            } else {
              templates[lang] = templateFor(q.id, lang, q.functionName);
            }
          })
        );
      }

      return {
        id: q.id,
        sectionId: eq.sectionId,
        type: q.type,
        title: q.title,
        statement: q.statement,
        contentBlocks: sanitizeStudentContentBlocks(q.contentBlocks, qSpec),
        diagramConfig: q.diagramConfig,
        hintConfig: q.hintConfig,
        executionMode: qSpec?.executionMode ?? "STDIO",
        functionName: q.functionName ?? null,
        parametersJson: q.parametersJson ?? [],
        returnType: q.returnType ?? "int",
        dataStructures: q.dataStructures ?? [],
        comparisonMode: qSpec?.comparisonMode ?? "EXACT_INT",
        schemaVersion: q.schemaVersion ?? 1,
        harnessVersion: q.harnessVersion ?? "1.0.0",
        questionSpec: qSpec?.executionMode === "FUNCTION" ? qSpec : null,
        constraints: q.constraints,
        ioFormat: formatStudentIoFormat(q.ioFormat, qSpec),
        difficulty: q.difficulty,
        topic: q.topic,
        marks: eq.marks,
        timeLimitMs: q.timeLimitMs,
        memoryLimitMb: q.memoryLimitMb,
        allowedLanguages: q.type === "SQL" ? ["sql"] : q.allowedLanguages,
        sqlDialect: q.sqlDialect,
        sqlSchema: q.sqlSchema,
        sqlSeedData: q.sqlSeedData,
        checkerMode: q.checkerMode,
        floatTolerance: q.floatTolerance,
        sqlOrderSensitive: q.sqlOrderSensitive,
        sampleCases: q.testCases.map((tc) => {
          const reviewed = restoreReviewedSample(q.statement, tc);
          return { id: tc.id, input: reviewed.input, expectedOutput: reviewed.expectedOutput, explanation: tc.explanation };
        }),
        mcqOptions: (() => {
          const opts = q.mcqOptions.map((o) => ({
            id: o.id,
            label: o.label,
            position: o.position,
          }));
          if (exam.shuffleOptions && (q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI") && shouldShuffleOptions(opts)) {
            return seededShuffle(opts, `${exam.id}:${attempt.id}:${q.id}`);
          }
          return opts;
        })(),
        templates,
      };
    })
  );

  // Deterministic per-student question ordering (stable across refresh, logout, reconnect & devices).
  // Preserves section grouping (MCQ/non-coding vs Coding/SQL) for MIXED exams.
  const orderedQuestions = (() => {
    if (!exam.shuffleQuestions || sanitizedQuestions.length <= 1) {
      return sanitizedQuestions;
    }
    const seed = `${exam.id}:${attempt.id}`;
    if (exam.examMode === "MIXED") {
      const codingGroup = sanitizedQuestions.filter((q) => q.type === "CODING" || q.type === "SQL");
      const mcqGroup = sanitizedQuestions.filter((q) => q.type !== "CODING" && q.type !== "SQL");
      if (codingGroup.length > 0 && mcqGroup.length > 0) {
        const firstIsCoding = sanitizedQuestions[0].type === "CODING" || sanitizedQuestions[0].type === "SQL";
        const shuffledCoding = seededShuffle(codingGroup, `${seed}:coding`);
        const shuffledMcq = seededShuffle(mcqGroup, `${seed}:mcq`);
        return firstIsCoding ? [...shuffledCoding, ...shuffledMcq] : [...shuffledMcq, ...shuffledCoding];
      }
    }
    return seededShuffle(sanitizedQuestions, seed);
  })();

  return NextResponse.json({
    serverTime: Date.now(),
    exam: {
      id: exam.id,
      title: exam.title,
      examType: exam.examType,
      examMode: exam.examMode,
      startTime: exam.startTime.toISOString(),
      endTime: exam.endTime.toISOString(),
      durationMinutes: exam.isPractice
        ? exam.durationMinutes
        : Math.max(1, Math.round((exam.endTime.getTime() - exam.startTime.getTime()) / 60_000)),
      isPractice: exam.isPractice,
      maxViolations: exam.maxViolations,
      proctoringConfig: exam.proctoringConfig,
      allowedLanguages: exam.allowedLanguages,
      sections: exam.sections,
    },
    attempt: {
      id: attempt.id,
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      isLocked: attempt.isLocked,
      startedAt: attempt.startedAt,
      expiresAt: new Date(effectiveExpiresMs).toISOString(),
      eligibleSubmitAt: new Date(effectiveEligibleMs).toISOString(),
      violationCount: attempt.violationCount,
      cameraState: attempt.cameraState,
      cameraStatus: attempt.cameraStatus,
      cameraInvalidAt: attempt.cameraInvalidAt,
      cameraInvalidReason: attempt.cameraInvalidReason,
      securityState: attempt.securityState,
      securityReason: attempt.securityReason,
      detectedFaceCount: attempt.detectedFaceCount,
      selectedLanguage: attempt.selectedLanguage,
    },
    questions: orderedQuestions,
    answers,
    submissions,
  });
}
