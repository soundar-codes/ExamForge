import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXT = new Set(["xlsx", "xls", "csv"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ParsedStudentImportRow {
  rowNumber: number;
  fullName: string;
  email: string;
  rollNumber: string;
  department: string;
  yearOfStudy: number;
  section: string;
  batch: string;
  phone: string;
  status: "VALID" | "EXISTING" | "DUPLICATE_IN_FILE" | "INVALID";
  errors: string[];
  existingUserId?: string;
}

function normHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pickField(obj: Record<string, string>, aliases: string[]): string {
  for (const a of aliases) {
    if (obj[a] !== undefined && obj[a] !== "") return obj[a];
  }
  return "";
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "Please upload an .xlsx, .xls, or .csv file." }, { status: 400 });
  }

  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return NextResponse.json(
      { error: `Unsupported file format ".${ext}". Allowed formats: .xlsx, .xls, .csv.` },
      { status: 400 }
    );
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
  }
  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: "File exceeds maximum allowed size of 5 MB." }, { status: 400 });
  }

  let rawGrid: unknown[][];
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const wb = XLSX.read(buf, { type: "buffer" });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) {
      return NextResponse.json({ error: "Workbook contains no sheets." }, { status: 400 });
    }
    const ws = wb.Sheets[firstSheetName];
    rawGrid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", blankrows: false });
  } catch {
    return NextResponse.json({ error: "Failed to parse spreadsheet. Ensure the file is a valid Excel or CSV file." }, { status: 400 });
  }

  if (rawGrid.length < 2) {
    return NextResponse.json({ error: "File must contain a header row and at least one student data row." }, { status: 400 });
  }

  const headerCells = (rawGrid[0] || []).map((c) => normHeader(String(c ?? "")));
  const hasEmailCol = headerCells.some((h) => ["email", "emailaddress", "studentemail"].includes(h));
  const hasNameCol = headerCells.some((h) => ["name", "fullname", "studentname"].includes(h));

  const columnErrors: string[] = [];
  if (!hasEmailCol) columnErrors.push('Missing required column: "Email"');
  if (!hasNameCol) columnErrors.push('Missing required column: "Name" or "Full Name"');
  if (columnErrors.length > 0) {
    return NextResponse.json({
      error: columnErrors.join("; "),
      columnErrors,
      filename: file.name,
      fileType: ext,
    }, { status: 400 });
  }

  const parsedEntries: {
    rowNumber: number;
    fullName: string;
    email: string;
    rollNumber: string;
    department: string;
    yearOfStudy: number;
    yearRaw: string;
    section: string;
    batch: string;
    phone: string;
  }[] = [];

  for (let i = 1; i < rawGrid.length; i++) {
    const rawRow = rawGrid[i] || [];
    const obj: Record<string, string> = {};
    let nonEmpty = false;
    for (let c = 0; c < headerCells.length; c++) {
      const val = String(rawRow[c] ?? "").trim();
      if (val) nonEmpty = true;
      if (headerCells[c]) obj[headerCells[c]] = val;
    }
    if (!nonEmpty) continue;

    const fullName = pickField(obj, ["fullname", "studentname", "name"]);
    const email = pickField(obj, ["email", "emailaddress", "studentemail"]).toLowerCase();
    const rollNumber = pickField(obj, ["rollnumber", "registernumber", "regno", "studentid", "rollno"]);
    const department = pickField(obj, ["department", "dept"]) || "CSE";
    const yearRaw = pickField(obj, ["year", "yearofstudy", "studyyear"]);
    const yearDigits = yearRaw ? parseInt(yearRaw.replace(/[^0-9]/g, ""), 10) : NaN;
    const yearOfStudy = yearRaw ? (!Number.isNaN(Number(yearRaw)) ? Number(yearRaw) : !Number.isNaN(yearDigits) ? yearDigits : NaN) : 1;
    const section = pickField(obj, ["section", "sec"]);
    const batch = pickField(obj, ["batch", "class", "classbatch"]);
    const phone = pickField(obj, ["phone", "phonenumber", "mobile"]);

    parsedEntries.push({
      rowNumber: i + 1,
      fullName,
      email,
      rollNumber,
      department,
      yearOfStudy,
      yearRaw,
      section,
      batch,
      phone,
    });
  }

  if (parsedEntries.length === 0) {
    return NextResponse.json({ error: "No non-empty student rows found in the uploaded file." }, { status: 400 });
  }

  const allEmails = Array.from(new Set(parsedEntries.map((r) => r.email).filter(Boolean)));
  const allRolls = Array.from(new Set(parsedEntries.map((r) => r.rollNumber).filter(Boolean)));

  const [existingUsers, existingStudentsByRoll] = await Promise.all([
    prisma.user.findMany({
      where: { email: { in: allEmails } },
      select: { id: true, email: true },
    }),
    allRolls.length > 0
      ? prisma.student.findMany({
          where: { rollNumber: { in: allRolls } },
          select: { userId: true, rollNumber: true, user: { select: { email: true } } },
        })
      : Promise.resolve([]),
  ]);

  const emailToUserId = new Map(existingUsers.map((u) => [u.email.toLowerCase(), u.id]));
  const rollToInfo = new Map(
    existingStudentsByRoll
      .filter((s) => s.rollNumber)
      .map((s) => [s.rollNumber!, { userId: s.userId, email: s.user.email.toLowerCase() }])
  );

  const seenEmails = new Set<string>();
  const seenRolls = new Set<string>();
  const rows: ParsedStudentImportRow[] = [];

  for (const entry of parsedEntries) {
    const errors: string[] = [];
    if (!entry.fullName) errors.push("Missing student name");
    if (!entry.email) errors.push("Missing email");
    else if (!EMAIL_RE.test(entry.email)) errors.push(`Invalid email format "${entry.email}"`);
    if (entry.yearRaw && (!Number.isInteger(entry.yearOfStudy) || entry.yearOfStudy < 1 || entry.yearOfStudy > 8)) {
      errors.push(`Invalid year "${entry.yearRaw}" (expected 1-8)`);
    }

    let isDuplicateInFile = false;
    if (entry.email && seenEmails.has(entry.email)) {
      errors.push(`Duplicate email in file: ${entry.email}`);
      isDuplicateInFile = true;
    }
    if (entry.rollNumber && seenRolls.has(entry.rollNumber)) {
      errors.push(`Duplicate register number in file: ${entry.rollNumber}`);
      isDuplicateInFile = true;
    }
    if (entry.email) seenEmails.add(entry.email);
    if (entry.rollNumber) seenRolls.add(entry.rollNumber);

    const existingByEmail = entry.email ? emailToUserId.get(entry.email) : undefined;
    const existingByRoll = entry.rollNumber ? rollToInfo.get(entry.rollNumber) : undefined;

    if (existingByRoll && existingByRoll.email !== entry.email) {
      errors.push(`Register number "${entry.rollNumber}" already belongs to ${existingByRoll.email}`);
    }

    let status: ParsedStudentImportRow["status"] = "VALID";
    if (isDuplicateInFile) {
      status = "DUPLICATE_IN_FILE";
    } else if (errors.length > 0) {
      status = "INVALID";
    } else if (existingByEmail) {
      status = "EXISTING";
    }

    rows.push({
      rowNumber: entry.rowNumber,
      fullName: entry.fullName,
      email: entry.email,
      rollNumber: entry.rollNumber,
      department: entry.department,
      yearOfStudy: Number.isInteger(entry.yearOfStudy) && entry.yearOfStudy >= 1 ? entry.yearOfStudy : 1,
      section: entry.section,
      batch: entry.batch,
      phone: entry.phone,
      status,
      errors,
      existingUserId: existingByEmail,
    });
  }

  const summary = {
    total: rows.length,
    valid: rows.filter((r) => r.status === "VALID").length,
    existing: rows.filter((r) => r.status === "EXISTING").length,
    duplicate: rows.filter((r) => r.status === "DUPLICATE_IN_FILE").length,
    invalid: rows.filter((r) => r.status === "INVALID").length,
  };

  return NextResponse.json({
    ok: true,
    filename: file.name,
    fileType: ext,
    summary,
    rows,
    columnErrors: [],
  });
}
