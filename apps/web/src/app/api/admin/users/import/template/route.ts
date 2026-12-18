import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const rows = [
    ["Full Name", "Email", "Register Number", "Department", "Year", "Section", "Batch", "Phone"],
    ["Aarav Sharma", "aarav.sharma@exam.local", "24CSE001", "CSE", 2, "A", "2024-2028", "9876543210"],
    ["Priya Nair", "priya.nair@exam.local", "24ECE002", "ECE", 2, "B", "2024-2028", "9876543211"],
  ];

  if (format === "csv") {
    const csv = rows.map((r) => r.join(",")).join("\n") + "\n";
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="examforge-students-template.csv"',
      },
    });
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "Students");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="examforge-students-template.xlsx"',
    },
  });
}
