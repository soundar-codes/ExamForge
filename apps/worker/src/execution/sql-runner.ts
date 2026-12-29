import { Worker } from "node:worker_threads";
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

const SQL_CASE_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const SQL = await require(workerData.modulePath)();
  const db = new SQL.Database();
  try {
    for (const sql of workerData.setup) if (sql.trim()) db.run(sql);
    db.run("PRAGMA query_only = ON");
    const statement = db.prepare(workerData.query);
    const rows = [];
    let bytes = 0;
    try {
      while (statement.step()) {
        const row = statement.get();
        bytes += Buffer.byteLength(JSON.stringify(row));
        if (rows.length >= 500 || bytes > 65536) throw new Error("SQL output limit exceeded");
        rows.push(row);
      }
    } finally { statement.free(); }
    parentPort.postMessage({ rows });
  } finally { db.close(); }
})().catch(error => parentPort.postMessage({ error: String(error.message || error) }));
`;

function executeIsolatedCase(setup: string[], query: string, timeLimitMs: number): Promise<{ rows?: unknown[][]; error?: string; timedOut?: boolean }> {
  return new Promise(resolve => {
    const worker = new Worker(SQL_CASE_WORKER, {
      eval: true, env: {}, execArgv: [],
      workerData: { modulePath: require.resolve("sql.js"), setup, query },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    });
    let settled = false;
    const finish = (result: { rows?: unknown[][]; error?: string; timedOut?: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().finally(() => resolve(result));
    };
    const timer = setTimeout(() => finish({ timedOut: true }), Math.max(100, timeLimitMs) + 500);
    worker.once("message", finish);
    worker.once("error", error => finish({ error: error.message }));
    worker.once("exit", () => finish({ error: "SQL worker exited unexpectedly" }));
  });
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

  const results: ExecutionCaseResult[] = [];

  for (const tc of cases) {
    const start = Date.now();
    try {
      const execution = await executeIsolatedCase(
        [schemaSql || "", seedSql || "", tc.input || ""].map(normalizeDdlForSqlite),
        studentSql, timeLimitMs
      );
      const elapsed = Date.now() - start;
      if (execution.timedOut) {
        results.push({ caseId: tc.id, verdict: "Time Limit Exceeded", runtimeMs: elapsed, memoryMb: 0 });
        continue;
      }
      if (execution.error) throw new Error(execution.error);
      const actualRows = (execution.rows || []).map(row => row.map(normalizeCell));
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
    }
  }

  return { results };
}
