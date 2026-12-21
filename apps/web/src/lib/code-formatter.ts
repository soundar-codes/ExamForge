import type { SupportedLanguage } from "@exam/shared";

function formatBraceLanguage(code: string, indentSize = 4): string {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let indent = 0;
  let inBlockComment = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }

    if (inBlockComment) {
      out.push(`${" ".repeat(indent * indentSize)}${trimmed}`);
      if (trimmed.includes("*/")) inBlockComment = false;
      continue;
    }

    if (trimmed.startsWith("/*") && !trimmed.includes("*/")) {
      out.push(`${" ".repeat(indent * indentSize)}${trimmed}`);
      inBlockComment = true;
      continue;
    }

    // Preprocessor directives in C/C++ stay at column 0
    if (trimmed.startsWith("#")) {
      out.push(trimmed);
      continue;
    }

    // Decrease indent before closing brace
    const leadingClosers = trimmed.match(/^}+/)?.[0].length ?? 0;
    const effectiveIndent = Math.max(0, indent - leadingClosers);
    out.push(`${" ".repeat(effectiveIndent * indentSize)}${trimmed}`);

    // Update indent for next lines (ignore braces inside strings/line comments)
    let stripped = trimmed
      .replace(/\/\/.*$/, "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, "''");

    const opens = (stripped.match(/\{/g) || []).length;
    const closes = (stripped.match(/\}/g) || []).length;
    indent = Math.max(0, indent + opens - closes);
  }

  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

function formatPython(code: string): string {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const rawLine of lines) {
    const expanded = rawLine.replace(/\t/g, "    ").replace(/[ \t]+$/g, "");
    if (!expanded.trim()) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    out.push(expanded);
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

function formatSql(code: string): string {
  const keywords = [
    "SELECT",
    "FROM",
    "WHERE",
    "INNER JOIN",
    "LEFT JOIN",
    "RIGHT JOIN",
    "FULL JOIN",
    "JOIN",
    "ON",
    "GROUP BY",
    "ORDER BY",
    "HAVING",
    "LIMIT",
    "OFFSET",
    "INSERT INTO",
    "VALUES",
    "UPDATE",
    "SET",
    "DELETE FROM",
    "UNION ALL",
    "UNION",
    "AND",
    "OR",
    "AS",
    "DISTINCT",
    "COUNT",
    "SUM",
    "AVG",
    "MIN",
    "MAX",
    "DESC",
    "ASC",
  ];
  let formatted = code.replace(/\r\n/g, "\n").trim();
  for (const kw of keywords) {
    const re = new RegExp(`\\b${kw.replace(/\s+/g, "\\s+")}\\b`, "gi");
    formatted = formatted.replace(re, kw);
  }
  // Put major clauses on their own lines if written as a single line
  const clauseBreaks = [
    "FROM",
    "WHERE",
    "INNER JOIN",
    "LEFT JOIN",
    "RIGHT JOIN",
    "FULL JOIN",
    "JOIN",
    "GROUP BY",
    "HAVING",
    "ORDER BY",
    "LIMIT",
  ];
  for (const cl of clauseBreaks) {
    const re = new RegExp(`\\s+(${cl})\\b`, "g");
    formatted = formatted.replace(re, `\n$1`);
  }
  return formatted + "\n";
}

export function formatSourceCode(code: string, language: SupportedLanguage | string): string {
  if (!code || !code.trim()) return code;
  if (language === "python") return formatPython(code);
  if (language === "sql") return formatSql(code);
  if (language === "javascript") return formatBraceLanguage(code, 2);
  return formatBraceLanguage(code, 4);
}
