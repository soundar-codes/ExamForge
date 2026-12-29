import JSZip from "jszip";
import { normalizeTestCaseText } from "@exam/shared";
import { validateParsedQuestion, type ParsedQuestion, type ParsedTestCase, type ParsedMcqOption } from "./question-parser";

const MAX_ZIP_BYTES = 15 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
const MAX_FILES = 500;
const BLOCKED_EXTENSIONS = [".sh", ".exe", ".bat", ".cmd", ".ps1", ".jar", ".bin", ".dll", ".so"];

export interface ParsedExamManifest {
  title: string;
  subject: string;
  description: string;
  instructions: string;
  examType: string;
  durationMinutes: number;
  passPercentage: number;
  maxViolations: number;
  requireCamera: boolean;
}

export interface ParsedZipExamResult {
  exam: ParsedExamManifest;
  questions: ParsedQuestion[];
  warnings: string[];
  error?: string;
}

function sanitizeText(raw: string): string {
  return raw.replace(/\u0000/g, "").replace(/\r\n/g, "\n").trim();
}

function isSafeZipPath(p: string): boolean {
  if (!p || p.startsWith("/") || p.startsWith("\\")) return false;
  if (p.includes("..")) return false;
  const lower = p.toLowerCase();
  return !BLOCKED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function normalizeQuestionType(raw: unknown, hasMcq: boolean, hasSql: boolean): ParsedQuestion["type"] {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "SQL") return "SQL";
  if (s === "MCQ" || s === "MCQ_SINGLE") return "MCQ_SINGLE";
  if (s === "MCQ_MULTI") return "MCQ_MULTI";
  if (s === "SHORT_ANSWER") return "SHORT_ANSWER";
  if (hasSql) return "SQL";
  if (hasMcq) return "MCQ_SINGLE";
  return "CODING";
}

function normalizeDiff(raw: unknown): "Easy" | "Medium" | "Hard" {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "easy") return "Easy";
  if (s === "hard") return "Hard";
  return "Medium";
}

async function readFolderTestCases(
  zip: JSZip,
  qId: string,
  kind: "sample" | "hidden"
): Promise<ParsedTestCase[]> {
  const prefix = `testcases/${qId}/${kind}/`;
  const inFiles = Object.keys(zip.files)
    .filter((k) => k.startsWith(prefix) && k.endsWith(".in") && !zip.files[k].dir)
    .sort();

  const out: ParsedTestCase[] = [];
  for (const inPath of inFiles) {
    const outPath = inPath.replace(/\.in$/, ".out");
    const outEntry = zip.files[outPath];
    if (!outEntry) continue;
    const input = normalizeTestCaseText(await zip.files[inPath].async("string"));
    const expectedOutput = normalizeTestCaseText(await outEntry.async("string"));
    out.push({
      input,
      expectedOutput,
      isSample: kind === "sample",
      isHidden: kind === "hidden",
      weight: kind === "sample" ? 1 : 2,
      groupName: kind,
    });
  }
  return out;
}

