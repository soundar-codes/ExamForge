import mammoth from "mammoth";
import * as XLSX from "xlsx";
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { buildContentBlocksFromQuestion, type ContentBlock } from "@exam/shared";

const execFileAsync = promisify(execFile);

export const ALLOWED_EXTENSIONS = [".docx", ".pdf", ".txt", ".md", ".csv", ".json", ".xlsx"] as const;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_EXTRACTED_CHARS = 500_000;

export interface ParsedTestCase {
  input: string;
  expectedOutput: string;
  isSample: boolean;
  isHidden: boolean;
  weight: number;
  groupName: string;
  explanation?: string;
}

export interface ParsedMcqOption {
  label: string;
  isCorrect: boolean;
}

export interface ParsedQuestion {
  tempId: string;
  number: number;
  title: string;
  type: "CODING" | "MCQ_SINGLE" | "MCQ_MULTI" | "SHORT_ANSWER" | "SQL";
  subject: string;
  topic: string;
  difficulty: "Easy" | "Medium" | "Hard";
  marks: number;
  statement: string;
  constraints?: string;
  ioFormat?: string;
  allowedLanguages: string[];
  sqlDialect?: string;
  sqlSchema?: string;
  sqlSeedData?: string;
  sqlOrderSensitive?: boolean;
  testCases: ParsedTestCase[];
  mcqOptions: ParsedMcqOption[];
  expectedShortAnswer?: string;
  contentBlocks?: ContentBlock[];
  approved: boolean;
  warnings: string[];
}

export function sanitizeText(raw: string): string {
  return raw
    .replace(/\0/g, "")
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .slice(0, MAX_EXTRACTED_CHARS);
}

function normalizeDifficulty(d?: string): "Easy" | "Medium" | "Hard" {
  const v = (d || "").trim().toLowerCase();
  if (v === "easy") return "Easy";
  if (v === "hard") return "Hard";
  return "Medium";
}

function normalizeType(t?: string, hasMcq?: boolean, hasSql?: boolean): ParsedQuestion["type"] {
  const v = (t || "").trim().toUpperCase();
  if (v === "SQL") return "SQL";
  if (v === "CODING") return "CODING";
  if (v === "MCQ_MULTI" || v === "MULTIPLE") return "MCQ_MULTI";
  if (v === "MCQ" || v === "MCQ_SINGLE" || v === "SINGLE") return "MCQ_SINGLE";
  if (v === "SHORT_ANSWER" || v === "SHORT") return "SHORT_ANSWER";
  if (hasSql) return "SQL";
  if (hasMcq) return "MCQ_SINGLE";
  return "CODING";
}

export function validateParsedQuestion(q: ParsedQuestion): string[] {
  const warnings: string[] = [];
  if (!q.title || q.title.length < 3) warnings.push("Title is missing or too short.");
  if (!q.statement || q.statement.length < 5) warnings.push("Description/statement is missing.");
  if (q.type === "CODING") {
    const samples = q.testCases.filter((t) => t.isSample).length;
    const hidden = q.testCases.filter((t) => t.isHidden).length;
    if (samples < 1) warnings.push("Requires at least 1 sample test case.");
    if (hidden < 5) warnings.push(`Coding question has ${hidden}/5 hidden test cases (minimum 5 required).`);
  } else if (q.type === "SQL") {
    if (q.testCases.length < 1) warnings.push("SQL question requires at least 1 valid test case.");
  } else if (q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI") {
    if (q.mcqOptions.length < 2) warnings.push("MCQ requires at least 2 options.");
    if (!q.mcqOptions.some((o) => o.isCorrect)) warnings.push("No correct MCQ answer marked.");
  }
  return warnings;
}

function parseIoPairs(block: string, isSample: boolean): ParsedTestCase[] {
  const pairs: ParsedTestCase[] = [];
  const regex =
    /(?:Test\s*Case\s*\d+\s*\n\s*)?(?:Sample\s+)?Input(?:\s*\d+)?:\s*\n?([\s\S]*?)\n\s*(?:Expected\s+)?Output(?:\s*\d+)?:\s*\n?([\s\S]*?)(?=(?:\n\s*(?:Test\s*Case\s*\d+|(?:Sample\s+)?Input(?:\s*\d+)?:)|\s*$))/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(block)) !== null) {
    pairs.push({
      input: m[1].replace(/^\n+|\n+$/g, ""),
      expectedOutput: m[2].replace(/^\n+|\n+$/g, ""),
      isSample,
      isHidden: !isSample,
      weight: isSample ? 1 : 2,
      groupName: isSample ? "sample" : "hidden",
    });
  }
  return pairs;
}

