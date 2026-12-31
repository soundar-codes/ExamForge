import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import {
  AcademicReportPayload,
  generateClassMarksCsv,
  generateClassMarksPdf,
  generateClassMarksXlsx,
} from "@/lib/academic-report";
import { computeCanonicalAttemptGrades, computeDynamicExamMaxMarks } from "@/lib/canonical-grading";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  const format = req.nextUrl.searchParams.get("format") || "csv";
  const attemptIdFilter = req.nextUrl.searchParams.get("attemptId");

  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      snapshot: true,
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
  });
  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });

  const { dynamicTotalMarks } = computeDynamicExamMaxMarks(exam.examQuestions, exam.snapshot);

  const attempts = await prisma.attempt.findMany({
    where: { examId, ...(attemptIdFilter ? { id: attemptIdFilter } : {}) },
    include: {
      student: {
        include: {
          user: { select: { fullName: true, email: true } },
        },
      },
      answers: { select: { questionId: true, score: true, overrideScore: true, isCorrect: true, selectedOptionIds: true } },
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
      proctorEvents: true,
      evaluationJobs: {
        select: {
          questionId: true,
          submissionId: true,
          status: true,
          hiddenEvaluations: { select: { status: true } },
        },
      },
    },
    orderBy: [{ totalScore: "desc" }, { submittedAt: "asc" }],
  });

  const scoredAttempts = attempts
    .map((a) => {
      const canonical = computeCanonicalAttemptGrades({
        examQuestions: exam.examQuestions,
        codeSubmissions: a.codeSubmissions,
        answers: a.answers,
        evaluationJobs: a.evaluationJobs,
        snapshot: exam.snapshot,
      });
      return { attempt: a, canonical };
    })
    .sort((x, y) => {
      if (y.canonical.finalScore !== x.canonical.finalScore) {
        return y.canonical.finalScore - x.canonical.finalScore;
      }
      const tx = x.attempt.submittedAt ? x.attempt.submittedAt.getTime() : Number.MAX_SAFE_INTEGER;
      const ty = y.attempt.submittedAt ? y.attempt.submittedAt.getTime() : Number.MAX_SAFE_INTEGER;
      return tx - ty;
    });

  const reportPayload: AcademicReportPayload = {
    institutionName: "KIT - Kalaignar Karunanidhi Institute of Technology",
    departmentTitle: "Department of Computer Science and Engineering",
    examId: exam.id,
    examTitle: exam.title,
    examType: exam.examType,
    durationMinutes: exam.durationMinutes,
    totalMarks: dynamicTotalMarks,
    resultsPublished: exam.resultsPublished,
    generatedAt: new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC",
    rows: scoredAttempts.map(({ attempt: a, canonical }, idx) => {
      const evalStatuses = a.evaluationJobs.map((j) => j.status);
      const hasBlocked =
        canonical.breakdown.some((b) => b.status === "Evaluation Blocked") ||
        evalStatuses.some((s) => s === "FAILED" || s === "QUOTA_PAUSED");
      const evaluationStatus = hasBlocked
        ? "Evaluation Blocked"
        : canonical.evaluationStatus === "Evaluation Pending"
        ? evalStatuses.some((s) => s === "PROCESSING")
          ? "Evaluating"
          : "Pending"
        : "Evaluated";
      const questionsSubmitted = exam.examQuestions.filter((eq) => {
        if (eq.question.type === "CODING" || eq.question.type === "SQL") {
          return a.codeSubmissions.some((s) => s.questionId === eq.questionId);
        }
        return a.answers.some((x) => x.questionId === eq.questionId && (x.score > 0 || x.isCorrect));
      }).length;
      const questionsFullySolved = exam.examQuestions.filter((eq) => {
        if (eq.question.type === "CODING") {
          const cb = canonical.breakdown.find((b) => b.questionId === eq.questionId);
          return Boolean(cb && cb.totalHidden > 0 && cb.passedHidden === cb.totalHidden);
        }
        return Boolean(a.answers.find((x) => x.questionId === eq.questionId)?.isCorrect);
      }).length;

      return {
        rank: idx + 1,
        registerNo: a.student.rollNumber || "-",
        fullName: a.student.user.fullName,
        email: a.student.user.email,
        department: a.student.department || "-",
        year: a.student.yearOfStudy ?? null,
        section: a.student.section || "",
        status: a.status,
        totalScore: canonical.finalScore,
        maxMarks: dynamicTotalMarks,
        percentage: canonical.percentage,
        questionsSubmitted,
        questionsFullySolved,
        hiddenTestsPassed: canonical.passedHiddenTotal,
        hiddenTestsTotal: canonical.requiredHiddenTotal,
        violationCount: a.violationCount,
        evaluationStatus,
        submittedAt: a.submittedAt?.toISOString() ?? "",
      };
    }),
  };

  if (format === "csv") {
    const csv = generateClassMarksCsv(reportPayload);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="exam-${examId}-class-marks.csv"`,
      },
    });
  }

  if (format === "xlsx") {
    const xlsxBuffer = generateClassMarksXlsx(reportPayload);
    return new NextResponse(new Uint8Array(xlsxBuffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="exam-${examId}-class-marks.xlsx"`,
      },
    });
  }

  if (format === "pdf") {
    const pdfBuffer = generateClassMarksPdf(reportPayload);
    return new NextResponse(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="exam-${examId}-class-marks.pdf"`,
      },
    });
  }

  // Fallback HTML print preview
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${exam.title} — Official Report</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 32px; color: #111; }
    h1 { margin-bottom: 4px; }
    .meta { color: #555; font-size: 13px; margin-bottom: 24px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
    th { background: #f4f4f5; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:16px;">
    <button onclick="window.print()" style="padding:8px 16px;cursor:pointer;">Save / Print PDF</button>
  </div>
  <h1>${reportPayload.institutionName}</h1>
  <div class="meta">${reportPayload.departmentTitle} • ${exam.title} • Max Marks: ${exam.totalMarks}</div>
  <table>
    <thead>
      <tr><th>Rank</th><th>Reg No</th><th>Student</th><th>Dept</th><th>Marks</th><th>%</th><th>Solved</th><th>Hidden Tests</th><th>Evaluation Status</th></tr>
    </thead>
    <tbody>
      ${reportPayload.rows
        .map(
          (r) =>
            `<tr><td>${r.rank}</td><td>${r.registerNo}</td><td>${r.fullName}</td><td>${r.department}</td><td>${r.totalScore}/${r.maxMarks}</td><td>${r.percentage}%</td><td>${r.questionsFullySolved ?? 0}</td><td>${r.hiddenTestsPassed ?? 0}/${r.hiddenTestsTotal ?? 0}</td><td>${r.evaluationStatus}</td></tr>`
        )
        .join("")}
    </tbody>
  </table>
</body>
</html>`;

  return new NextResponse(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
