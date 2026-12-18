import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const rows = [
    ["Question", "Option A", "Option B", "Option C", "Option D", "Correct Answer", "Type", "Marks", "Negative Marks", "Subject", "Topic", "Difficulty"],
    ["What is the time complexity of binary search?", "O(n)", "O(log n)", "O(n log n)", "O(1)", "B", "MCQ_SINGLE", 2, 0.5, "DSA", "Searching", "Easy"],
    ["Which of the following are sorting algorithms?", "Merge Sort", "Quick Sort", "Binary Search", "Heap Sort", "A,B,D", "MCQ_MULTI", 4, 1, "DSA", "Sorting", "Medium"],
  ];

  if (format === "csv") {
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n";
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="examforge-mcq-template.csv"',
      },
    });
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "MCQs");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="examforge-mcq-template.xlsx"',
    },
  });
}
