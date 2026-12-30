import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import {
  AcademicReportPayload,
  generateClassMarksCsv,
  generateClassMarksPdf,
  generateClassMarksXlsx,
} from "@/lib/academic-report";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  const format = req.nextUrl.searchParams.get("format") || "csv";
  const attemptIdFilter = req.nextUrl.searchParams.get("attemptId");

  const exam = await prisma.exam.findUnique({ where: { id: examId } });
  if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });

  const attempts = await prisma.attempt.findMany({
    where: { examId, ...(attemptIdFilter ? { id: attemptIdFilter } : {}) },
    include: {
      student: {
        include: {
          user: { select: { fullName: true, email: true } },
        },
      },
      proctorEvents: true,
      evaluationJobs: {
        select: { status: true },
      },
    },
    orderBy: [{ totalScore: "desc" }, { submittedAt: "asc" }],
  });

  const maxMarks = Math.max(1, exam.totalMarks || 1);
  const reportPayload: AcademicReportPayload = {
    institutionName: "KIT - Kalaignar Karunanidhi Institute of Technology",
    departmentTitle: "Department of Computer Science and Engineering",
    examId: exam.id,
    examTitle: exam.title,
    examType: exam.examType,
    durationMinutes: exam.durationMinutes,
    totalMarks: exam.totalMarks,
    passPercentage: exam.passPercentage,
    resultsPublished: exam.resultsPublished,
    generatedAt: new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC",
    rows: attempts.map((a, idx) => {
      const pct = Math.round((a.totalScore / maxMarks) * 10000) / 100;
      const passed = pct >= exam.passPercentage;
      const evalStatuses = a.evaluationJobs.map((j) => j.status);
      const evaluationStatus =
        evalStatuses.length === 0
          ? "NOT_ENQUEUED"
          : evalStatuses.every((s) => s === "APPROVED")
          ? "APPROVED"
          : evalStatuses.some((s) => s === "REVIEW_REQUIRED")
          ? "REVIEW_REQUIRED"
          : evalStatuses.some((s) => s === "FAILED" || s === "QUOTA_PAUSED")
          ? "ATTENTION"
          : evalStatuses.every((s) => s === "COMPLETED" || s === "APPROVED")
          ? "AI_EVALUATED"
          : "IN_PROGRESS";

      return {
        rank: idx + 1,
        registerNo: a.student.rollNumber || "-",
        fullName: a.student.user.fullName,
        email: a.student.user.email,
        department: a.student.department || "-",
        year: a.student.yearOfStudy ?? null,
        section: a.student.section || "",
        status: a.status,
        totalScore: a.totalScore,
        maxMarks: exam.totalMarks,
        percentage: pct,
        passed,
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
      <tr><th>S.No</th><th>Reg No</th><th>Student</th><th>Dept</th><th>Score</th><th>%</th><th>Result</th><th>Status</th></tr>
    </thead>
    <tbody>
      ${reportPayload.rows
        .map(
          (r) =>
            `<tr><td>${r.rank}</td><td>${r.registerNo}</td><td>${r.fullName}</td><td>${r.department}</td><td>${r.totalScore}/${r.maxMarks}</td><td>${r.percentage}%</td><td>${r.passed ? "PASS" : "FAIL"}</td><td>${r.evaluationStatus}</td></tr>`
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
