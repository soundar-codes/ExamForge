import {
  normalizeQuestion,
  normalizeLineEndings,
  type NormalizedQuestion,
  type TestCaseItem,
} from "@exam/question-schema";

export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
}

export interface PdfExtractionResult {
  fileName: string;
  totalPages: number;
  isScannedLikely: boolean;
  warnings: string[];
  questions: NormalizedQuestion[];
  durationMs: number;
}

/**
 * Strips common prompt-injection or embedded script patterns from untrusted PDF text
 * without altering genuine coding question statements.
 */
export function sanitizeUntrustedPdfText(raw: string): string {
  return (raw ?? "")
    .replace(/\u0000/g, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "[REMOVED_SCRIPT]")
    .replace(/javascript:/gi, "blocked-js:")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function stripHeadersFooters(text: string): string {
  const lines = text.split("\n");
  const filtered = lines.filter((line) => {
    const t = line.trim();
    if (!t) return true;
    if (/^page\s+\d+(\s+of\s+\d+)?$/i.test(t)) return false;
    if (/^\d+\s*\/\s*\d+$/.test(t)) return false;
    if (/^confidential\s*[-–—]?\s*internal\s*exam/i.test(t)) return false;
    return true;
  });
  return filtered.join("\n");
}

export async function parsePdfBufferToPages(
  buffer: Buffer,
  fileName = "question-paper.pdf"
): Promise<{ pages: ExtractedPdfPage[]; totalPages: number; warnings: string[] }> {
  if (!buffer || buffer.length === 0) {
    throw new Error("Empty PDF file.");
  }
  if (buffer.length > MAX_PDF_BYTES) {
    throw new Error(`PDF exceeds maximum allowed size (${MAX_PDF_BYTES / (1024 * 1024)} MB).`);
  }
  const header = buffer.subarray(0, 5).toString("ascii");
  if (header !== "%PDF-") {
    throw new Error("Invalid PDF signature: file does not start with %PDF-.");
  }

  const warnings: string[] = [];
  // pdf-parse v2 exports PDFParse class; fallback to default function if v1
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfParseMod = require("pdf-parse");
  let fullText = "";
  let totalPages = 1;

  if (typeof pdfParseMod?.PDFParse === "function") {
    const parser = new pdfParseMod.PDFParse({ data: new Uint8Array(buffer) });
    try {
      const info = await parser.getInfo().catch(() => ({ total: 1 }));
      totalPages = Math.max(1, Number(info?.total) || 1);
      const textRes = await parser.getText();
      fullText = String(textRes?.text || "");
    } finally {
      if (typeof parser.destroy === "function") {
        await parser.destroy().catch(() => {});
      }
    }
  } else if (typeof pdfParseMod === "function") {
    const res = await pdfParseMod(buffer);
    fullText = String(res?.text || "");
    totalPages = Math.max(1, Number(res?.numpages) || 1);
  } else {
    throw new Error("Unsupported pdf-parse runtime export.");
  }

  const cleaned = stripHeadersFooters(sanitizeUntrustedPdfText(fullText));
  if (cleaned.trim().length < 20) {
    warnings.push(
      "Very little selectable text was extracted. This PDF may be scanned/image-based; use browser OCR (Tesseract.js) or manual entry."
    );
  }

  // Split by form feed (\f) if present, otherwise distribute evenly or single page
  const rawPages = cleaned.includes("\f")
    ? cleaned.split("\f").map((p) => p.trim())
    : [cleaned.trim()];

  const pages: ExtractedPdfPage[] = rawPages.map((txt, idx) => ({
    pageNumber: idx + 1,
    text: txt,
  }));

  return { pages, totalPages: Math.max(totalPages, pages.length), warnings };
}

function extractSection(block: string, sectionNames: string[], allStopNames: string[]): string {
  const startRe = new RegExp(
    `(?:^|\\n)\\s*(?:\\*\\*)?(?:${sectionNames.join("|")})(?:\\*\\*)?\\s*[:\\-]\\s*([\\s\\S]*?)(?=(?:\\n\\s*(?:\\*\\*)?(?:${allStopNames.join("|")})(?:\\*\\*)?\\s*[:\\-])|$)`,
    "i"
  );
  const m = block.match(startRe);
  return m ? normalizeLineEndings(m[1].trim()) : "";
}

function extractSampleCasesFromBlock(block: string): TestCaseItem[] {
  const cases: TestCaseItem[] = [];
  const norm = normalizeLineEndings(block);

  // Pattern A: Sample Input [1]: ... Sample Output [1]: ... (optional Explanation:)
  const pairRe =
    /(?:Sample\s+Input|Example\s+Input|Input)\s*(?:\d+)?\s*[:\-]?\s*\n([\s\S]*?)\n\s*(?:Sample\s+Output|Example\s+Output|Output)\s*(?:\d+)?\s*[:\-]?\s*\n([\s\S]*?)(?=(?:\n\s*(?:Sample\s+Input|Example\s+Input|Example\s+\d+|Explanation|Constraints|Marks|Difficulty|Question\s+\d+|Problem\s+\d+)|$))/gi;

  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = pairRe.exec(norm)) !== null) {
    const inp = normalizeLineEndings(m[1].trim());
    const out = normalizeLineEndings(m[2].trim());
    if (inp.length > 0 || out.length > 0) {
      cases.push({
        id: `sample-${idx + 1}`,
        input: inp,
        expectedOutput: out,
        explanation: "",
        isSample: true,
        isHidden: false,
        weight: 0,
        category: "sample",
        origin: "SOURCE_PDF",
        verified: out.length > 0,
      });
      idx++;
    }
  }
  return cases;
}