function parseExamForgeQaFormat(rawText: string): ParsedQuestion[] | null {
  // Strip page breaks & running footers
  const cleaned = rawText
    .replace(/\f/g, "\n")
    .replace(/^EXAMFORGE\s*\/\s*QA TEST SET\s*\d*\s*$/gim, "")
    .replace(/^--\s*\d+\s+of\s+\d+\s*--$/gim, "")
    .replace(/^\s*\d+\s*$/gm, "")
    .replace(/\r\n?/g, "\n");

  // 1. ExamForge MCQ PDF format: "Question 1 (1 mark): ..." + "A. ..." + optional "Teacher answer key"
  const mcqHeaderRe = /^Question\s+(\d+)\s*\((\d+(?:\.\d+)?)\s*marks?\)\s*:\s*(.+)$/gim;
  const mcqMatches = [...cleaned.matchAll(mcqHeaderRe)];
  if (mcqMatches.length >= 2) {
    const answerKey = new Map<number, string>();
    const keyIdx = cleaned.search(/^Teacher answer key\b/im);
    if (keyIdx !== -1) {
      const keySection = cleaned.slice(keyIdx);
      for (const m of keySection.matchAll(/^(\d+)\s*[.)]\s*([A-Z])\b/gm)) {
        answerKey.set(Number(m[1]), m[2].toUpperCase());
      }
    }
    const bodyEnd = keyIdx !== -1 ? keyIdx : cleaned.length;
    const questions: ParsedQuestion[] = [];
    for (let i = 0; i < mcqMatches.length; i++) {
      const m = mcqMatches[i];
      const qNum = Number(m[1]);
      const qMarks = Number(m[2]) || 1;
      const qPrompt = m[3].trim();
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < mcqMatches.length ? (mcqMatches[i + 1].index ?? bodyEnd) : bodyEnd;
      const chunk = cleaned.slice(start, end).trim();
      const correctLetter = answerKey.get(qNum) || "";
      const options: ParsedMcqOption[] = [];
      for (const line of chunk.split("\n")) {
        const om = line.trim().match(/^([A-D])[.)]\s*(.+)$/);
        if (om) {
          options.push({ label: om[2].trim(), isCorrect: om[1].toUpperCase() === correctLetter });
        }
      }
      if (options.length >= 2) {
        const q: ParsedQuestion = {
          tempId: `mcq-${qNum}`,
          number: qNum,
          title: qPrompt.slice(0, 120),
          type: "MCQ_SINGLE",
          subject: "General",
          topic: "General",
          difficulty: "Medium",
          marks: qMarks,
          statement: qPrompt,
          allowedLanguages: [],
          testCases: [],
          mcqOptions: options,
          approved: true,
          warnings: [],
        };
        q.warnings = validateParsedQuestion(q);
        questions.push(q);
      }
    }
    if (questions.length > 0) return questions;
  }

  // 2. ExamForge Coding PDF format: "Question 1: Title (10 marks)"
  const codingHeaderRe = /^Question\s+(\d+)\s*:\s*(.+?)\s*\((\d+(?:\.\d+)?)\s*marks?\)\s*$/gim;
  const codingMatches = [...cleaned.matchAll(codingHeaderRe)];
  if (codingMatches.length >= 1) {
    const slashMeansNewline = /slash\s*\(\/\)\s*in\s*a\s*test\s*input\s*represents\s*a\s*new\s*line/i.test(cleaned);
    const parsePipeCases = (block: string, isSample: boolean): ParsedTestCase[] => {
      const out: ParsedTestCase[] = [];
      for (const line of block.split("\n")) {
        const cm = line.trim().match(/^Input:\s*(.*?)\s*\|\s*Expected\s+output:\s*(.*)$/i);
        if (cm) {
          let inp = cm[1].trim();
          const exp = cm[2].trim();
          if (slashMeansNewline) inp = inp.replace(/\s*\/\s*/g, "\n");
          out.push({
            input: inp,
            expectedOutput: exp,
            isSample,
            isHidden: !isSample,
            weight: 1,
            groupName: isSample ? "sample" : "hidden",
          });
        }
      }
      return out;
    };
    const secRe = (src: string, header: string) => {
      const stops = [
        "Input format",
        "Output format",
        "Constraints",
        "Sample test cases",
        "Hidden test cases(?: \\(teacher only\\))?",
        "Grading",
      ].join("|");
      const re = new RegExp(`(?:^|\\n)${header}\\s*\\n([\\s\\S]*?)(?=\\n(?:${stops})\\s*(?:\\n|$)|$)`, "i");
      return src.match(re)?.[1]?.trim() || "";
    };

    const questions: ParsedQuestion[] = [];
    for (let i = 0; i < codingMatches.length; i++) {
      const m = codingMatches[i];
      const qNum = Number(m[1]);
      const title = m[2].trim();
      const marks = Number(m[3]) || 10;
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < codingMatches.length ? (codingMatches[i + 1].index ?? cleaned.length) : cleaned.length;
      const chunk = cleaned.slice(start, end).trim();

      const descMatch = chunk.match(/^([\s\S]*?)(?=\n(?:Input format|Output format|Constraints|Sample test cases|Hidden test cases)\b|$)/i);
      const description = descMatch?.[1]?.trim() || title;
      const inputFmt = secRe(chunk, "Input format");
      const outputFmt = secRe(chunk, "Output format");
      const constraints = secRe(chunk, "Constraints");
      const sampleBlock = secRe(chunk, "Sample test cases");
      const hiddenBlock = secRe(chunk, "Hidden test cases(?: \\(teacher only\\))?");

      const testCases = [
        ...parsePipeCases(sampleBlock, true),
        ...parsePipeCases(hiddenBlock, false),
      ];
      const q: ParsedQuestion = {
        tempId: `coding-${qNum}`,
        number: qNum,
        title,
        type: "CODING",
        subject: "Programming",
        topic: "Algorithms",
        difficulty: "Easy",
        marks,
        statement: description,
        constraints: constraints || undefined,
        ioFormat: [inputFmt ? `Input Format:\n${inputFmt}` : "", outputFmt ? `Output Format:\n${outputFmt}` : ""].filter(Boolean).join("\n\n") || undefined,
        allowedLanguages: ["python", "c", "cpp", "java"],
        testCases,
        mcqOptions: [],
        approved: true,
        warnings: [],
      };
      q.warnings = validateParsedQuestion(q);
      questions.push(q);
    }
    if (questions.length > 0) return questions;
  }

  return null;
}

