import { NextRequest, NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { resolveTemplateForQuestion } from "@/lib/templates";
import { generateStarterCodeForLanguage } from "@/lib/coding-engine/starter-generator";
import { sanitizeHintConfigForStudent } from "@/lib/coding-engine/hint-generator";
import type { CanonicalQuestionSpec, CodingLanguage, QuestionParameter } from "@/lib/coding-engine/types";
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
                  // CRITICAL: Never fetch hidden test cases for student responses; max 2 public samples
                  testCases: {
                    where: { isHidden: false },
                    orderBy: { position: "asc" },
                    take: 2,
                  },
                  mediaAssets: {
                    where: { staffApproved: true },
                    orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }],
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
    await prisma.exam.update({ where: { id: exam.id }, data: { status: "LIVE" } }).catch(() => {});
  }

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
    const expiresAt = new Date(exam.isPractice ? rawExpiresMs : Math.min(rawExpiresMs, exam.endTime.getTime()));
    attempt = await prisma.attempt.create({
      data: {
        examId,
        studentId,
        attemptNumber: nextNum,
        isLatest: true,
        expiresAt,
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
    const expiresAt = new Date(exam.isPractice ? rawExpiresMs : Math.min(rawExpiresMs, exam.endTime.getTime()));
    attempt = await prisma.attempt.create({
      data: {
        examId,
        studentId,
        attemptNumber: 1,
        isLatest: true,
        expiresAt,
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

  if (!attempt.isLocked && Date.now() > attempt.expiresAt.getTime()) {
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

  const answers = await prisma.answer.findMany({
    where: { attemptId: attempt.id },
    orderBy: { position: "asc" },
  });

  const submissions = await prisma.codeSubmission.findMany({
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
  });

  // Build sanitized questions payload (NO isCorrect, NO referenceSolution, NO expectedShortAnswer, NO hidden test cases)
  const sanitizedQuestions = await Promise.all(
    exam.examQuestions.map(async (eq) => {
      const q = eq.question;
      const templates: Record<string, { headCode: string; bodyCode: string; tailCode: string }> = {};
      if (q.type === "CODING" || q.type === "SQL") {
        const langs =
          q.type === "SQL"
            ? ["sql"]
            : q.allowedLanguages.length > 0
            ? q.allowedLanguages
            : exam.allowedLanguages;
        const specForStarter: CanonicalQuestionSpec | null =
          q.executionMode === "FUNCTION"
            ? {
                id: q.id,
                title: q.title,
                difficulty: q.difficulty,
                category: q.questionCategory,
                description: q.statement,
                constraints: q.constraints || "",
                executionMode: "FUNCTION",
                schemaVersion: q.schemaVersion,
                harnessVersion: q.harnessVersion,
                functionName: q.functionName || "solve",
                parameters: Array.isArray(q.parametersJson) ? (q.parametersJson as unknown as CanonicalQuestionSpec["parameters"]) : [],
                returnType: (q.returnType as CanonicalQuestionSpec["returnType"]) || "int",
                dataStructures: q.dataStructures || [],
                comparisonMode: (q.comparisonMode as CanonicalQuestionSpec["comparisonMode"]) || "EXACT_INT",
                diagramConfig: (q.diagramConfig as unknown as CanonicalQuestionSpec["diagramConfig"]) || { type: "none" },
                designClassName: q.functionName || undefined,
                designMethods: (q.customCheckerConfig as { designMethods?: CanonicalQuestionSpec["designMethods"] } | null)?.designMethods,
              }
            : null;
        await Promise.all(
          langs.map(async (lang) => {
            if (specForStarter && (lang === "c" || lang === "cpp" || lang === "python" || lang === "java")) {
              templates[lang] = {
                headCode: "",
                bodyCode: generateStarterCodeForLanguage(specForStarter, lang as CodingLanguage),
                tailCode: "",
              };
            } else {
              templates[lang] = await resolveTemplateForQuestion(exam.id, q.id, lang, q.functionName);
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
        contentBlocks: q.contentBlocks,
        constraints: q.constraints,
        ioFormat: q.ioFormat,
        difficulty: q.difficulty,
        topic: q.topic,
        marks: eq.marks,
        timeLimitMs: q.timeLimitMs,
        memoryLimitMb: q.memoryLimitMb,
        allowedLanguages: q.type === "SQL" ? ["sql"] : q.allowedLanguages,
        executionMode: q.executionMode,
        schemaVersion: q.schemaVersion,
        harnessVersion: q.harnessVersion,
        questionCategory: q.questionCategory,
        dataStructures: q.dataStructures,
        functionName: q.functionName,
        parametersJson: q.parametersJson,
        returnType: q.returnType,
        comparisonMode: q.comparisonMode,
        floatTolerance: q.floatTolerance,
        diagramConfig: q.diagramConfig,
        customCheckerConfig: q.customCheckerConfig,
        hintConfig: sanitizeHintConfigForStudent({
          rawHintConfig: q.hintConfig,
          examAllowLevel1: exam.allowHintLevel1,
          examAllowLevel2: exam.allowHintLevel2,
          examAllowLevel3: exam.allowHintLevel3,
          isPractice: exam.isPractice,
          fallbackInput: {
            title: q.title,
            statement: q.statement,
            constraints: q.constraints,
            questionCategory: q.questionCategory,
            dataStructures: q.dataStructures,
            parameters: Array.isArray(q.parametersJson) ? (q.parametersJson as unknown as QuestionParameter[]) : [],
            returnType: q.returnType,
            sampleInput: q.testCases[0]?.input,
            sampleOutput: q.testCases[0]?.expectedOutput,
          },
        }),
        animationConfig:
          q.animationConfig &&
          typeof q.animationConfig === "object" &&
          ((q.animationConfig as { staffApproved?: boolean; isSolutionRevealing?: boolean }).staffApproved || exam.isPractice) &&
          (!(q.animationConfig as { isSolutionRevealing?: boolean }).isSolutionRevealing || exam.isPractice)
            ? q.animationConfig
            : null,
        mediaAssets: q.mediaAssets
          .filter((m) => exam.isPractice || !m.isSolutionRevealing)
          .map((m) => ({
            id: m.id,
            url: `/api/media/${m.id}`,
            fileName: m.fileName,
            mimeType: m.mimeType,
            caption: m.caption,
            altText: m.altText,
            maxWidthPx: m.maxWidthPx,
            isAnimatedGif: m.isAnimatedGif,
          })),
        customInputAllowed: q.customInputAllowed,
        sqlDialect: q.sqlDialect,
        sqlSchema: q.sqlSchema,
        sqlSeedData: q.sqlSeedData,
        sampleCases: q.testCases.map((tc) => ({
          id: tc.id,
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          explanation: tc.explanation,
        })),
        mcqOptions: q.mcqOptions.map((o) => ({
          id: o.id,
          label: o.label,
          position: o.position,
        })),
        templates,
      };
    })
  );

  return NextResponse.json({
    serverTime: Date.now(),
    exam: {
      id: exam.id,
      title: exam.title,
      examType: exam.examType,
      examMode: exam.examMode,
      durationMinutes: exam.durationMinutes,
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
      expiresAt: attempt.expiresAt,
      eligibleSubmitAt: new Date(
        attempt.startedAt.getTime() + (exam.durationMinutes * 60 * 1000) / 2
      ).toISOString(),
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
    questions: sanitizedQuestions,
    answers,
    submissions,
  });
}
