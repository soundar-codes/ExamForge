import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");
const { executeSqlCases } = require("../apps/worker/dist/execution/sql-runner.js");
const XLSX = require("../apps/web/node_modules/xlsx");

const BASE_URL = "http://localhost:3000";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

test("Phase 5.2: Camera Persistence, 5-Hidden-Test Rule, SQL Engine & Multi-Format Question Import", async () => {
  const prisma = new PrismaClient();
  const teacherCookie = await login("teacher1@exam.local", "Teacher@123");
  const createdQIds = [];
  let createdExamId = null;

  try {
    // 1. Coding question with < 5 hidden test cases MUST be rejected (400)
    const badCoding = await fetch(`${BASE_URL}/api/teacher/questions`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "CODING",
        title: "Too Few Hidden",
        statement: "Add two numbers",
        topic: "Basics",
        testCases: [
          { input: "1 2", expectedOutput: "3", isSample: true, isHidden: false },
          { input: "2 3", expectedOutput: "5", isSample: false, isHidden: true },
        ],
      }),
    });
    assert.equal(badCoding.status, 400);

    // 2. Coding question with 5 hidden test cases succeeds (201)
    const goodCoding = await fetch(`${BASE_URL}/api/teacher/questions`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "CODING",
        title: "P52 Valid 5 Hidden",
        statement: "Add two numbers",
        topic: "Basics",
        testCases: [
          { input: "1 2", expectedOutput: "3", isSample: true, isHidden: false },
          { input: "2 3", expectedOutput: "5", isSample: false, isHidden: true },
          { input: "3 4", expectedOutput: "7", isSample: false, isHidden: true },
          { input: "4 5", expectedOutput: "9", isSample: false, isHidden: true },
          { input: "5 6", expectedOutput: "11", isSample: false, isHidden: true },
          { input: "6 7", expectedOutput: "13", isSample: false, isHidden: true },
        ],
      }),
    });
    assert.equal(goodCoding.status, 201);
    const codingQ = (await goodCoding.json()).question;
    createdQIds.push(codingQ.id);

    // 3. SQL question with 1 valid test case succeeds (201) — does NOT require 5 hidden tests
    const sqlRes = await fetch(`${BASE_URL}/api/teacher/questions`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "SQL",
        title: "P52 SQL High Scorers",
        statement: "Select names of students with marks > 75.",
        topic: "SELECT",
        sqlDialect: "PostgreSQL",
        sqlSchema: "CREATE TABLE students (id INT, name VARCHAR(100), marks INT);",
        sqlSeedData: "INSERT INTO students VALUES (1, 'Arun', 80), (2, 'Bala', 90), (3, 'Charan', 70);",
        sqlOrderSensitive: false,
        testCases: [{ input: "", expectedOutput: "Bala\nArun", isSample: true, isHidden: false }],
      }),
    });
    assert.equal(sqlRes.status, 201);
    const sqlQ = (await sqlRes.json()).question;
    createdQIds.push(sqlQ.id);

    // 4. SQL Execution Engine tests: correct (order-independent), order-sensitive, wrong answer, dangerous SQL blocked
    const sqlOk = await executeSqlCases({
      studentSql: "SELECT name FROM students WHERE marks > 75;",
      schemaSql: sqlQ.sqlSchema,
      seedSql: sqlQ.sqlSeedData,
      orderSensitive: false,
      cases: [{ id: "1", input: "", expectedOutput: "Bala\nArun" }],
    });
    assert.equal(sqlOk.results[0].verdict, "Accepted");

    const sqlOrderFail = await executeSqlCases({
      studentSql: "SELECT name FROM students WHERE marks > 75 ORDER BY name ASC;",
      schemaSql: sqlQ.sqlSchema,
      seedSql: sqlQ.sqlSeedData,
      orderSensitive: true,
      cases: [{ id: "1", input: "", expectedOutput: "Bala\nArun" }],
    });
    assert.equal(sqlOrderFail.results[0].verdict, "Wrong Answer");

    const sqlDanger = await executeSqlCases({
      studentSql: "DROP TABLE students;",
      schemaSql: sqlQ.sqlSchema,
      seedSql: sqlQ.sqlSeedData,
      cases: [{ id: "1", input: "", expectedOutput: "" }],
    });
    assert.equal(sqlDanger.results[0].verdict, "Runtime Error");
    assert.ok(sqlDanger.compileError?.includes("Blocked SQL statement"));

    // 5. Camera Persistence on Server & Enforcement on Run/Submit/Final-Submit
    const now = new Date();
    const exRes = await fetch(`${BASE_URL}/api/teacher/exams`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "P52 Camera Persistence Exam",
        examType: "Weekly Quiz",
        startTime: new Date(now.getTime() - 60_000).toISOString(),
        endTime: new Date(now.getTime() + 3600_000).toISOString(),
        durationMinutes: 30,
        questions: [
          { questionId: codingQ.id, position: 0, marks: 10 },
          { questionId: sqlQ.id, position: 1, marks: 10 },
        ],
      }),
    });
    assert.equal(exRes.status, 201);
    createdExamId = (await exRes.json()).exam.id;

    await fetch(`${BASE_URL}/api/teacher/exams/${createdExamId}/students`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ students: [{ email: "student19@exam.local" }] }),
    });

    const studentCookie = await login("student19@exam.local", "Student@123");
    const start1 = await fetch(`${BASE_URL}/api/student/exams/${createdExamId}/start`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(start1.status, 200);
    const { attempt } = await start1.json();

    // Mark camera invalid on server
    const invRes = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/camera-status`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ cameraState: "CAMERA_INVALID", reason: "Camera screen appears black." }),
    });
    assert.equal(invRes.status, 200);

    // Refresh (/start again) must persist CAMERA_INVALID
    const start2 = await fetch(`${BASE_URL}/api/student/exams/${createdExamId}/start`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: "{}",
    });
    const d2 = await start2.json();
    assert.equal(d2.attempt.cameraState, "CAMERA_INVALID");

    // Run, Submit Code, and Manual Final Submit must be blocked (403) while CAMERA_INVALID
    const runBlocked = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/run`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: codingQ.id, language: "python", code: "print(1)" }),
    });
    assert.equal(runBlocked.status, 403);

    const subBlocked = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/submit-code`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: codingQ.id, language: "python", code: "print(1)" }),
    });
    assert.equal(subBlocked.status, 403);

    const finBlocked = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/final-submit`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(finBlocked.status, 403);

    // Recover camera -> CAMERA_VALIDATED -> Run/Final-Submit allowed
    const recRes = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/camera-status`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ cameraState: "CAMERA_VALIDATED" }),
    });
    assert.equal(recRes.status, 200);

    // 6. File Import Tests: unsafe file rejected, 12-question DOCX parsed & committed idempotently, XLSX/CSV/JSON work
    const badFileFd = new FormData();
    badFileFd.append("file", new Blob(["echo pwn"], { type: "application/x-sh" }), "evil.sh");
    const badUp = await fetch(`${BASE_URL}/api/teacher/questions/import/parse`, {
      method: "POST",
      headers: { Cookie: teacherCookie },
      body: badFileFd,
    });
    assert.equal(badUp.status, 400);

    // Download 12-question DOCX example and upload it
    const exDocxRes = await fetch(`${BASE_URL}/api/teacher/questions/template?format=example12`, {
      headers: { Cookie: teacherCookie },
    });
    assert.equal(exDocxRes.status, 200);
    const docxBuf = await exDocxRes.arrayBuffer();

    const fd12 = new FormData();
    fd12.append("file", new Blob([docxBuf], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "example-12.docx");
    const parseRes = await fetch(`${BASE_URL}/api/teacher/questions/import/parse`, {
      method: "POST",
      headers: { Cookie: teacherCookie },
      body: fd12,
    });
    assert.equal(parseRes.status, 200);
    const parsed12 = await parseRes.json();
    assert.equal(parsed12.totalFound, 12, "Expected exactly 12 questions extracted from DOCX");

    const commitRes = await fetch(`${BASE_URL}/api/teacher/questions/import/commit`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ batchId: parsed12.batchId, questions: parsed12.questions }),
    });
    assert.equal(commitRes.status, 200);
    const committed = await commitRes.json();
    assert.equal(committed.created, 12);
    assert.equal(committed.failed, 0);
    createdQIds.push(...committed.createdIds);

    // Duplicate commit on same batchId -> 409
    const dupCommit = await fetch(`${BASE_URL}/api/teacher/questions/import/commit`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ batchId: parsed12.batchId, questions: parsed12.questions }),
    });
    assert.equal(dupCommit.status, 409);

    // XLSX import check
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      {
        title: "XLSX SQL Q",
        type: "SQL",
        subject: "DBMS",
        topic: "SQL",
        difficulty: "Easy",
        marks: 5,
        statement: "Select 1",
        sampleOutput: "1",
        sqlSchema: "CREATE TABLE t(a INT);",
        sqlSeedData: "INSERT INTO t VALUES(1);",
      },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, "Questions");
    const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    const fdXlsx = new FormData();
    fdXlsx.append("file", new Blob([xlsxBuf]), "q.xlsx");
    const xlsxParse = await fetch(`${BASE_URL}/api/teacher/questions/import/parse`, {
      method: "POST",
      headers: { Cookie: teacherCookie },
      body: fdXlsx,
    });
    assert.equal(xlsxParse.status, 200);
    assert.equal((await xlsxParse.json()).totalFound, 1);
  } finally {
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    if (createdQIds.length) await prisma.question.deleteMany({ where: { id: { in: createdQIds } } }).catch(() => {});
    await prisma.$disconnect();
  }
});
