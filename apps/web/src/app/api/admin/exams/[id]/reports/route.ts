import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";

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
      student: { include: { user: { select: { fullName: true, email: true } } } },
      proctorEvents: true,
    },
    orderBy: [{ totalScore: "desc" }, { submittedAt: "asc" }],
  });

  if (format === "csv") {
    const header = "Rank,Name,Email,Department,Status,Score,TotalMarks,Violations,SubmittedAt";
    const rows = attempts.map((a, idx) =>
      [
        idx + 1,
        `"${a.student.user.fullName}"`,
        a.student.user.email,
        a.student.department,
        a.status,
        a.totalScore,
        exam.totalMarks,
        a.violationCount,
        a.submittedAt?.toISOString() ?? "",
      ].join(",")
    );
    return new NextResponse([header, ...rows].join("\n"), {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="exam-${examId}-results.csv"`,
      },
    });
  }

  // Print-styled HTML report (supports browser Print-to-PDF cleanly without heavy Chromium binary)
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
  <h1>ExamForge — ${exam.title}</h1>
  <div class="meta">Type: ${exam.examType} | Duration: ${exam.durationMinutes}m | Total Marks: ${exam.totalMarks} | Pass: ${exam.passPercentage}%</div>
  <table>
    <thead>
      <tr><th>Rank</th><th>Student</th><th>Email</th><th>Dept</th><th>Score</th><th>Status</th><th>Violations</th></tr>
    </thead>
    <tbody>
      ${attempts
        .map(
          (a, i) =>
            `<tr><td>${i + 1}</td><td>${a.student.user.fullName}</td><td>${a.student.user.email}</td><td>${a.student.department}</td><td>${a.totalScore} / ${exam.totalMarks}</td><td>${a.status}</td><td>${a.violationCount}</td></tr>`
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
