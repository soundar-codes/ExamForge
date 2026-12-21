import { NextResponse } from "next/server";
import { prisma, Role, finalizeAttemptById } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { syncStudentTargetedExams } from "@/lib/exam-eligibility";

type DisplayStatus =
  | "NOT_STARTED"
  | "UPCOMING"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "AUTO_SUBMITTED"
  | "TERMINATED"
  | "CANCELLED"
  | "EXPIRED";

function attemptToDisplayStatus(status: string): DisplayStatus {
  if (status === "TERMINATED_VIOLATION" || status === "AUTO_SUBMITTED_VIOLATIONS") return "TERMINATED";
  if (status === "AUTO_SUBMITTED_TIMEOUT") return "AUTO_SUBMITTED";
  return "COMPLETED";
}

export async function GET() {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const studentId = auth.user!.studentId!;
  const now = new Date();

  await syncStudentTargetedExams(studentId).catch(() => 0);

  // Reconcile any expired unlocked IN_PROGRESS attempts for this student (fallback if worker was offline)
  const expiredOpen = await prisma.attempt.findMany({
    where: {
      studentId,
      isLocked: false,
      status: "IN_PROGRESS",
      expiresAt: { lte: now },
    },
    select: { id: true },
  });
  for (const exp of expiredOpen) {
    await finalizeAttemptById(exp.id, "TIMEOUT").catch(() => {});
  }

  const [student, enrollments] = await Promise.all([
    prisma.student.findUnique({
      where: { id: studentId },
      include: {
        user: { select: { fullName: true, email: true, preferredTheme: true } },
      },
    }),
    prisma.examStudent.findMany({
      where: {
        studentId,
        exam: { deletedAt: null, status: { not: "DRAFT" } },
      },
      include: {
        exam: {
          include: {
            createdBy: { include: { user: { select: { fullName: true } } } },
            sections: { orderBy: { position: "asc" }, select: { id: true, title: true, durationMinutes: true, marks: true } },
            _count: { select: { examQuestions: true } },
            attempts: {
              where: { studentId },
              orderBy: { attemptNumber: "desc" },
              select: {
                id: true,
                attemptNumber: true,
                status: true,
                isLocked: true,
                startedAt: true,
                submittedAt: true,
                totalScore: true,
                violationCount: true,
                terminationReason: true,
                answers: {
                  select: { answered: true, isCorrect: true },
                },
              },
            },
          },
        },
      },
      orderBy: { invitedAt: "desc" },
    }),
  ]);

  const examIds = enrollments.map((e) => e.examId);
  const rawNotifications = await prisma.notification.findMany({
    where: {
      OR: [
        { userId: auth.user!.sub },
        ...(examIds.length ? [{ userId: null, examId: { in: examIds } }] : []),
      ],
    },
    include: { exam: { select: { title: true } } },
    orderBy: { createdAt: "desc" },
    take: 25,
  });
  const notifications = rawNotifications.map((n) => ({
    id: n.id,
    title: n.title && n.title !== "Notification" ? n.title : n.exam?.title || "Notification",
    type: n.type,
    message: n.message,
    link: n.link || (n.examId ? `/student/exam/${n.examId}` : null),
    isRead: n.isRead,
    createdAt: n.createdAt,
    examId: n.examId,
  }));

  let questionsAttempted = 0;
  let questionsSolved = 0;
  let publishedScoreSum = 0;
  let publishedMaxSum = 0;
  let awaitingPublicationCount = 0;
  let liveCount = 0;
  let upcomingCount = 0;
  let completedCount = 0;
  let reassignedCount = 0;

  const sanitized: unknown[] = [];

  for (const e of enrollments) {
    const exam = e.exam;
    const effectiveStart = e.availableFrom ?? exam.startTime;
    const effectiveEnd = e.availableUntil ?? exam.endTime;
    const proctoringCfg = (exam.proctoringConfig || {}) as Record<string, unknown>;

    for (const a of exam.attempts) {
      for (const ans of a.answers) {
        if (ans.answered) questionsAttempted++;
        if (exam.resultsPublished && ans.isCorrect) questionsSolved++;
      }
      if (a.isLocked && exam.resultsPublished && exam.totalMarks > 0) {
        publishedScoreSum += a.totalScore;
        publishedMaxSum += exam.totalMarks;
      }
      if (a.isLocked) {
        completedCount++;
        if (!exam.resultsPublished) awaitingPublicationCount++;
      }
    }

    const baseExamPayload = {
      id: exam.id,
      title: exam.title,
      description: exam.instructions || "",
      instructions: exam.instructions,
      examType: exam.examType,
      startTime: exam.startTime,
      endTime: exam.endTime,
      durationMinutes: exam.durationMinutes,
      status: exam.status,
      isPractice: exam.isPractice,
      resultsPublished: exam.resultsPublished,
      totalMarks: exam.totalMarks,
      passPercentage: exam.passPercentage,
      negativeMarking: exam.negativeMarking,
      allowedLanguages: exam.allowedLanguages,
      maxViolations: exam.maxViolations,
      requireCamera: proctoringCfg.requireCamera !== false,
      teacherName: exam.createdBy.user.fullName,
      sections: exam.sections,
      _count: exam._count,
      attempts: exam.attempts.map((a) => ({
        id: a.id,
        attemptNumber: a.attemptNumber,
        status: a.status,
        isLocked: a.isLocked,
        startedAt: a.startedAt,
        submittedAt: a.submittedAt,
        violationCount: a.violationCount,
        terminationReason: a.terminationReason,
        totalScore: exam.resultsPublished ? a.totalScore : null,
      })),
    };

    const latestAttempt = exam.attempts[0] ?? null;
    const lockedAttempts = exam.attempts.filter((a) => a.isLocked);
    const hasOpenAttempt = Boolean(latestAttempt && !latestAttempt.isLocked);
    const hasRemainingAttempt = exam.attempts.length < e.maxAttempts;
    const isWindowOpen =
      exam.status !== "CANCELLED" &&
      (exam.isPractice ||
        (now >= effectiveStart &&
          now <= effectiveEnd &&
          (exam.status === "LIVE" || exam.status === "SCHEDULED" || e.isReassigned)));

    // If reassigned AND student has previous locked attempt(s):
    // Show the completed original attempt separately in PAST, AND show the new reassigned assignment separately!
    if (e.isReassigned && lockedAttempts.length > 0) {
      reassignedCount++;
      const prevLocked = lockedAttempts[lockedAttempts.length - 1];
      sanitized.push({
        id: `${e.id}-original`,
        accessCode: e.accessCode,
        invitedAt: e.invitedAt,
        isReassigned: false,
        reassignedAt: null,
        availableFrom: exam.startTime,
        availableUntil: exam.endTime,
        maxAttempts: 1,
        reassignmentNote: null,
        bucket: "PAST",
        displayStatus: attemptToDisplayStatus(prevLocked.status),
        canStart: false,
        hasOpenAttempt: false,
        exam: {
          ...baseExamPayload,
          attempts: baseExamPayload.attempts.filter((a) => a.id === prevLocked.id),
        },
      });

      const newAttempt = hasOpenAttempt ? latestAttempt : exam.attempts.length >= e.maxAttempts ? latestAttempt : null;
      let reBucket: "LIVE" | "UPCOMING" | "PAST" = "PAST";
      let reStatus: DisplayStatus = "COMPLETED";
      let reCanStart = false;

      if (hasOpenAttempt) {
        reBucket = "LIVE";
        reStatus = "IN_PROGRESS";
        reCanStart = true;
        liveCount++;
      } else if (newAttempt?.isLocked) {
        reBucket = "PAST";
        reStatus = attemptToDisplayStatus(newAttempt.status);
        reCanStart = false;
      } else if (now < effectiveStart) {
        reBucket = "UPCOMING";
        reStatus = "UPCOMING";
        reCanStart = false;
        upcomingCount++;
      } else if (isWindowOpen && hasRemainingAttempt) {
        reBucket = "LIVE";
        reStatus = "NOT_STARTED";
        reCanStart = true;
        liveCount++;
      } else {
        reBucket = "PAST";
        reStatus = "COMPLETED";
        reCanStart = false;
      }

      sanitized.push({
        id: `${e.id}-reassigned`,
        accessCode: e.accessCode,
        invitedAt: e.reassignedAt ?? e.invitedAt,
        isReassigned: true,
        reassignedAt: e.reassignedAt,
        availableFrom: effectiveStart,
        availableUntil: effectiveEnd,
        maxAttempts: e.maxAttempts,
        reassignmentNote: e.reassignmentNote,
        bucket: reBucket,
        displayStatus: reStatus,
        canStart: reCanStart,
        hasOpenAttempt,
        exam: {
          ...baseExamPayload,
          attempts: newAttempt ? baseExamPayload.attempts.filter((a) => a.id === newAttempt.id) : [],
        },
      });
      continue;
    }

    if (e.isReassigned) reassignedCount++;

    let bucket: "LIVE" | "UPCOMING" | "PAST" = "PAST";
    let displayStatus: DisplayStatus = "NOT_STARTED";
    let canStart = false;

    if (exam.status === "CANCELLED") {
      bucket = "PAST";
      displayStatus = "CANCELLED";
      canStart = false;
    } else if (hasOpenAttempt) {
      bucket = "LIVE";
      displayStatus = "IN_PROGRESS";
      canStart = true;
      liveCount++;
    } else if (latestAttempt?.isLocked) {
      bucket = "PAST";
      displayStatus = attemptToDisplayStatus(latestAttempt.status);
      canStart = false;
    } else if (!exam.isPractice && now < effectiveStart && exam.status !== "ENDED" && exam.status !== "EVALUATED") {
      bucket = "UPCOMING";
      displayStatus = "UPCOMING";
      canStart = false;
      upcomingCount++;
    } else if (isWindowOpen && hasRemainingAttempt) {
      bucket = "LIVE";
      displayStatus = "NOT_STARTED";
      canStart = true;
      liveCount++;
    } else {
      bucket = "PAST";
      displayStatus = !exam.isPractice && now > effectiveEnd ? "EXPIRED" : "COMPLETED";
      canStart = false;
    }

    sanitized.push({
      id: e.id,
      accessCode: e.accessCode,
      invitedAt: e.invitedAt,
      isReassigned: e.isReassigned,
      reassignedAt: e.reassignedAt,
      availableFrom: effectiveStart,
      availableUntil: effectiveEnd,
      maxAttempts: e.maxAttempts,
      reassignmentNote: e.reassignmentNote,
      bucket,
      displayStatus,
      canStart,
      hasOpenAttempt,
      exam: baseExamPayload,
    });
  }

  const averageScorePct =
    publishedMaxSum > 0 ? Math.round((publishedScoreSum / publishedMaxSum) * 1000) / 10 : null;

  return NextResponse.json({
    serverTime: now.toISOString(),
    profile: {
      fullName: student?.user.fullName ?? auth.user!.fullName,
      email: student?.user.email ?? auth.user!.email,
      department: student?.department ?? "",
      yearOfStudy: student?.yearOfStudy ?? 1,
    },
    summary: {
      assignedCount: enrollments.length,
      liveCount,
      upcomingCount,
      completedCount,
      reassignedCount,
      questionsAttempted,
      questionsSolved,
      averageScorePct,
      awaitingPublicationCount,
    },
    enrollments: sanitized,
    notifications,
  });
}