export function parseStructuredTextQuestions(text: string): ParsedQuestion[] {
  const qaParsed = parseExamForgeQaFormat(text);
  if (qaParsed && qaParsed.length > 0) return qaParsed;
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  let blocks = normalized
    .split(/(?=^(?:QUESTION\s+\d+|Q\d+[.:]|Problem\s+\d+[.:]?))/gim)
    .map((b) => b.replace(/\n---\s*$/g, "").trim())
    .filter((b) => /^(?:QUESTION\s+\d+|Q\d+[.:]|Problem\s+\d+[.:]?)/i.test(b));

  // If no numbered headers are present, treat the whole document as 1 question
  if (blocks.length === 0 && normalized.length >= 10) {
    blocks = [normalized.replace(/\n---\s*$/g, "").trim()];
  }

  const results: ParsedQuestion[] = [];

  blocks.forEach((block, idx) => {
    const getField = (name: string) => {
      const re = new RegExp(`^${name}:\\s*(.+)$`, "im");
      return block.match(re)?.[1]?.trim();
    };

    const getSection = (headers: string[], stopHeaders: string[]) => {
      const hPat = headers.join("|");
      const sPat = stopHeaders.join("|");
      const re = new RegExp(`(?:^|\\n)(?:${hPat}):\\s*\\n?([\\s\\S]*?)(?=\\n(?:${sPat}):|$)`, "i");
      return block.match(re)?.[1]?.trim() || "";
    };

    const allStops = [
      "Title",
      "Type",
      "Subject",
      "Topic",
      "Difficulty",
      "Marks",
      "Language",
      "Dialect",
      "Schema",
      "Initial Data",
      "Description",
      "Problem",
      "Statement",
      "Question",
      "Input",
      "Output",
      "Constraints",
      "Options",
      "Correct Answer",
      "Answer",
      "Explanation",
      "Sample Test Cases",
      "Sample Input",
      "Sample Output",
      "Hidden Test Cases",
      "Expected Output",
      "Test Cases",
    ];

    const firstMeaningfulLine = block
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !/^(?:QUESTION\s+\d+|Q\d+[.:]|Problem\s+\d+[.:]?)$/i.test(l) && !/^[A-Za-z ]+:\s*/.test(l));

    const title = getField("Title") || firstMeaningfulLine?.slice(0, 120) || `Imported Question ${idx + 1}`;
    const rawType = getField("Type");
    const subject = getField("Subject") || "General";
    const topic = getField("Topic") || "General";
    const difficulty = normalizeDifficulty(getField("Difficulty"));
    const marks = Number(getField("Marks")) || 10;
    const langField = getField("Language")?.toLowerCase();
    const dialect = getField("Dialect") || "PostgreSQL";

    const sqlSchema = getSection(["Schema"], allStops);
    const sqlSeedData = getSection(["Initial Data"], allStops);
    const rawBodyFallback = block
      .split("\n")
      .filter((l) => !/^(?:Title|Type|Subject|Topic|Difficulty|Marks|Language|Dialect|QUESTION\s+\d+):?/i.test(l.trim()))
      .join("\n")
      .trim();
    const statement = getSection(["Description", "Problem", "Statement", "Question"], allStops) || rawBodyFallback || title;
    const inputFmt = getSection(["Input Format", "Input"], allStops);
    const outputFmt = getSection(["Output Format", "Output"], allStops);
    const constraints = getSection(["Constraints"], allStops);
    const optionsBlock = getSection(["Options"], allStops);
    const correctAns = getSection(["Correct Answer", "Answer"], allStops) || getField("Correct Answer") || getField("Answer") || "";
    const sampleBlock = getSection(["Sample Test Cases"], ["Hidden Test Cases", "Test Cases"]);
    const hiddenBlock = getSection(["Hidden Test Cases"], ["Test Cases"]);
    const sqlExpectedOut = getSection(["Expected Output"], ["Test Cases", "Hidden Test Cases"]);

    const mcqOptions: ParsedMcqOption[] = [];
    if (optionsBlock) {
      const correctLetters = correctAns
        .toUpperCase()
        .split(/[\s,]+/)
        .filter(Boolean);
      for (const line of optionsBlock.split("\n")) {
        const om = line.trim().match(/^([A-Z])[.)]\s*(.+)$/);
        if (om) {
          mcqOptions.push({
            label: om[2].trim(),
            isCorrect: correctLetters.includes(om[1].toUpperCase()),
          });
        }
      }
    }

    const qType = normalizeType(rawType, mcqOptions.length > 0, Boolean(sqlSchema));
    const testCases: ParsedTestCase[] = [];

    if (qType === "SQL") {
      if (sampleBlock) testCases.push(...parseIoPairs(sampleBlock, true));
      if (hiddenBlock) testCases.push(...parseIoPairs(hiddenBlock, false));
      if (testCases.length === 0 && sqlExpectedOut) {
        testCases.push({
          input: "",
          expectedOutput: sqlExpectedOut.trim(),
          isSample: true,
          isHidden: false,
          weight: 1,
          groupName: "sql",
        });
      }
    } else if (qType === "CODING") {
      if (sampleBlock) testCases.push(...parseIoPairs(sampleBlock, true));
      if (hiddenBlock) testCases.push(...parseIoPairs(hiddenBlock, false));
    }

    const q: ParsedQuestion = {
      tempId: `imp-${idx + 1}`,
      number: idx + 1,
      title,
      type: qType,
      subject,
      topic,
      difficulty,
      marks,
      statement,
      constraints: constraints || undefined,
      ioFormat: [inputFmt ? `Input Format:\n${inputFmt}` : "", outputFmt ? `Output Format:\n${outputFmt}` : ""].filter(Boolean).join("\n\n") || undefined,
      allowedLanguages:
        qType === "SQL"
          ? ["sql"]
          : langField && ["python", "java", "c", "cpp", "javascript"].includes(langField)
          ? [langField]
          : ["python", "java", "c", "cpp", "javascript"],
      sqlDialect: qType === "SQL" ? dialect : undefined,
      sqlSchema: qType === "SQL" ? sqlSchema : undefined,
      sqlSeedData: qType === "SQL" ? sqlSeedData : undefined,
      sqlOrderSensitive: false,
      testCases,
      mcqOptions,
      approved: true,
      warnings: [],
    };
    q.warnings = validateParsedQuestion(q);
    results.push(q);
  });

  return results;
}

