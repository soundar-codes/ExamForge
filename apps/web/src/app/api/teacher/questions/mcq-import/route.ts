import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import * as XLSX from "xlsx";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { getMcqImportQueue } from "@/lib/queue";

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXT = new Set(["xlsx", "xls", "csv"]);

export interface ParsedMcqRow {
  rowNumber: number;
  type: "MCQ_SINGLE" | "MCQ_MULTI";
  title: string;
  statement: string;
  difficulty: "Easy" | "Medium" | "Hard";
  subject: string;
  topic: string;
  marks: number;
  negativeMarks: number;
  options: string[];
  correctIndices: number[];
  errors: string[];
  duplicateInFile?: boolean;
}

function normHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pick(obj: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== "") return obj[k];
  }
  return "";
}

function resolveCorrectIndices(correctRaw: string, options: string[]): number[] {
  if (!correctRaw.trim()) return [];
  const tokens = correctRaw
    .split(/[|,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const indices: number[] = [];

  for (const tok of tokens) {
    const upper = tok.toUpperCase();
    // Letter A-F
    if (/^[A-F]$/.test(upper)) {
      const idx = upper.charCodeAt(0) - 65;
      if (idx >= 0 && idx < options.length) {
        if (!indices.includes(idx)) indices.push(idx);
        continue;
      }
    }
    // 1-based number
    if (/^[1-9]$/.test(tok)) {
      const idx = Number(tok) - 1;
      if (idx >= 0 && idx < options.length) {
        if (!indices.includes(idx)) indices.push(idx);
        continue;
      }
    }
    // Exact option text match (case-insensitive)
    const exactIdx = options.findIndex((o) => o.trim().toLowerCase() === tok.toLowerCase());
    if (exactIdx !== -1 && !indices.includes(exactIdx)) {
      indices.push(exactIdx);
    }
  }
  return indices;
}

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const jobId = req.nextUrl.searchParams.get("jobId");
  if (jobId) {
    const job = await prisma.mcqImportJob.findUnique({ where: { id: jobId } });
    if (!job) return NextResponse.json({ error: "Import job not found" }, { status: 404 });
    if (auth.user!.role === Role.TEACHER && job.teacherId !== auth.user!.teacherId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ job });
  }

  const jobs = await prisma.mcqImportJob.findMany({
    where: auth.user!.role === Role.TEACHER && auth.user!.teacherId ? { teacherId: auth.user!.teacherId } : {},
    orderBy: { createdAt: "desc" },
    take: 15,
  });
  return NextResponse.json({ jobs });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let teacherId = auth.user!.teacherId;
  if (!teacherId && auth.user!.role === Role.ADMIN) {
    teacherId = (await prisma.teacher.findFirst())?.id;
  }
  if (!teacherId) return NextResponse.json({ error: "Teacher profile required" }, { status: 400 });

  const contentType = req.headers.get("content-type") || "";

  // JSON commit from edited preview
  if (contentType.includes("application/json")) {
    const body = await req.json().catch(() => null);
    const rows: ParsedMcqRow[] = Array.isArray(body?.rows) ? body.rows : [];
    const fileName = String(body?.fileName || "mcq-import.xlsx").slice(0, 200);
    const fileType = String(body?.fileType || "xlsx").slice(0, 20);
    const fileHash = String(body?.fileHash || crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex"));

    if (rows.length === 0) {
      return NextResponse.json({ error: "No MCQ rows provided" }, { status: 400 });
    }

    const dupJob = await prisma.mcqImportJob.findFirst({
      where: { teacherId, fileHash, status: { in: ["PENDING", "PROCESSING", "COMPLETED", "PARTIAL"] } },
    });
    if (dupJob) {
      return NextResponse.json(
        { error: "Duplicate import prevented: this exact MCQ file/batch has already been submitted.", jobId: dupJob.id },
        { status: 409 }
      );
    }

    const job = await prisma.mcqImportJob.create({
      data: {
        teacherId,
        fileName,
        fileType,
        fileHash,
        status: "PENDING",
        totalRows: rows.length,
      },
    });
    await getMcqImportQueue().add("mcq-batch", { mcqJobId: job.id, rows });
    return NextResponse.json({ ok: true, jobId: job.id, totalRows: rows.length }, { status: 201 });
  }

  // Multipart file upload (parse or immediate parse+commit)
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const commitNow = form?.get("commit") === "true";

  if (!file || !(file instanceof File)) {
    return NextResponse.json({ error: "Please upload an .xlsx, .xls, or .csv file." }, { status: 400 });
  }
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return NextResponse.json({ error: `Unsupported file format ".${ext}". Use .xlsx, .xls, or .csv.` }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
  }
  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: "File exceeds maximum allowed size of 15 MB." }, { status: 400 });
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const fileHash = crypto.createHash("sha256").update(buf).digest("hex");

  let grid: unknown[][];
  try {
    const wb = XLSX.read(buf, { type: "buffer" });
    const sheet = wb.SheetNames[0];
    if (!sheet) return NextResponse.json({ error: "Workbook has no sheets." }, { status: 400 });
    grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet], { header: 1, defval: "", blankrows: false });
  } catch {
    return NextResponse.json({ error: "Corrupted or unreadable spreadsheet file." }, { status: 400 });
  }

  if (grid.length < 2) {
    return NextResponse.json({ error: "File must contain a header row and at least one MCQ row." }, { status: 400 });
  }

  const headers = (grid[0] || []).map((h) => normHeader(String(h ?? "")));
  const hasQuestionCol = headers.some((h) => ["question", "questiontext", "statement", "title", "prompt"].includes(h));
  const hasOptionsCol = headers.some((h) => ["options", "optiona", "option1", "a"].includes(h));
  const hasCorrectCol = headers.some((h) => ["correct", "correctanswer", "answer", "correctoption"].includes(h));

  const missingCols: string[] = [];
  if (!hasQuestionCol) missingCols.push("Question / Statement");
  if (!hasOptionsCol) missingCols.push("Options (or Option A, Option B...)");
  if (!hasCorrectCol) missingCols.push("Correct Answer");
  if (missingCols.length > 0) {
    return NextResponse.json(
      { error: `Incorrect or missing required columns: ${missingCols.join(", ")}` },
      { status: 400 }
    );
  }

  const seenTitles = new Set<string>();
  const parsedRows: ParsedMcqRow[] = [];

  for (let i = 1; i < grid.length; i++) {
    const raw = grid[i] || [];
    const obj: Record<string, string> = {};
    let nonEmpty = false;
    for (let c = 0; c < headers.length; c++) {
      const val = String(raw[c] ?? "").trim();
      if (val) nonEmpty = true;
      if (headers[c]) obj[headers[c]] = val;
    }
    if (!nonEmpty) continue;

    const statement = pick(obj, ["question", "questiontext", "statement", "prompt", "title"]);
    const titleRaw = pick(obj, ["title", "question", "questiontext", "statement"]);
    const title = titleRaw ? titleRaw.slice(0, 180) : "";

    let options: string[] = [];
    const pipeOpts = pick(obj, ["options", "choices"]);
    if (pipeOpts) {
      options = pipeOpts.split("|").map((o) => o.trim()).filter(Boolean);
    } else {
      for (const k of ["optiona", "option1", "a", "optionb", "option2", "b", "optionc", "option3", "c", "optiond", "option4", "d", "optione", "option5", "e", "optionf", "option6", "f"]) {
        if (obj[k]) options.push(obj[k]);
      }
      // Deduplicate by column groups cleanly:
      const colOpts: string[] = [];
      for (const grp of [
        ["optiona", "option1", "a"],
        ["optionb", "option2", "b"],
        ["optionc", "option3", "c"],
        ["optiond", "option4", "d"],
        ["optione", "option5", "e"],
        ["optionf", "option6", "f"],
      ]) {
        const v = pick(obj, grp);
        if (v) colOpts.push(v);
      }
      if (colOpts.length > 0) options = colOpts;
    }

    const correctRaw = pick(obj, ["correct", "correctanswer", "answer", "correctoption"]);
    const correctIndices = resolveCorrectIndices(correctRaw, options);
    const marksRaw = pick(obj, ["marks", "score", "points"]);
    const negRaw = pick(obj, ["negativemarks", "negativemark", "negative", "penalty"]);
    const marks = marksRaw ? Number(marksRaw) : 1;
    const negativeMarks = negRaw ? Number(negRaw) : 0;
    const diffRaw = pick(obj, ["difficulty", "level"]);
    const difficulty: "Easy" | "Medium" | "Hard" =
      /^easy$/i.test(diffRaw) ? "Easy" : /^hard$/i.test(diffRaw) ? "Hard" : "Medium";
    const subject = pick(obj, ["subject", "category"]) || "General";
    const topic = pick(obj, ["topic", "subtopic"]) || "General";
    const typeRaw = pick(obj, ["type", "questiontype"]);
    const type: "MCQ_SINGLE" | "MCQ_MULTI" =
      /multi/i.test(typeRaw) || correctIndices.length > 1 ? "MCQ_MULTI" : "MCQ_SINGLE";

    const errors: string[] = [];
    if (!statement || statement.length < 3) errors.push("Missing question text");
    if (options.length < 2) errors.push(`At least 2 options required (found ${options.length})`);
    if (!correctRaw) errors.push("Missing correct answer");
    else if (correctIndices.length === 0) errors.push(`Correct answer "${correctRaw}" does not match any option`);
    if (marksRaw && (!Number.isFinite(marks) || marks <= 0)) errors.push(`Invalid marks "${marksRaw}"`);
    if (negRaw && (!Number.isFinite(negativeMarks) || negativeMarks < 0)) errors.push(`Invalid negative marks "${negRaw}"`);

    let duplicateInFile = false;
    const normT = title.trim().toLowerCase();
    if (normT && seenTitles.has(normT)) {
      duplicateInFile = true;
      errors.push("Duplicate question in uploaded file");
    }
    if (normT) seenTitles.add(normT);

    parsedRows.push({
      rowNumber: i + 1,
      type,
      title,
      statement,
      difficulty,
      subject,
      topic,
      marks: Number.isFinite(marks) && marks > 0 ? marks : 1,
      negativeMarks: Number.isFinite(negativeMarks) && negativeMarks >= 0 ? negativeMarks : 0,
      options,
      correctIndices,
      errors,
      duplicateInFile,
    });
  }

  if (parsedRows.length === 0) {
    return NextResponse.json({ error: "No non-empty MCQ rows found in file." }, { status: 400 });
  }

  const summary = {
    total: parsedRows.length,
    valid: parsedRows.filter((r) => r.errors.length === 0).length,
    duplicates: parsedRows.filter((r) => r.duplicateInFile).length,
    invalid: parsedRows.filter((r) => r.errors.length > 0 && !r.duplicateInFile).length,
  };

  if (commitNow) {
    const dupJob = await prisma.mcqImportJob.findFirst({
      where: { teacherId, fileHash, status: { in: ["PENDING", "PROCESSING", "COMPLETED", "PARTIAL"] } },
    });
    if (dupJob) {
      return NextResponse.json(
        { error: "Duplicate import prevented: this exact file has already been imported.", jobId: dupJob.id },
        { status: 409 }
      );
    }

    const job = await prisma.mcqImportJob.create({
      data: {
        teacherId,
        fileName: file.name.slice(0, 200),
        fileType: ext,
        fileHash,
        status: "PENDING",
        totalRows: parsedRows.length,
      },
    });
    await getMcqImportQueue().add("mcq-batch", { mcqJobId: job.id, rows: parsedRows });
    return NextResponse.json({ ok: true, jobId: job.id, summary }, { status: 201 });
  }

  return NextResponse.json({
    ok: true,
    fileName: file.name,
    fileType: ext,
    fileHash,
    summary,
    rows: parsedRows,
  });
}