export function extractQuestionsFromPages(
  pages: ExtractedPdfPage[],
  fileName = "question-paper.pdf"
): PdfExtractionResult {
  const startMs = Date.now();
  const warnings: string[] = [];

  // Combine pages while tracking page markers
  const combined = pages
    .map((p) => `[[PAGE:${p.pageNumber}]]\n${sanitizeUntrustedPdfText(p.text)}`)
    .join("\n\n");

  const splitRe =
    /(?:^|\n)(?=(?:Question|Problem|Q)\s*#?\s*\d+\s*[:.\-)]|\d+\.\s+[A-Z][^\n]{3,})/g;
  const rawChunks = combined
    .split(splitRe)
    .map((c) => c.trim())
    .filter((c) => c.replace(/\[\[PAGE:\d+\]\]/g, "").trim().length > 15);

  const chunks = rawChunks.length > 0 ? rawChunks : [combined];
  const allStopHeaders = [
    "Input\\s+Format",
    "Output\\s+Format",
    "Constraints",
    "Sample\\s+Input",
    "Sample\\s+Output",
    "Example\\s+Input",
    "Example\\s+Output",
    "Explanation",
    "Marks",
    "Difficulty",
    "Time\\s+Limit",
    "Memory\\s+Limit",
  ];

  const questions: NormalizedQuestion[] = chunks.map((chunk, idx) => {
    const pageMatches = Array.from(chunk.matchAll(/\[\[PAGE:(\d+)\]\]/g)).map((m) =>
      Number(m[1])
    );
    const sourcePages = pageMatches.length > 0 ? Array.from(new Set(pageMatches)) : [1];
    const cleanChunk = chunk.replace(/\[\[PAGE:\d+\]\]\n?/g, "").trim();
    const lines = cleanChunk.split("\n");
    const firstLine = (lines[0] || `Question ${idx + 1}`)
      .replace(/^(?:Question|Problem|Q)\s*#?\s*\d+\s*[:.\-)]\s*/i, "")
      .replace(/^\d+\.\s+/, "")
      .trim();

    const title = firstLine.slice(0, 140) || `Question ${idx + 1}`;
    const bodyWithoutTitle = lines.slice(1).join("\n").trim() || cleanChunk;

    const inputFormat = extractSection(bodyWithoutTitle, ["Input\\s+Format"], allStopHeaders);
    const outputFormat = extractSection(bodyWithoutTitle, ["Output\\s+Format"], allStopHeaders);
    const constraints = extractSection(bodyWithoutTitle, ["Constraints"], allStopHeaders);
    const sampleTestCases = extractSampleCasesFromBlock(bodyWithoutTitle);

    const marksMatch = cleanChunk.match(/\bMarks?\s*[:\-]?\s*(\d+)\b/i);
    const marks = marksMatch ? Math.max(1, Number(marksMatch[1])) : 10;

    const diffMatch = cleanChunk.match(/\bDifficulty\s*[:\-]?\s*(Easy|Medium|Hard)\b/i);
    const difficulty = (diffMatch
      ? diffMatch[1].charAt(0).toUpperCase() + diffMatch[1].slice(1).toLowerCase()
      : "Medium") as "Easy" | "Medium" | "Hard";

    // Description is everything before the first major section header
    const descStopRe = new RegExp(
      `\\n\\s*(?:\\*\\*)?(?:Input\\s+Format|Output\\s+Format|Constraints|Sample\\s+Input|Example\\s+Input)(?:\\*\\*)?\\s*[:\\-]`,
      "i"
    );
    const descPart = bodyWithoutTitle.split(descStopRe)[0]?.trim() || bodyWithoutTitle;

    let confidence = 0.4;
    if (title.length >= 4) confidence += 0.15;
    if (descPart.length >= 25) confidence += 0.15;
    if (inputFormat) confidence += 0.1;
    if (outputFormat) confidence += 0.1;
    if (constraints) confidence += 0.05;
    if (sampleTestCases.length > 0) confidence += 0.05;

    return normalizeQuestion({
      questionId: `q-${idx + 1}`,
      questionNumber: idx + 1,
      title,
      description: descPart,
      inputFormat,
      outputFormat,
      constraints,
      sampleTestCases,
      hiddenTestCases: [],
      difficulty,
      marks,
      sourcePages,
      rawExtractedText: cleanChunk,
      extractionConfidence: Number(Math.min(1, confidence).toFixed(2)),
    });
  });

  const isScannedLikely = pages.every((p) => p.text.trim().length < 20);
  if (isScannedLikely) {
    warnings.push("Document appears to be scanned/image-only; OCR or manual review is required.");
  }

  return {
    fileName,
    totalPages: pages.length,
    isScannedLikely,
    warnings,
    questions,
    durationMs: Date.now() - startMs,
  };
}

export async function extractQuestionsFromPdfBuffer(
  buffer: Buffer,
  fileName = "question-paper.pdf"
): Promise<PdfExtractionResult> {
  const { pages, warnings } = await parsePdfBufferToPages(buffer, fileName);
  const res = extractQuestionsFromPages(pages, fileName);
  return {
    ...res,
    warnings: [...warnings, ...res.warnings],
  };
}