function parseJsonOrRows(rows: Record<string, unknown>[]): ParsedQuestion[] {
  return rows.map((r, idx) => {
    const rawType = String(r.type || "CODING");
    const qType = normalizeType(rawType, Array.isArray(r.mcqOptions) || Boolean(r.options), Boolean(r.sqlSchema));
    let mcqOptions: ParsedMcqOption[] = [];
    if (Array.isArray(r.mcqOptions)) {
      mcqOptions = r.mcqOptions as ParsedMcqOption[];
    } else if (typeof r.options === "string" && r.options.trim()) {
      const corr = String(r.correctAnswer || "").toUpperCase().split(/[\s,]+/);
      mcqOptions = r.options.split("|").map((lbl, i) => ({
        label: lbl.trim(),
        isCorrect: corr.includes(String.fromCharCode(65 + i)) || corr.includes(lbl.trim().toUpperCase()),
      }));
    }

    let testCases: ParsedTestCase[] = [];
    if (Array.isArray(r.testCases)) {
      testCases = (r.testCases as ParsedTestCase[]).map((tc) => ({
        input: String(tc.input ?? ""),
        expectedOutput: String(tc.expectedOutput ?? ""),
        isSample: Boolean(tc.isSample),
        isHidden: tc.isHidden !== undefined ? Boolean(tc.isHidden) : !tc.isSample,
        weight: Number(tc.weight ?? 1),
        groupName: String(tc.groupName || (tc.isSample ? "sample" : "hidden")),
      }));
    } else {
      if (r.sampleOutput !== undefined) {
        testCases.push({
          input: String(r.sampleInput ?? ""),
          expectedOutput: String(r.sampleOutput ?? ""),
          isSample: true,
          isHidden: false,
          weight: 1,
          groupName: "sample",
        });
      }
      if (typeof r.hiddenCases === "string" && r.hiddenCases.trim()) {
        for (const pair of r.hiddenCases.split(";")) {
          const [inp = "", out = ""] = pair.split("=>");
          if (pair.trim()) {
            testCases.push({
              input: inp.trim(),
              expectedOutput: out.trim(),
              isSample: false,
              isHidden: true,
              weight: 2,
              groupName: "hidden",
            });
          }
        }
      }
    }

    const q: ParsedQuestion = {
      tempId: `imp-${idx + 1}`,
      number: idx + 1,
      title: String(r.title || `Imported Question ${idx + 1}`),
      type: qType,
      subject: String(r.subject || "General"),
      topic: String(r.topic || "General"),
      difficulty: normalizeDifficulty(String(r.difficulty || "Medium")),
      marks: Number(r.marks || 10),
      statement: String(r.statement || r.description || r.title || ""),
      constraints: r.constraints ? String(r.constraints) : undefined,
      allowedLanguages: qType === "SQL" ? ["sql"] : ["python", "java", "c", "cpp", "javascript"],
      sqlDialect: r.sqlDialect ? String(r.sqlDialect) : qType === "SQL" ? "PostgreSQL" : undefined,
      sqlSchema: r.sqlSchema ? String(r.sqlSchema) : undefined,
      sqlSeedData: r.sqlSeedData ? String(r.sqlSeedData) : undefined,
      sqlOrderSensitive: Boolean(r.sqlOrderSensitive),
      testCases,
      mcqOptions,
      approved: true,
      warnings: [],
    };
    q.warnings = validateParsedQuestion(q);
    return q;
  });
}