export async function parseExamZip(buffer: Buffer): Promise<ParsedZipExamResult> {
  const emptyExam: ParsedExamManifest = {
    title: "Imported ZIP Assessment",
    subject: "Computer Science",
    description: "",
    instructions: "Follow all exam rules.",
    examType: "Weekly Quiz",
    durationMinutes: 60,
    passPercentage: 40,
    maxViolations: 5,
    requireCamera: true,
  };

  if (buffer.length > MAX_ZIP_BYTES) {
    return { exam: emptyExam, questions: [], warnings: [], error: "ZIP exceeds 15 MB upload limit." };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return { exam: emptyExam, questions: [], warnings: [], error: "Invalid or corrupted ZIP archive." };
  }

  const entries = Object.values(zip.files);
  if (entries.length > MAX_FILES) {
    return { exam: emptyExam, questions: [], warnings: [], error: `ZIP contains too many entries (max ${MAX_FILES}).` };
  }

  let totalUncompressed = 0;
  for (const entry of entries) {
    if (!isSafeZipPath(entry.name)) {
      return { exam: emptyExam, questions: [], warnings: [], error: `Unsafe or disallowed file path in ZIP: ${entry.name}` };
    }
    if (!entry.dir) {
      const content = await entry.async("nodebuffer");
      totalUncompressed += content.length;
      if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
        return { exam: emptyExam, questions: [], warnings: [], error: "ZIP uncompressed content exceeds 40 MB safety limit." };
      }
    }
  }

  const warnings: string[] = [];
  let examMeta: ParsedExamManifest = { ...emptyExam };
  let orderedEntries: { id: string; file: string; order: number }[] = [];

  const manifestEntry = zip.files["manifest.json"];
  if (manifestEntry && !manifestEntry.dir) {
    try {
      const manifestRaw = JSON.parse(await manifestEntry.async("string")) as {
        exam?: Record<string, unknown>;
        questions?: { id?: string; file?: string; order?: number }[];
      };
      if (manifestRaw.exam) {
        examMeta = {
          title: sanitizeText(String(manifestRaw.exam.title || emptyExam.title)),
          subject: sanitizeText(String(manifestRaw.exam.subject || emptyExam.subject)),
          description: sanitizeText(String(manifestRaw.exam.description || "")),
          instructions: sanitizeText(String(manifestRaw.exam.instructions || emptyExam.instructions)),
          examType: sanitizeText(String(manifestRaw.exam.examType || emptyExam.examType)),
          durationMinutes: Math.max(5, Number(manifestRaw.exam.durationMinutes) || 60),
          passPercentage: Math.min(100, Math.max(0, Number(manifestRaw.exam.passPercentage) || 40)),
          maxViolations: Math.max(1, Number(manifestRaw.exam.maxViolations) || 5),
          requireCamera: manifestRaw.exam.requireCamera !== false,
        };
      }
      if (Array.isArray(manifestRaw.questions)) {
        orderedEntries = manifestRaw.questions
          .filter((q) => typeof q.file === "string")
          .map((q, idx) => ({
            id: String(q.id || `Q${String(idx + 1).padStart(3, "0")}`),
            file: String(q.file),
            order: typeof q.order === "number" ? q.order : idx + 1,
          }))
          .sort((a, b) => a.order - b.order);
      }
    } catch {
      return { exam: emptyExam, questions: [], warnings: [], error: "Invalid JSON in manifest.json." };
    }
  }

  if (orderedEntries.length === 0) {
    const qFiles = Object.keys(zip.files)
      .filter((k) => k.startsWith("questions/") && k.endsWith(".json") && !zip.files[k].dir)
      .sort();
    orderedEntries = qFiles.map((file, idx) => ({
      id: file.replace(/^questions\//, "").replace(/\.json$/, ""),
      file,
      order: idx + 1,
    }));
  }

  if (orderedEntries.length === 0) {
    return { exam: examMeta, questions: [], warnings: [], error: "No question JSON files found in ZIP." };
  }

  const questions: ParsedQuestion[] = [];
  for (let i = 0; i < orderedEntries.length; i++) {
    const item = orderedEntries[i];
    const qEntry = zip.files[item.file];
    if (!qEntry || qEntry.dir) {
      warnings.push(`Missing question file referenced in manifest: ${item.file}`);
      continue;
    }

    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(await qEntry.async("string")) as Record<string, unknown>;
    } catch {
      warnings.push(`Invalid JSON in ${item.file}`);
      continue;
    }

    const mcqOptions: ParsedMcqOption[] = Array.isArray(raw.mcqOptions)
      ? (raw.mcqOptions as { label?: unknown; isCorrect?: unknown }[]).map((o) => ({
          label: sanitizeText(String(o.label || "")),
          isCorrect: Boolean(o.isCorrect),
        }))
      : Array.isArray(raw.options)
      ? (raw.options as unknown[]).map((opt, idx) => {
          const label = typeof opt === "string" ? opt : String((opt as { label?: unknown })?.label || "");
          const corr = String(raw.correctAnswer || "").toUpperCase().split(/[\s,]+/);
          return {
            label: sanitizeText(label),
            isCorrect:
              typeof opt === "object" && opt !== null && "isCorrect" in opt
                ? Boolean((opt as { isCorrect?: unknown }).isCorrect)
                : corr.includes(String.fromCharCode(65 + idx)) || corr.includes(label.trim().toUpperCase()),
          };
        })
      : [];

    const qType = normalizeQuestionType(raw.type, mcqOptions.length > 0, Boolean(raw.sqlSchema));

    let testCases: ParsedTestCase[] = [];
    if (Array.isArray(raw.testCases)) {
      testCases = (raw.testCases as Record<string, unknown>[]).map((tc, idx) => {
        const isSample = tc.isSample !== undefined ? Boolean(tc.isSample) : idx === 0;
        const isHidden = tc.isHidden !== undefined ? Boolean(tc.isHidden) : !isSample;
        return {
          input: normalizeTestCaseText(String(tc.input ?? "")),
          expectedOutput: normalizeTestCaseText(String(tc.expectedOutput ?? "")),
          isSample,
          isHidden,
          weight: Number(tc.weight) || (isSample ? 1 : 2),
          groupName: String(tc.groupName || (isSample ? "sample" : "hidden")),
        };
      });
    }

    // Merge folder test cases from testcases/<id>/sample and testcases/<id>/hidden
    const folderSamples = await readFolderTestCases(zip, item.id, "sample");
    const folderHidden = await readFolderTestCases(zip, item.id, "hidden");
    testCases = [...testCases, ...folderSamples, ...folderHidden];

    const q: ParsedQuestion = {
      tempId: `zip-${i + 1}-${item.id}`,
      number: i + 1,
      title: sanitizeText(String(raw.title || `Question ${i + 1}`)),
      type: qType,
      subject: sanitizeText(String(raw.subject || examMeta.subject || "Computer Science")),
      topic: sanitizeText(String(raw.topic || "General")),
      difficulty: normalizeDiff(raw.difficulty),
      marks: Number(raw.marks) || 10,
      statement: sanitizeText(String(raw.statement || raw.description || "")),
      constraints: raw.constraints ? sanitizeText(String(raw.constraints)) : undefined,
      ioFormat: raw.ioFormat ? sanitizeText(String(raw.ioFormat)) : undefined,
      allowedLanguages:
        qType === "SQL"
          ? ["sql"]
          : Array.isArray(raw.allowedLanguages)
          ? (raw.allowedLanguages as string[])
          : ["python", "java", "c", "cpp", "javascript"],
      sqlDialect: raw.sqlDialect ? String(raw.sqlDialect) : qType === "SQL" ? "PostgreSQL" : undefined,
      sqlSchema: raw.sqlSchema ? String(raw.sqlSchema) : undefined,
      sqlSeedData: raw.sqlSeedData ? String(raw.sqlSeedData) : undefined,
      sqlOrderSensitive: Boolean(raw.sqlOrderSensitive),
      testCases,
      mcqOptions,
      approved: true,
      warnings: [],
    };
    q.warnings = validateParsedQuestion(q);
    questions.push(q);
  }

  return { exam: examMeta, questions, warnings };
}
