import initSqlJs from "sql.js";
import { parseCompilerDiagnostics } from "./diagnostics";
import type { ExecutionCaseInput, ExecutionCaseResult, ExecutionResponse } from "./types";

const DANGEROUS_SQL_RE =
  /\b(DROP|DELETE|UPDATE|ALTER|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|CREATE|INSERT|REPLACE|GRANT|REVOKE)\b/i;

function stripStringLiterals(sql: string): string {
  return sql.replace(/'([^']|'')*'/g, "''").replace(/"([^"]|"")*"/g, '""');
}

export function isDangerousStudentSql(sql: string): string | null {
  const stripped = stripStringLiterals(sql).replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const match = stripped.match(DANGEROUS_SQL_RE);
  return match ? match[1].toUpperCase() : null;
}

function normalizeDdlForSqlite(sql: string): string {
  return sql
    .replace(/\bSERIAL\s+PRIMARY\s+KEY\b/gi, "INTEGER PRIMARY KEY AUTOINCREMENT")
    .replace(/\bSERIAL\b/gi, "INTEGER")
    .replace(/\bVARCHAR\s*\(\d+\)/gi, "TEXT")
    .replace(/\bBOOLEAN\b/gi, "INTEGER");
}

function normalizeCell(val: unknown): string {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6)));
  return String(val).trim();
}

function parseExpectedRows(expected: string): string[][] {
  return expected
    .replace(/\r\n/g, "\n")
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (line.includes("\t")) return line.split("\t").map((c) => normalizeCell(c));
      if (line.includes("|")) return line.split("|").map((c) => normalizeCell(c));
      if (line.includes(",")) return line.split(",").map((c) => normalizeCell(c));
      return [normalizeCell(line)];
    });
}

function rowsEqual(actual: string[][], expected: string[][], orderSensitive: boolean): boolean {
  if (actual.length !== expected.length) return false;
  const serialize = (r: string[]) => r.join("\t");
  if (orderSensitive) {
    return actual.every((r, idx) => serialize(r) === serialize(expected[idx]));
  }
  const aSorted = actual.map(serialize).sort();
  const eSorted = expected.map(serialize).sort();
  return aSorted.every((r, idx) => r === eSorted[idx]);
}

let sqlPromise: ReturnType<typeof initSqlJs> | null = null;
function getSql() {
  if (!sqlPromise) sqlPromise = initSqlJs();
  return sqlPromise;
}

export async function executeSqlCases(params: {
  studentSql: string;
  schemaSql?: string | null;
  seedSql?: string | null;
  orderSensitive?: boolean;
  cases: ExecutionCaseInput[];
  timeLimitMs?: number;
}): Promise<ExecutionResponse> {
  const { studentSql, schemaSql, seedSql, orderSensitive = false, cases, timeLimitMs = 2000 } = params;

  const blocked = isDangerousStudentSql(studentSql);
  if (blocked) {
    const msg = `Blocked SQL statement: ${blocked} is not permitted in read-only SQL questions.`;
    const diagnostics = parseCompilerDiagnostics("sql", msg);
    return {
      compileError: msg,
      diagnostics,
      results: cases.map((c) => ({
        caseId: c.id,
        verdict: "Runtime Error",
        runtimeMs: 0,
        memoryMb: 0,
        stderr: `Blocked SQL statement: ${blocked}`,
        errorCategory: "Blocked SQL Statement",
        diagnostics,
      })),
    };
  }

  const SQL = await getSql();
  const results: ExecutionCaseResult[] = [];

  for (const tc of cases) {
    const start = Date.now();
    const db = new SQL.Database();
    try {
      if (schemaSql?.trim()) db.run(normalizeDdlForSqlite(schemaSql));
      if (seedSql?.trim()) db.run(normalizeDdlForSqlite(seedSql));
      if (tc.input?.trim()) db.run(normalizeDdlForSqlite(tc.input));

      const execRes = db.exec(studentSql);
      const elapsed = Date.now() - start;
      if (elapsed > timeLimitMs) {
        results.push({
          caseId: tc.id,
          verdict: "Time Limit Exceeded",
          runtimeMs: elapsed,
          memoryMb: 8,
        });
        continue;
      }

      const firstSet = execRes[0];
      const actualRows: string[][] = firstSet
        ? firstSet.values.slice(0, 500).map((row: unknown[]) => row.map((cell) => normalizeCell(cell)))
        : [];
      const actualText = actualRows.map((r) => r.join("\t")).join("\n");

      let verdict: ExecutionCaseResult["verdict"] = "Accepted";
      if (tc.expectedOutput !== undefined) {
        const expectedRows = parseExpectedRows(tc.expectedOutput);
        verdict = rowsEqual(actualRows, expectedRows, orderSensitive) ? "Accepted" : "Wrong Answer";
      }

      results.push({
        caseId: tc.id,
        verdict,
        runtimeMs: elapsed,
        memoryMb: 8,
        actualOutput: actualText,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "SQL execution error";
      results.push({
        caseId: tc.id,
        verdict: "Runtime Error",
        runtimeMs: Date.now() - start,
        memoryMb: 8,
        stderr: msg,
        errorCategory: "SQL Error",
        diagnostics: parseCompilerDiagnostics("sql", msg),
      });
    } finally {
      db.close();
    }
  }

  return { results };
}