export function parseCsvLines(csv: string): Record<string, string>[] {
  const records: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const finishField = () => { row.push(field); field = ""; };
  const finishRow = () => { finishField(); if (row.some(v => v !== "")) records.push(row); row = []; };
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') {
      if (quoted && csv[i+1] === '"') { field += '"'; i++; }
      else if (quoted || field === "") quoted = !quoted;
      else field += ch;
    } else if (ch === "," && !quoted) finishField();
    else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && csv[i+1] === "\n") i++;
      finishRow();
    } else field += ch;
  }
  if (quoted) throw new Error("CSV contains an unterminated quoted field.");
  if (row.length || field) finishRow();
  if (records.length < 2) return [];
  const headers = records.shift()!.map(h => h.replace(/^\uFEFF/, "").trim());
  return records.map(values => Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ""])));
}

export async function extractQuestionsFromFile(
  buffer: Buffer,
  fileName: string
): Promise<{ questions: ParsedQuestion[]; aiUsed: boolean; error?: string }> {
  const ext = "." + (fileName.split(".").pop() || "").toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
    return { questions: [], aiUsed: false, error: `Unsupported file format: ${ext}` };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { questions: [], aiUsed: false, error: "File exceeds 5 MB upload limit." };
  }

  if (ext === ".json") {
    const raw = JSON.parse(sanitizeText(buffer.toString("utf8")));
    const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.questions) ? raw.questions : [];
    return { questions: parseJsonOrRows(arr), aiUsed: false };
  }

  if (ext === ".csv") {
    const rows = parseCsvLines(sanitizeText(buffer.toString("utf8")));
    return { questions: parseJsonOrRows(rows), aiUsed: false };
  }

  if (ext === ".xlsx") {
    const wb = XLSX.read(buffer, { type: "buffer" });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) return { questions: [], aiUsed: false, error: "Empty workbook." };
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet]);
    return { questions: parseJsonOrRows(rows), aiUsed: false };
  }

  let text = "";
  if (ext === ".docx") {
    const docxRes = await mammoth.convertToHtml(
      { buffer },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          const buf = await image.read();
          const mime = (image.contentType || "image/png").toLowerCase();
          const imgExt = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
          const fname = `docx_${crypto.randomBytes(8).toString("hex")}.${imgExt}`;
          return { src: `data:${mime};base64,${buf.toString("base64")}` };
        }),
      }
    );
    // Convert HTML blocks (images, tables, code, lists, paragraphs) into structured markdown text
    let htmlText = docxRes.value
      .replace(/<img[^>]*src="([^"]+)"[^>]*>/gi, "\n![Embedded Image]($1)\n")
      .replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_m, tbl) => {
        const rowMatches = Array.from(String(tbl).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi));
        const rows = rowMatches.map((rm) =>
          Array.from(rm[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)).map((cm) =>
            cm[1]
              .replace(/<br\s*\/?>/gi, "\n")
              .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
              .replace(/<[^>]+>/g, "")
              .replace(/[ \t]+/g, " ")
              .replace(/\n[ \t]+/g, "\n")
              .replace(/\n{2,}/g, "\n")
              .trim()
          )
        );
        if (rows.length === 0) return "";
        const header = `| ${rows[0].join(" | ")} |`;
        const sep = `| ${rows[0].map(() => "---").join(" | ")} |`;
        const body = rows.slice(1).map((r) => `| ${r.join(" | ")} |`);
        return `\n${[header, sep, ...body].join("\n")}\n`;
      })
      .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, "\n```\n$1\n```\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "\n- $1")
      .replace(/<\/(p|div|h[1-6])>/gi, "\n\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/\n{3,}/g, "\n\n");
    text = sanitizeText(htmlText);
  } else if (ext === ".pdf") {
    // Minimal pure-JS DOMMatrix / Path2D / ImageData polyfills for serverless Node runtimes
    // where @napi-rs/canvas is unavailable (required by pdfjs-dist / pdf-parse v2 text extraction).
    const g = globalThis as unknown as Record<string, unknown>;
    if (typeof g.DOMMatrix === "undefined") {
      class MinimalDOMMatrix {
        a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
        is2D = true;
        constructor(init?: number[] | string) {
          if (Array.isArray(init) && init.length >= 6) {
            [this.a, this.b, this.c, this.d, this.e, this.f] = init;
          }
        }
        multiply(o: MinimalDOMMatrix) {
          return new MinimalDOMMatrix([
            this.a * o.a + this.c * o.b,
            this.b * o.a + this.d * o.b,
            this.a * o.c + this.c * o.d,
            this.b * o.c + this.d * o.d,
            this.a * o.e + this.c * o.f + this.e,
            this.b * o.e + this.d * o.f + this.f,
          ]);
        }
        inverse() {
          const det = this.a * this.d - this.b * this.c || 1;
          return new MinimalDOMMatrix([
            this.d / det, -this.b / det, -this.c / det, this.a / det,
            (this.c * this.f - this.d * this.e) / det,
            (this.b * this.e - this.a * this.f) / det,
          ]);
        }
        translate(tx = 0, ty = 0) {
          return this.multiply(new MinimalDOMMatrix([1, 0, 0, 1, tx, ty]));
        }
        scale(sx = 1, sy = sx) {
          return this.multiply(new MinimalDOMMatrix([sx, 0, 0, sy, 0, 0]));
        }
        transformPoint(pt: { x?: number; y?: number }) {
          const x = pt?.x ?? 0;
          const y = pt?.y ?? 0;
          return { x: this.a * x + this.c * y + this.e, y: this.b * x + this.d * y + this.f, z: 0, w: 1 };
        }
        clone() {
          return new MinimalDOMMatrix([this.a, this.b, this.c, this.d, this.e, this.f]);
        }
      }
      g.DOMMatrix = MinimalDOMMatrix;
    }
    if (typeof g.Path2D === "undefined") {
      g.Path2D = class MinimalPath2D {};
    }
    if (typeof g.ImageData === "undefined") {
      g.ImageData = class MinimalImageData {
        data: Uint8ClampedArray;
        width: number;
        height: number;
        constructor(w: number, h: number) {
          this.width = w;
          this.height = h;
          this.data = new Uint8ClampedArray(w * h * 4);
        }
      };
    }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "examforge-pdf-"));
    const tmpPdf = path.join(tmpDir, "upload.pdf");
    const extractedImageUrls: string[] = [];
    try {
      await fs.writeFile(tmpPdf, buffer);
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const pdfMod = require("pdf-parse");
        if (typeof pdfMod === "function") {
          const parsed = await pdfMod(buffer);
          text = sanitizeText(parsed.text || "");
        } else if (pdfMod?.PDFParse) {
          const parser = new pdfMod.PDFParse({ data: buffer, disableFontFace: true, useSystemFonts: true });
          try {
            const parsed = await parser.getText();
            text = sanitizeText(parsed?.text || "");
          } finally {
            await parser.destroy().catch(() => {});
          }
        }
      } catch (pdfErr) {
        const msg = pdfErr instanceof Error ? pdfErr.message : String(pdfErr);
        console.warn("[question-parser] pdf-parse failed:", msg);
        if (/password|encrypted/i.test(msg)) {
          return {
            questions: [],
            aiUsed: false,
            error: "This PDF is password-protected or encrypted. Remove the password and re-upload.",
          };
        }
        if (/invalid pdf structure|bad xref|missing pdf/i.test(msg)) {
          return {
            questions: [],
            aiUsed: false,
            error: "This PDF appears corrupted or unreadable. Please re-export a valid PDF and try again.",
          };
        }
        // Serverless pure-JS fallback via pdfjs-dist legacy build
        try {
          const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs" as string);
          const loadingTask = pdfjs.getDocument({
            data: new Uint8Array(buffer),
            useWorkerFetch: false,
            isEvalSupported: false,
            disableFontFace: true,
          });
          const doc = await loadingTask.promise;
          const parts: string[] = [];
          for (let p = 1; p <= doc.numPages; p++) {
            const page = await doc.getPage(p);
            const content = await page.getTextContent();
            let lastY: number | null = null;
            const lines: string[] = [];
            for (const it of content.items as { str?: string; hasEOL?: boolean; transform?: number[] }[]) {
              const s = it.str ?? "";
              const y = Array.isArray(it.transform) ? Math.round(it.transform[5]) : null;
              if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
                lines.push("\n");
              }
              lines.push(s);
              if (it.hasEOL) {
                lines.push("\n");
                lastY = null;
              } else {
                if (s.trim().length > 0 && y !== null) lastY = y;
              }
            }
            parts.push(lines.join(""));
          }
          text = sanitizeText(parts.join("\n\n"));
          await doc.destroy().catch(() => {});
        } catch (pdfjsErr) {
          console.warn("[question-parser] pdfjs-dist fallback failed:", pdfjsErr instanceof Error ? pdfjsErr.message : String(pdfjsErr));
        }
        // Local poppler fallback (when installed)
        if (text.trim().length < 20) {
          const { stdout } = await execFileAsync("pdftotext", [tmpPdf, "-"], { timeout: 10000 }).catch(() => ({ stdout: "" }));
          text = sanitizeText(stdout || "");
        }
      }
      if (text.trim().length < 20) {
        const { stdout } = await execFileAsync("pdftotext", [tmpPdf, "-"], { timeout: 10000 }).catch(() => ({ stdout: "" }));
        if (stdout && stdout.trim().length > text.trim().length) {
          text = sanitizeText(stdout);
        }
      }
      await execFileAsync("pdfimages", ["-png", tmpPdf, path.join(tmpDir, "img")], { timeout: 10000 }).catch(() => {});
      const files = (await fs.readdir(tmpDir)).filter((f) => /^img-\d+\.png$/.test(f)).sort();
      for (const f of files) {
        const imageBuffer = await fs.readFile(path.join(tmpDir, f));
        extractedImageUrls.push(`data:image/png;base64,${imageBuffer.toString("base64")}`);
      }

      if (text.trim().length < 20) {
        // Scanned / image-only PDF fallback: preserve rendered pages as images for teacher review
        await execFileAsync("pdftoppm", ["-png", "-r", "150", tmpPdf, path.join(tmpDir, "page")], { timeout: 15000 }).catch(() => {});
        const pageFiles = (await fs.readdir(tmpDir)).filter((f) => /^page-\d+\.png$/.test(f)).sort();
        const pageUrls: string[] = [];
        for (const pf of pageFiles) {
          const imageBuffer = await fs.readFile(path.join(tmpDir, pf));
          pageUrls.push(`data:image/png;base64,${imageBuffer.toString("base64")}`);
        }
        const urlsToUse = pageUrls.length > 0 ? pageUrls : extractedImageUrls;
        if (urlsToUse.length === 0) {
          return {
            questions: [],
            aiUsed: false,
            error: "OCR required: PDF contains no selectable text or extractable images.",
          };
        }
        const scannedQuestions: ParsedQuestion[] = urlsToUse.map((url, idx) => {
          const stmt = `Scanned PDF Page ${idx + 1}\n\n![Scanned Page ${idx + 1}](${url})`;
          return {
            tempId: `scanned-${idx + 1}`,
            number: idx + 1,
            title: `Scanned PDF Question ${idx + 1}`,
            type: "SHORT_ANSWER",
            subject: "General",
            topic: "General",
            difficulty: "Medium",
            marks: 10,
            statement: stmt,
            allowedLanguages: ["python", "java", "c", "cpp", "javascript"],
            testCases: [],
            mcqOptions: [],
            contentBlocks: buildContentBlocksFromQuestion({ statement: stmt }),
            approved: true,
            warnings: ["Scanned or low-text PDF page preserved as image; please review and enter question text/answer."],
          };
        });
        return { questions: scannedQuestions, aiUsed: false };
      }

      if (extractedImageUrls.length > 0) {
        const imgMd = extractedImageUrls.map((u, idx) => `![Extracted Image ${idx + 1}](${u})`).join("\n");
        text = `${text}\n\n${imgMd}`;
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  } else {
    text = sanitizeText(buffer.toString("utf8"));
  }

  const questions = parseStructuredTextQuestions(text).map((q) => ({
    ...q,
    contentBlocks: buildContentBlocksFromQuestion(q),
  }));
  return { questions, aiUsed: false };
}

