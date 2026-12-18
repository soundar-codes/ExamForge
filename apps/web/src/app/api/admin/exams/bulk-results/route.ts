import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const examIdsParam = req.nextUrl.searchParams.get("examIds") || "";
  const examIds = examIdsParam.split(",").map((s) => s.trim()).filter(Boolean);
  if (examIds.length === 0) {
    return NextResponse.json({ error: "examIds query parameter required" }, { status: 400 });
  }

  for (const id of examIds) {
    const access = await assertExamAccess(id, auth.user!);
    if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const attempts = await prisma.attempt.findMany({
    where: { examId: { in: examIds } },
    include: {
      exam: { select: { title: true, totalMarks: true } },
      student: { include: { user: { select: { fullName: true, email: true } } } },
    },
    orderBy: [{ examId: "asc" }, { totalScore: "desc" }],
  });

  const header = "ExamTitle,StudentName,Email,Department,Status,Score,TotalMarks,Violations,SubmittedAt";
  const rows = attempts.map((a) =>
    [
      `"${a.exam.title}"`,
      `"${a.student.user.fullName}"`,
      a.student.user.email,
      a.student.department,
      a.status,
      a.totalScore,
      a.exam.totalMarks,
      a.violationCount,
      a.submittedAt?.toISOString() ?? "",
    ].join(",")
  );

  return new NextResponse([header, ...rows].join("\n"), {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="bulk-exam-results.csv"`,
    },
  });
}
