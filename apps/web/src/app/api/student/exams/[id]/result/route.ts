import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { computeCanonicalAttemptGrades } from "@/lib/canonical-grading";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const studentId = auth.user!.studentId!;

  const attempt = await prisma.attempt.findFirst({
    where: { examId, studentId },
    orderBy: { attemptNumber: "desc" },
    include: {
      exam: {
        select: {
          id: true,
          title: true,
          totalMarks: true,
          resultsPublished: true,
          snapshot: {
            select: {
              totalMarks: true,
              codingQuestionCount: true,
              maxCodingMarks: true,
              maxNonCodingMarks: true,
              questionsJson: true,
            },
          },
          examQuestions: {
            orderBy: { position: "asc" },
            include: {
              question: {
                select: {
                  id: true,
                  title: true,
                  statement: true,
                  type: true,
                  mcqOptions: { orderBy: { position: "asc" }, select: { id: true, label: true, isCorrect: true } },
                  _count: { select: { testCases: { where: { isHidden: true } } } },
                },
              },
            },
          },
        },
      },
      answers: {
        orderBy: { position: "asc" },
        select: {
          questionId: true,
          score: true,
          maxScore: true,
          overrideScore: true,
          isCorrect: true,
          selectedOptionIds: true,
          question: { select: { title: true, type: true } },
        },
      },
      codeSubmissions: {
        orderBy: { submittedAt: "desc" },
        include: {
          caseResults: {
            select: {
              verdict: true,
              testCase: { select: { isHidden: true, isSample: true } },
            },
          },
        },
      },
      evaluationJobs: {
        select: {
          questionId: true,
          submissionId: true,
          status: true,
          hiddenEvaluations: { select: { status: true } },
        },
      },
    },
  });

  if (!attempt || !attempt.isLocked) {
    return NextResponse.json({ error: "Submitted attempt not found" }, { status: 404 });
  }

  if (!attempt.exam.resultsPublished) {
    return NextResponse.json({ error: "Results have not been published yet" }, { status: 403 });
  }

  // A locked attempt may still have accepted, pre-deadline work awaiting grading.
  // Do not publish a provisional zero or incomplete score to the candidate.
  const canonical = computeCanonicalAttemptGrades({
    examQuestions: attempt.exam.examQuestions,
    codeSubmissions: attempt.codeSubmissions,
    answers: attempt.answers,
    evaluationJobs: attempt.evaluationJobs,
    snapshot: attempt.exam.snapshot,
  });
  if (canonical.evaluationStatus === "Evaluation Pending") {
    return NextResponse.json({ error: "Your exam was submitted on time. Code evaluation is still pending; check again shortly." }, { status: 409 });
  }

  const questionsSubmitted = attempt.exam.examQuestions.filter((eq) => {
    if (eq.question.type === "CODING" || eq.question.type === "SQL") {
      return attempt.codeSubmissions.some((s) => s.questionId === eq.questionId);
    }
    const a = attempt.answers.find((x) => x.questionId === eq.questionId);
    return Boolean(a && (a.score > 0 || a.isCorrect));
  }).length;
  const questionsFullySolved = attempt.exam.examQuestions.filter((eq) => {
    if (eq.question.type === "CODING") {
      const cb = canonical.breakdown.find((b) => b.questionId === eq.questionId);
      return Boolean(cb && cb.totalHidden > 0 && cb.passedHidden === cb.totalHidden);
    }
    return Boolean(attempt.answers.find((x) => x.questionId === eq.questionId)?.isCorrect);
  }).length;
  const hasBlocked =
    canonical.breakdown.some((b) => b.status === "Evaluation Blocked") ||
    attempt.evaluationJobs.some((j) => j.status === "FAILED" || j.status === "QUOTA_PAUSED");
  const evalStatus = hasBlocked ? "Evaluation Blocked" : "Evaluated";

  return NextResponse.json({
    exam: {
      id: attempt.exam.id,
      title: attempt.exam.title,
      totalMarks: canonical.dynamicTotalMarks,
      resultsPublished: attempt.exam.resultsPublished,
    },
    attempt: {
      id: attempt.id,
      status: attempt.status,
      evaluationStatus: evalStatus,
      submittedAt: attempt.submittedAt,
      totalScore: canonical.finalScore,
      maxMarks: canonical.dynamicTotalMarks,
      percentage: canonical.percentage,
      questionsSubmitted,
      questionsFullySolved,
      totalQuestions: attempt.exam.examQuestions.length,
    },
    answers: attempt.exam.examQuestions.map((eq) => {
      if (eq.question.type === "CODING") {
        const cb = canonical.breakdown.find((b) => b.questionId === eq.questionId);
        const marks = cb?.marksAwarded ?? 0;
        return {
          questionId: eq.questionId,
          title: eq.question.title,
          type: eq.question.type,
          score: marks,
          maxScore: 10,
          isCorrect: cb ? cb.totalHidden > 0 && cb.passedHidden === cb.totalHidden : false,
        };
      }
      const mcqGrade = canonical.mcqSummary.breakdown.find((m) => m.questionId === eq.questionId);
      if (mcqGrade) {
        return {
          questionId: eq.questionId,
          title: eq.question.title,
          type: eq.question.type,
          score: mcqGrade.marksAwarded,
          maxScore: mcqGrade.maxMarks,
          isCorrect: mcqGrade.status === "Correct",
        };
      }
      const a = attempt.answers.find((x) => x.questionId === eq.questionId);
      return {
        questionId: eq.questionId,
        title: eq.question.title,
        type: eq.question.type,
        score: a ? a.overrideScore ?? a.score : 0,
        maxScore: eq.marks,
        isCorrect: a?.isCorrect ?? false,
      };
    }),
  });
}