export function build12QuestionExampleText(): string {
  const codingHidden = `Hidden Test Cases:
Input:
10 20
Expected Output:
30

Input:
-5 8
Expected Output:
3

Input:
0 0
Expected Output:
0

Input:
100 250
Expected Output:
350

Input:
-10 -20
Expected Output:
-30`;

  const blocks: string[] = [];
  for (let i = 1; i <= 4; i++) {
    blocks.push(`QUESTION ${i}

Title: Coding Problem ${i} - Sum Pair
Type: CODING
Subject: Programming
Topic: Basics
Difficulty: EASY
Marks: 10
Language: Python

Description:
Write a program to read two integers and print their sum (variant ${i}).

Input:
Two space-separated integers.

Output:
Single integer sum.

Sample Test Cases:
Input:
2 3
Expected Output:
5

${codingHidden}`);
  }

  for (let i = 5; i <= 8; i++) {
    blocks.push(`QUESTION ${i}

Title: SQL Query ${i} - High Scorers
Type: SQL
Subject: Database Management Systems
Topic: SELECT
Difficulty: EASY
Marks: 5
Dialect: PostgreSQL

Schema:
CREATE TABLE students (
    id INT,
    name VARCHAR(100),
    marks INT
);

Initial Data:
INSERT INTO students VALUES (1, 'Arun', 80), (2, 'Bala', 90), (3, 'Charan', 70);

Description:
Write a query to display the names of students who scored more than 75 (variant ${i}).

Expected Output:
Arun
Bala`);
  }

  for (let i = 9; i <= 12; i++) {
    blocks.push(`QUESTION ${i}

Title: Python Basics MCQ ${i}
Type: MCQ
Subject: Programming
Topic: Basics
Difficulty: EASY
Marks: 2

Question:
Which keyword is used to define a function in Python (Q${i})?

Options:
A. function
B. def
C. fun
D. define

Correct Answer:
B

Explanation:
The def keyword defines a function in Python.`);
  }

  return blocks.join("\n\n---\n\n");
}
