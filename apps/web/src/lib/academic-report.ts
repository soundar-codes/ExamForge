import * as XLSX from "xlsx";

export interface AcademicReportStudentRow {
  rank: number;
  registerNo: string;
  fullName: string;
  email: string;
  department: string;
  year: number | null;
  section: string;
  status: string;
  totalScore: number;
  maxMarks: number;
  percentage: number;
  questionsSubmitted?: number;
  questionsFullySolved?: number;
  hiddenTestsPassed?: number | null;
  hiddenTestsTotal?: number;
  violationCount: number;
  evaluationStatus: string;
  submittedAt: string;
}

export interface AcademicReportPayload {
  institutionName?: string;
  departmentTitle?: string;
  examId: string;
  examTitle: string;
  examType: string;
  subject?: string;
  durationMinutes: number;
  totalMarks: number;
  resultsPublished: boolean;
  generatedAt: string;
  rows: AcademicReportStudentRow[];
}

export function sanitizeCsvCell(val: unknown): string {
  const raw = val === null || val === undefined ? "" : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function computeSummaryStats(rows: AcademicReportStudentRow[]) {
  const total = rows.length;
  const appeared = rows.filter((r) => r.status !== "NOT_STARTED").length;
  const evaluated = rows.filter((r) => r.evaluationStatus === "Evaluated").length;
  const pending = rows.filter((r) => r.evaluationStatus === "Pending" || r.evaluationStatus === "Evaluating").length;
  const blocked = rows.filter((r) => r.evaluationStatus === "Evaluation Blocked").length;
  const scores = rows.map((r) => r.totalScore);
  const avg = total > 0 ? Math.round((scores.reduce((a, b) => a + b, 0) / total) * 100) / 100 : 0;
  const highest = total > 0 ? Math.max(...scores) : 0;
  const lowest = total > 0 ? Math.min(...scores) : 0;
  return { total, appeared, evaluated, pending, blocked, avg, highest, lowest };
}

export function generateClassMarksCsv(report: AcademicReportPayload): string {
  const inst = report.institutionName || "KIT - Kalaignar Karunanidhi Institute of Technology";
  const dept = report.departmentTitle || "Department of Computer Science and Engineering";
  const statusLabel = report.resultsPublished ? "FINAL PUBLISHED" : "DRAFT - UNPUBLISHED";

  const metaLines = [
    [inst].map(sanitizeCsvCell).join(","),
    [dept].map(sanitizeCsvCell).join(","),
    [`Exam: ${report.examTitle}`, `Type: ${report.examType}`, `Max Marks: ${report.totalMarks}`, `Status: ${statusLabel}`]
      .map(sanitizeCsvCell)
      .join(","),
    [],
    [
      "S.No",
      "Register No",
      "Student Name",
      "Email",
      "Department",
      "Year",
      "Section",
      "Attempt Status",
      "Total Marks",
      "Max Marks",
      "Percentage",
      "Questions Submitted",
      "Questions Solved",
      "Hidden Tests Passed",
      "Violations",
      "Evaluation Status",
      "Submitted At",
    ]
      .map(sanitizeCsvCell)
      .join(","),
  ];

  const dataLines = report.rows.map((r, idx) =>
    [
      idx + 1,
      r.registerNo,
      r.fullName,
      r.email,
      r.department,
      r.year ?? "",
      r.section,
      r.status,
      r.totalScore,
      r.maxMarks,
      `${r.percentage}%`,
      r.questionsSubmitted ?? "",
      r.questionsFullySolved ?? "",
      r.hiddenTestsTotal ? `${r.hiddenTestsPassed ?? 0}/${r.hiddenTestsTotal}` : "",
      r.violationCount,
      r.evaluationStatus,
      r.submittedAt,
    ]
      .map(sanitizeCsvCell)
      .join(",")
  );

  return [...metaLines, ...dataLines].join("\n");
}

export function generateClassMarksXlsx(report: AcademicReportPayload): Buffer {
  const inst = report.institutionName || "KIT - Kalaignar Karunanidhi Institute of Technology";
  const dept = report.departmentTitle || "Department of Computer Science and Engineering";
  const statusLabel = report.resultsPublished ? "FINAL PUBLISHED" : "DRAFT - UNPUBLISHED";
  const stats = computeSummaryStats(report.rows);

  const wb = XLSX.utils.book_new();

  const marksAoa: (string | number)[][] = [
    [inst],
    [dept],
    [`Examination: ${report.examTitle}`, "", `Type: ${report.examType}`, "", `Duration: ${report.durationMinutes} min`, "", `Max Marks: ${report.totalMarks}`, "", `Status: ${statusLabel}`],
    [`Generated At: ${report.generatedAt}`],
    [],
    [
      "S.No",
      "Register No",
      "Student Name",
      "Email",
      "Department",
      "Year",
      "Section",
      "Attempt Status",
      "Total Marks",
      "Max Marks",
      "Percentage (%)",
      "Questions Submitted",
      "Questions Solved",
      "Hidden Tests Passed",
      "Violations",
      "Evaluation Status",
      "Submitted At",
    ],
    ...report.rows.map((r, idx) => [
      idx + 1,
      r.registerNo,
      r.fullName,
      r.email,
      r.department,
      r.year ?? "",
      r.section,
      r.status,
      r.totalScore,
      r.maxMarks,
      r.percentage,
      r.questionsSubmitted ?? "",
      r.questionsFullySolved ?? "",
      r.hiddenTestsTotal ? `${r.hiddenTestsPassed ?? 0}/${r.hiddenTestsTotal}` : "",
      r.violationCount,
      r.evaluationStatus,
      r.submittedAt,
    ]),
  ];

  const marksSheet = XLSX.utils.aoa_to_sheet(marksAoa);
  marksSheet["!cols"] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 24 },
    { wch: 28 },
    { wch: 12 },
    { wch: 6 },
    { wch: 8 },
    { wch: 18 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 10 },
    { wch: 10 },
    { wch: 18 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, marksSheet, "Class Marks");

  const summaryAoa: (string | number)[][] = [
    [inst],
    [dept],
    [`Class Summary — ${report.examTitle}`],
    [],
    ["Metric", "Value"],
    ["Total Students", stats.total],
    ["Appeared", stats.appeared],
    ["Evaluated", stats.evaluated],
    ["Pending / Evaluating", stats.pending],
    ["Evaluation Blocked", stats.blocked],
    ["Average Score", stats.avg],
    ["Highest Score", stats.highest],
    ["Lowest Score", stats.lowest],
    ["Report Status", statusLabel],
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryAoa);
  summarySheet["!cols"] = [{ wch: 26 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, summarySheet, "Summary");

  const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}

function pdfEscape(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 2))}..`;
}

/**
 * Pure-JS multi-page PDF 1.4 generator (no native Chromium or external binary needed).
 * Produces an A4 portrait academic class marks report with repeating headers, page numbers,
 * Draft/Final watermark, and summary signature footer.
 */
export function generateClassMarksPdf(report: AcademicReportPayload): Buffer {
  const inst = report.institutionName || "KIT - Kalaignar Karunanidhi Institute of Technology";
  const dept = report.departmentTitle || "Department of Computer Science and Engineering";
  const statusLabel = report.resultsPublished ? "FINAL PUBLISHED" : "DRAFT - UNPUBLISHED";
  const stats = computeSummaryStats(report.rows);

  const ROWS_PER_PAGE = 26;
  const rows = report.rows;
  const totalPages = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE));

  const pageStreams: string[] = [];

  for (let p = 0; p < totalPages; p++) {
    const startIdx = p * ROWS_PER_PAGE;
    const slice = rows.slice(startIdx, startIdx + ROWS_PER_PAGE);
    const cmds: string[] = [];

    // Watermark if draft
    if (!report.resultsPublished) {
      cmds.push("q");
      cmds.push("0.92 0.92 0.92 rg");
      cmds.push("BT /F2 38 Tf 120 420 Td (DRAFT - UNPUBLISHED) Tj ET");
      cmds.push("Q");
    }

    // Institution Header
    cmds.push("0.08 0.14 0.28 rg");
    cmds.push(`BT /F2 13 Tf 40 800 Td (${pdfEscape(inst)}) Tj ET`);
    cmds.push("0.25 0.30 0.40 rg");
    cmds.push(`BT /F1 10 Tf 40 784 Td (${pdfEscape(dept)}) Tj ET`);

    // Title & Metadata
    cmds.push("0 0 0 rg");
    cmds.push(`BT /F2 11 Tf 40 764 Td (${pdfEscape(`Class Marks Report: ${truncateText(report.examTitle, 64)}`)}) Tj ET`);
    cmds.push("0.30 0.30 0.35 rg");
    cmds.push(
      `BT /F1 8.5 Tf 40 750 Td (${pdfEscape(
        `Type: ${report.examType}  |  Duration: ${report.durationMinutes}m  |  Max Marks: ${report.totalMarks}  |  Status: ${statusLabel}`
      )}) Tj ET`
    );

    // Horizontal divider
    cmds.push("0.75 0.78 0.82 RG 0.8 w 40 742 m 555 742 l S");

    // Table Header Bar
    cmds.push("0.93 0.95 0.98 rg 40 722 515 16 re f");
    cmds.push("0.10 0.14 0.22 rg");
    cmds.push("BT /F2 8 Tf 44 727 Td (Rank) Tj ET");
    cmds.push("BT /F2 8 Tf 72 727 Td (Reg No) Tj ET");
    cmds.push("BT /F2 8 Tf 148 727 Td (Student Name) Tj ET");
    cmds.push("BT /F2 8 Tf 285 727 Td (Dept/Sec) Tj ET");
    cmds.push("BT /F2 8 Tf 345 727 Td (Marks) Tj ET");
    cmds.push("BT /F2 8 Tf 400 727 Td (%) Tj ET");
    cmds.push("BT /F2 8 Tf 435 727 Td (Hidden) Tj ET");
    cmds.push("BT /F2 8 Tf 482 727 Td (Eval Status) Tj ET");

    // Table Rows
    let y = 708;
    for (let i = 0; i < slice.length; i++) {
      const r = slice[i];
      const sno = startIdx + i + 1;
      if (i % 2 === 1) {
        cmds.push(`0.97 0.98 0.99 rg 40 ${y - 4} 515 15 re f`);
      }
      cmds.push("0.12 0.12 0.15 rg");
      cmds.push(`BT /F1 8 Tf 44 ${y} Td (${sno}) Tj ET`);
      cmds.push(`BT /F1 8 Tf 72 ${y} Td (${pdfEscape(truncateText(r.registerNo || "-", 14))}) Tj ET`);
      cmds.push(`BT /F1 8 Tf 148 ${y} Td (${pdfEscape(truncateText(r.fullName, 26))}) Tj ET`);
      const deptSec = `${r.department || "-"}${r.section ? `-${r.section}` : ""}`;
      cmds.push(`BT /F1 8 Tf 285 ${y} Td (${pdfEscape(truncateText(deptSec, 11))}) Tj ET`);
      cmds.push(`BT /F1 8 Tf 345 ${y} Td (${pdfEscape(`${r.totalScore}/${r.maxMarks}`)}) Tj ET`);
      cmds.push(`BT /F1 8 Tf 400 ${y} Td (${pdfEscape(`${r.percentage}%`)}) Tj ET`);
      const hiddenTxt = r.hiddenTestsTotal ? `${r.hiddenTestsPassed ?? 0}/${r.hiddenTestsTotal}` : "-";
      cmds.push(`BT /F1 8 Tf 435 ${y} Td (${pdfEscape(hiddenTxt)}) Tj ET`);
      cmds.push("0.25 0.25 0.30 rg");
      cmds.push(`BT /F1 7.5 Tf 482 ${y} Td (${pdfEscape(truncateText(r.evaluationStatus || r.status, 18))}) Tj ET`);

      cmds.push(`0.88 0.90 0.92 RG 0.4 w 40 ${y - 4} m 555 ${y - 4} l S`);
      y -= 18;
    }

    // Summary & Signature block on last page
    if (p === totalPages - 1) {
      const sy = Math.min(y - 14, 150);
      cmds.push("0.85 0.87 0.90 RG 0.7 w 40 " + (sy + 14) + " m 555 " + (sy + 14) + " l S");
      cmds.push("0.10 0.14 0.22 rg");
      cmds.push(
        `BT /F2 8.5 Tf 40 ${sy} Td (${pdfEscape(
          `Summary: Total=${stats.total}  |  Appeared=${stats.appeared}  |  Evaluated=${stats.evaluated}  |  Pending=${stats.pending}  |  Avg=${stats.avg}  |  High=${stats.highest}  |  Low=${stats.lowest}`
        )}) Tj ET`
      );
      cmds.push("0.25 0.25 0.30 rg");
      cmds.push(`BT /F1 8.5 Tf 40 ${sy - 36} Td (Faculty In-Charge) Tj ET`);
      cmds.push(`BT /F1 8.5 Tf 255 ${sy - 36} Td (Head of Department) Tj ET`);
      cmds.push(`BT /F1 8.5 Tf 460 ${sy - 36} Td (Principal / Controller) Tj ET`);
    }

    // Footer
    cmds.push("0.45 0.45 0.50 rg");
    cmds.push(`BT /F1 7.5 Tf 40 28 Td (${pdfEscape(`Generated by ExamForge 3.0  |  ${report.generatedAt}`)}) Tj ET`);
    cmds.push(`BT /F1 7.5 Tf 495 28 Td (Page ${p + 1} of ${totalPages}) Tj ET`);

    pageStreams.push(cmds.join("\n"));
  }

  // Assemble PDF objects
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font F1 (Helvetica), 4: Font F2 (Helvetica-Bold)
  const pageObjIds: number[] = [];
  let nextObjId = 5;
  for (let i = 0; i < pageStreams.length; i++) {
    pageObjIds.push(nextObjId);
    nextObjId += 2; // page + content stream
  }

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>\nendobj\n`
  );
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n");

  for (let i = 0; i < pageStreams.length; i++) {
    const pageId = pageObjIds[i];
    const contentId = pageId + 1;
    const stream = pageStreams[i];
    const byteLen = Buffer.byteLength(stream, "utf8");
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(`${contentId} 0 obj\n<< /Length ${byteLen} >>\nstream\n${stream}\nendstream\nendobj\n`);
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "utf8");
}
