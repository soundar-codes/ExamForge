import { NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET() {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const isAdmin = auth.user!.role === Role.ADMIN;
  const teacherFilter = isAdmin ? {} : { createdByTeacherId: auth.user!.teacherId };
  const now = new Date();

  const [exams, questions] = await Promise.all([
    prisma.exam.findMany({
      where: { deletedAt: null, ...teacherFilter },
      include: {
        examStudents: { select: { studentId: true } },
        attempts: {
          include: {
            student: { include: { user: { select: { fullName: true, email: true } } } },
            answers: { include: { question: { select: { title: true, type: true } } } },
            proctorEvents: true,
            codeSubmissions: { select: { id: true } },
          },
        },
      },
    }),
    prisma.question.findMany({
      where: { deletedAt: null, ...teacherFilter },
      include: {
        answers: { select: { answered: true, isCorrect: true, runCount: true } },
        codeSubmissions: { select: { id: true } },
      },
    }),
  ]);

  let upcomingExams = 0;
  let liveExams = 0;
  let completedExams = 0;
  const enrolledPairs = new Set<string>();
  const startedPairs = new Set<string>();
  let activeStudents = 0;
  let submittedStudents = 0;
  let terminatedStudents = 0;

  let confirmedViolations = 0;
  let tabSwitches = 0;
  let focusLoss = 0;
  let fullscreenExits = 0;
  let copyPaste = 0;
  let cameraDisconnections = 0;
  let multipleFaces = 0;
  let phoneDetection = 0;
  let technicalWarnings = 0;

  const studentPerformance: {
    attemptId: string;
    examId: string;
    examTitle: string;
    studentName: string;
    email: string;
    examStatus: string;
    questionsAttempted: number;
    questionsSolved: number;
    totalScore: number;
    totalMarks: number;
    percentage: number;
    submissionStatus: string;
    violationCount: number;
    cameraStatus: string;
    startedAt: Date;
    submittedAt: Date | null;
    terminationReason: string | null;
    answers: { questionTitle: string; score: number; maxScore: number; isCorrect: boolean }[];
  }[] = [];

  for (const ex of exams) {
    if (ex.status === "SCHEDULED" || (ex.status !== "ENDED" && ex.status !== "EVALUATED" && ex.startTime > now)) {
      upcomingExams++;
    } else if (ex.status === "LIVE") {
      liveExams++;
    } else if (ex.status === "ENDED" || ex.status === "EVALUATED") {
      completedExams++;
    }

    for (const es of ex.examStudents) {
      enrolledPairs.add(`${ex.id}:${es.studentId}`);
    }

    for (const a of ex.attempts) {
      startedPairs.add(`${ex.id}:${a.studentId}`);
      if (a.status === "IN_PROGRESS") activeStudents++;
      else if (a.status === "TERMINATED_VIOLATION") terminatedStudents++;
      else submittedStudents++;

      confirmedViolations += a.violationCount;
      for (const ev of a.proctorEvents) {
        const meta = (ev.metadata ?? {}) as { confirmedViolation?: boolean };
        if (meta.confirmedViolation === false) technicalWarnings++;
        if (ev.eventType === "tab_switch") tabSwitches++;
        else if (ev.eventType === "focus_loss") focusLoss++;
        else if (ev.eventType === "fullscreen_exit") fullscreenExits++;
        else if (ev.eventType === "copy_paste") copyPaste++;
        else if (ev.eventType === "camera_disconnected") cameraDisconnections++;
        else if (ev.eventType === "multiple_faces") multipleFaces++;
        else if (ev.eventType === "phone_detected") phoneDetection++;
      }

      const pct = ex.totalMarks > 0 ? Math.round((a.totalScore / ex.totalMarks) * 1000) / 10 : 0;
      studentPerformance.push({
        attemptId: a.id,
        examId: ex.id,
        examTitle: ex.title,
        studentName: a.student.user.fullName,
        email: a.student.user.email,
        examStatus: ex.status,
        questionsAttempted: a.answers.filter((x) => x.answered).length,
        questionsSolved: a.answers.filter((x) => x.isCorrect).length,
        totalScore: a.totalScore,
        totalMarks: ex.totalMarks,
        percentage: pct,
        submissionStatus: a.status,
        violationCount: a.violationCount,
        cameraStatus: a.cameraStatus,
        startedAt: a.startedAt,
        submittedAt: a.submittedAt,
        terminationReason: a.terminationReason,
        answers: a.answers.map((ans) => ({
          questionTitle: ans.question.title,
          score: ans.overrideScore ?? ans.score,
          maxScore: ans.maxScore,
          isCorrect: ans.isCorrect,
        })),
      });
    }
  }

  let qAttempted = 0;
  let qSolved = 0;
  let qIncorrect = 0;
  let qNotAttempted = 0;
  let totalCodingSubmissions = 0;
  let totalCodeRuns = 0;

  for (const q of questions) {
    totalCodingSubmissions += q.codeSubmissions.length;
    totalCodeRuns += q.answers.reduce((s, a) => s + a.runCount, 0);
    const anyAttempted = q.answers.some((a) => a.answered);
    const anySolved = q.answers.some((a) => a.isCorrect);
    if (!anyAttempted) qNotAttempted++;
    else {
      qAttempted++;
      if (anySolved) qSolved++;
      else qIncorrect++;
    }
  }

  return NextResponse.json({
    examOverview: {
      totalExams: exams.length,
      upcomingExams,
      liveExams,
      completedExams,
      enrolledStudents: enrolledPairs.size,
      notStarted: Math.max(0, enrolledPairs.size - startedPairs.size),
      started: startedPairs.size,
      active: activeStudents,
      submitted: submittedStudents,
      terminated: terminatedStudents,
    },
    questionAnalytics: {
      totalQuestions: questions.length,
      attempted: qAttempted,
      solvedCorrectly: qSolved,
      incorrect: qIncorrect,
      notAttempted: qNotAttempted,
      totalCodingSubmissions,
      totalCodeRuns,
    },
    proctoringAnalytics: {
      confirmedViolations,
      tabSwitches,
      focusLoss,
      fullscreenExits,
      copyPaste,
      cameraDisconnections,
      multipleFaces,
      phoneDetection,
      technicalWarnings,
    },
    studentPerformance,
  });
}
