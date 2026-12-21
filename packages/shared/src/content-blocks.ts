export type ContentBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered?: boolean; items: string[] }
  | { type: "image"; url: string; alt?: string; caption?: string; page?: number }
  | { type: "code"; language?: string; code: string; title?: string }
  | { type: "table"; headers: string[]; rows: string[][]; caption?: string }
  | { type: "math"; latex: string; display?: boolean }
  | { type: "io_example"; input: string; output: string; explanation?: string }
  | { type: "constraints"; items: string[] };

export interface ParsedSqlTable {
  tableName: string;
  headers: string[];
  rows: string[][];
}

/**
 * Extracts structured sample tables from CREATE TABLE + INSERT INTO SQL scripts
 * without executing arbitrary statements.
 */
export function parseSqlTablesFromScript(schemaSql?: string | null, seedSql?: string | null): ParsedSqlTable[] {
  const combined = [schemaSql || "", seedSql || ""].filter(Boolean).join("\n");
  if (!combined.trim()) return [];

  const columnsByTable = new Map<string, string[]>();
  const createRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?(\w+)[`"\]]?\s*\(([\s\S]*?)\)\s*;/gi;
  let cm: RegExpExecArray | null;
  while ((cm = createRe.exec(combined)) !== null) {
    const tableName = cm[1];
    const body = cm[2];
    const cols: string[] = [];
    for (const rawLine of body.split(/,(?![^()]*\))/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(line)) continue;
      const colMatch = line.match(/^[`"[]?(\w+)[`"\]]?\s+/);
      if (colMatch) cols.push(colMatch[1]);
    }
    if (cols.length > 0) columnsByTable.set(tableName.toLowerCase(), cols);
  }

  const rowsByTable = new Map<string, { tableName: string; headers: string[]; rows: string[][] }>();
  const insertRe =
    /INSERT\s+INTO\s+[`"[]?(\w+)[`"\]]?\s*(?:\(([^)]+)\))?\s*VALUES\s*([\s\S]*?)\s*;/gi;
  let im: RegExpExecArray | null;
  while ((im = insertRe.exec(combined)) !== null) {
    const rawTableName = im[1];
    const key = rawTableName.toLowerCase();
    const explicitCols = im[2]
      ? im[2].split(",").map((s) => s.trim().replace(/^[`"[]|[`"\]]$/g, ""))
      : null;
    const headers = explicitCols || columnsByTable.get(key) || [];
    const valuesBlock = im[3];

    const tupleMatches = Array.from(valuesBlock.matchAll(/\(([^)]+)\)/g));
    const parsedRows = tupleMatches.map((tm) =>
      tm[1].split(/,(?=(?:[^']*'[^']*')*[^']*$)/).map((cell) => {
        const t = cell.trim();
        if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
          return t.slice(1, -1);
        }
        return t;
      })
    );

    if (parsedRows.length > 0) {
      const existing = rowsByTable.get(key);
      const effectiveHeaders =
        headers.length > 0
          ? headers
          : parsedRows[0].map((_, idx) => `col_${idx + 1}`);
      if (existing) {
        existing.rows.push(...parsedRows);
      } else {
        rowsByTable.set(key, {
          tableName: rawTableName,
          headers: effectiveHeaders,
          rows: parsedRows,
        });
      }
    }
  }

  return Array.from(rowsByTable.values());
}

/**
 * Builds rich ContentBlock[] from plain/markdown/SQL question text for universal rendering.
 */
const INLINE_SECTION_RE =
  /^(?:\*\*)?(Input Format|Output Format|Constraints|Explanation|Sample Test Cases|Sample Input|Sample Output|Note|Follow[- ]?up)(?:\*\*)?\s*:\s*(.*)$/i;

export function buildContentBlocksFromQuestion(q: {
  statement: string;
  constraints?: string | null;
  ioFormat?: string | null;
  sqlSchema?: string | null;
  sqlSeedData?: string | null;
  contentBlocks?: unknown;
}): ContentBlock[] {
  if (Array.isArray(q.contentBlocks) && q.contentBlocks.length > 0) {
    const existing = [...(q.contentBlocks as ContentBlock[])];
    const hasHeading = (re: RegExp) =>
      existing.some((b) => b.type === "heading" && re.test(b.text));
    const hasConstraints = existing.some((b) => b.type === "constraints");
    if (q.ioFormat && q.ioFormat.trim() && !hasHeading(/input\s*(format)?|output\s*(format)?/i)) {
      const rawIo = q.ioFormat.replace(/\r\n/g, "\n").trim();
      const inMatch = rawIo.match(/(?:^|\n)Input(?:\s+Format)?:\s*\n?([\s\S]*?)(?=(?:\n\s*Output(?:\s+Format)?:|$))/i);
      const outMatch = rawIo.match(/(?:^|\n)Output(?:\s+Format)?:\s*\n?([\s\S]*)$/i);
      if (inMatch || outMatch) {
        if (inMatch?.[1]?.trim()) {
          existing.push({ type: "heading", text: "Input Format" });
          existing.push({ type: "paragraph", text: inMatch[1].trim() });
        }
        if (outMatch?.[1]?.trim()) {
          existing.push({ type: "heading", text: "Output Format" });
          existing.push({ type: "paragraph", text: outMatch[1].trim() });
        }
      } else {
        existing.push({ type: "heading", text: "Input / Output Format" });
        existing.push({ type: "paragraph", text: rawIo });
      }
    }
    if (q.constraints && q.constraints.trim() && !hasConstraints) {
      const items = q.constraints
        .replace(/\r\n/g, "\n")
        .split(/\n|•/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0) existing.push({ type: "constraints", items });
    }
    return existing;
  }

  const blocks: ContentBlock[] = [];
  const lines = (q.statement || "").replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block ```lang
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim() || undefined;
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", language: lang, code: codeLines.join("\n") });
      continue;
    }

    // Display math $$...$$
    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        blocks.push({ type: "math", latex: trimmed.slice(2, -2).trim(), display: true });
        i++;
        continue;
      }
      i++;
      const mathLines: string[] = [];
      while (i < lines.length && !lines[i].trim().endsWith("$$")) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        mathLines.push(lines[i].replace(/\$\$$/, ""));
        i++;
      }
      blocks.push({ type: "math", latex: mathLines.join("\n").trim(), display: true });
      continue;
    }

    // Markdown image ![alt](url)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      blocks.push({ type: "image", alt: imgMatch[1] || "Question image", url: imgMatch[2].trim() });
      i++;
      continue;
    }

    // Markdown heading
    const headMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (headMatch) {
      blocks.push({ type: "heading", text: headMatch[1].trim() });
      i++;
      continue;
    }

    // Standalone section headers like "Input Format:", "Output Format:", "Constraints:", "Explanation:", "Sample Test Cases:"
    const inlineSectionMatch = trimmed.match(INLINE_SECTION_RE);
    if (inlineSectionMatch) {
      blocks.push({ type: "heading", text: inlineSectionMatch[1].trim() });
      if (inlineSectionMatch[2]?.trim()) {
        blocks.push({ type: "paragraph", text: inlineSectionMatch[2].trim() });
      }
      i++;
      continue;
    }

    // Markdown pipe table
    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|?[\s:-]+\|/.test(lines[i + 1].trim())) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Bullet/numbered list
    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const items: string[] = [];
      while (
        i < lines.length &&
        (ordered ? /^\d+\.\s+/.test(lines[i].trim()) : /^[-*]\s+/.test(lines[i].trim()))
      ) {
        items.push(lines[i].trim().replace(ordered ? /^\d+\.\s+/ : /^[-*]\s+/, ""));
        i++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph (collect contiguous non-special lines)
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("$$") &&
      !lines[i].trim().startsWith("|") &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !INLINE_SECTION_RE.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^!\[/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: "paragraph", text: paraLines.join("\n") });
  }

  if (q.ioFormat && q.ioFormat.trim()) {
    const rawIo = q.ioFormat.replace(/\r\n/g, "\n").trim();
    const inMatch = rawIo.match(/(?:^|\n|\s)Input(?:\s+Format)?:\s*\n?([\s\S]*?)(?=(?:(?:\n|\s)\s*Output(?:\s+Format)?:|$))/i);
    const outMatch = rawIo.match(/(?:^|\n|\s)Output(?:\s+Format)?:\s*\n?([\s\S]*)$/i);
    if (inMatch || outMatch) {
      if (inMatch?.[1]?.trim()) {
        blocks.push({ type: "heading", text: "Input Format" });
        blocks.push({ type: "paragraph", text: inMatch[1].trim() });
      }
      if (outMatch?.[1]?.trim()) {
        blocks.push({ type: "heading", text: "Output Format" });
        blocks.push({ type: "paragraph", text: outMatch[1].trim() });
      }
    } else {
      blocks.push({ type: "heading", text: "Input / Output Format" });
      blocks.push({ type: "paragraph", text: rawIo });
    }
  }

  if (q.constraints && q.constraints.trim()) {
    const rawConstraints = q.constraints.replace(/\r\n/g, "\n").trim();
    const linesList = rawConstraints.includes("\n")
      ? rawConstraints.split("\n")
      : rawConstraints.split(/\s*[•;]\s*/);
    blocks.push({
      type: "constraints",
      items: linesList
        .map((s) => s.replace(/^[-*•]\s*/, "").trim())
        .filter(Boolean),
    });
  }

  if (q.sqlSchema && q.sqlSchema.trim()) {
    blocks.push({ type: "code", language: "sql", title: "SQL Schema", code: q.sqlSchema.trim() });
  }
  if (q.sqlSeedData && q.sqlSeedData.trim()) {
    blocks.push({ type: "code", language: "sql", title: "Sample Seed Data", code: q.sqlSeedData.trim() });
  }
  const sqlTables = parseSqlTablesFromScript(q.sqlSchema, q.sqlSeedData);
  for (const tbl of sqlTables) {
    blocks.push({
      type: "table",
      caption: `Table: ${tbl.tableName}`,
      headers: tbl.headers,
      rows: tbl.rows,
    });
  }

  return blocks;
}
