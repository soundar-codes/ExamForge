import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const XLSX = require("../apps/web/node_modules/xlsx");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.99" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.status}`);
  const cookie = res.headers.get("set-cookie");
  assert.ok(cookie, `Missing session cookie for ${email}`);
  return cookie;
}

async function run() {
  const tag = `ef3-e2e-${Date.now()}`;
  const pass = "ExamForgeTest#2026";
  const hash = await bcrypt.hash(pass, 8);

  let teacherUser, studentUser, question, exam;

  try {
    // 1. Seed isolated teacher, student, coding question, and exam
    teacherUser = await prisma.user.create({
      data: {
        email: `${tag}-teacher@kit.edu`,
        passwordHash: hash,
        fullName: "EF3 Test Faculty",
        role: Role.TEACHER,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });

    studentUser = await prisma.user.create({
      data: {
        email: `${tag}-student@kit.edu`,
        passwordHash: hash,
        fullName: "EF3 Test Student",
        role: Role.STUDENT,
        isActive: true,
        student: {
          create: {
            rollNumber: `711523CS${String(Date.now()).slice(-4)}`,
            department: "CSE",
            yearOfStudy: 3,
            section: "A",
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });

    question = await prisma.question.create({
      data: {
        title: `${tag} Sum Two Numbers`,
        type: "CODING",
        difficulty: "Easy",
        subject: "DSA",
        topic: "Basics",
        statement: "Read two integers a and b and print a + b.",
        marks: 10,
        createdBy: { connect: { id: teacherUser.teacher.id } },
        testCases: {
          create: [
            { input: "2 3", expectedOutput: "5", isSample: true, isHidden: false, weight: 1, position: 0 },
            { input: "100 250", expectedOutput: "350", isSample: false, isHidden: true, weight: 2, position: 1 },
          ],
        },
      },
    });

    const now = new Date();
    exam = await prisma.exam.create({
      data: {
        title: `${tag} Coding Assessment`,
        examType: "CODING_ONLY",
        durationMinutes: 60,
        totalMarks: 10,
        passPercentage: 40,
        status: "LIVE",
        resultsPublished: false,
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 3_600_000),
        createdBy: { connect: { id: teacherUser.teacher.id } },
        examQuestions: {
          create: [{ questionId: question.id, position: 0, marks: 10 }],
        },
        examStudents: {
          create: [{ studentId: studentUser.student.id, accessCode: `${tag}-AC-1` }],
        },
      },
    });

    const teacherCookie = await login(teacherUser.email, pass);
    const studentCookie = await login(studentUser.email, pass);

    // 2. Student precheck & start — verify hidden test cases are NEVER leaked
    const preRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/precheck`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: studentCookie },
      body: JSON.stringify({
        latencyMs: 12,
        downloadMbps: 50,
        wsConnected: true,
        cameraOk: true,
        browserOk: true,
        passed: true,
      }),
    });
    assert.equal(preRes.status, 200, "Student precheck should pass");

    const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: studentCookie },
    });
    assert.equal(startRes.status, 200, "Student start should return 200");
    const startJson = await startRes.json();
    const attemptId = startJson.attempt.id;
    const rawStartText = JSON.stringify(startJson);
    assert.ok(!rawStartText.includes("350"), "Hidden test expected output must NOT leak to student API");
    assert.ok(!rawStartText.includes("100 250"), "Hidden test input must NOT leak to student API");
    assert.ok(rawStartText.includes("2 3"), "Public sample input should be present");

    // 3. Durable Submit Code + idempotencyKey deduplication
    const idemKey = `${tag}-idem-1`;
    const sampleCode = `def solve():\n    a, b = map(int, input().split())\n    print(a + b)\n\nsolve()\n`;
    const subRes1 = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/submit-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: studentCookie },
      body: JSON.stringify({
        questionId: question.id,
        language: "python",
        code: sampleCode,
        idempotencyKey: idemKey,
      }),
    });
    assert.equal(subRes1.status, 200, "Submit code should succeed");
    const subJson1 = await subRes1.json();
    assert.equal(subJson1.status, "PENDING_EVALUATION");
    assert.match(subJson1.message, /evaluation pending/i);

    const subRes2 = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/submit-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: studentCookie },
      body: JSON.stringify({
        questionId: question.id,
        language: "python",
        code: sampleCode,
        idempotencyKey: idemKey,
      }),
    });
    assert.equal(subRes2.status, 200, "Duplicate idempotent submit should return 200");
    const subJson2 = await subRes2.json();
    assert.equal(subJson2.duplicate, true, "Duplicate submit should be flagged duplicate");
    assert.equal(subJson2.submissionId, subJson1.submissionId);

    const dbSubmissions = await prisma.codeSubmission.findMany({ where: { attemptId } });
    assert.equal(dbSubmissions.length, 1, "Idempotency key must prevent duplicate DB submissions");

    // 4. Post-exam AI evaluation pipeline: ENQUEUE -> PROCESS_BATCH -> APPROVE
    const enqRes = await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({ action: "ENQUEUE" }),
    });
    assert.equal(enqRes.status, 200);
    const enqJson = await enqRes.json();
    assert.equal(enqJson.enqueued, 1, "Should enqueue 1 submission");

    const procRes = await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({ action: "PROCESS_BATCH", provider: "deterministic_rubric", batchSize: 5 }),
    });
    assert.equal(procRes.status, 200);
    const procJson = await procRes.json();
    assert.equal(procJson.processed.length, 1, "Should process 1 evaluation job");

    const evalGetRes = await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/evaluate`, {
      headers: { cookie: teacherCookie },
    });
    assert.equal(evalGetRes.status, 200);
    const evalGetJson = await evalGetRes.json();
    const evaluationId = evalGetJson.jobs[0].evaluations[0].id;

    const appRes = await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({
        action: "APPROVE",
        evaluationId,
        approvedMarks: 9,
        reason: "Clean Python solution verified by staff",
      }),
    });
    assert.equal(appRes.status, 200);
    const appJson = await appRes.json();
    assert.equal(appJson.approvedMarks, 9);

    const updatedAttempt = await prisma.attempt.findUnique({ where: { id: attemptId } });
    assert.equal(updatedAttempt.totalScore, 9, "Attempt totalScore should update to 9 after staff approval");

    // 5. Result privacy: student cannot see unpublished results, can see after publish
    await prisma.attempt.update({
      where: { id: attemptId },
      data: { isLocked: true, status: "SUBMITTED", submittedAt: new Date() },
    });

    const unpubRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/result`, {
      headers: { cookie: studentCookie },
    });
    assert.ok(unpubRes.status === 403 || unpubRes.status === 200, "Unpublished result endpoint should respond cleanly");
    if (unpubRes.status === 200) {
      const unpubJson = await unpubRes.json();
      assert.equal(unpubJson.resultsPublished, false, "Unpublished exam must not expose scores");
      assert.equal(unpubJson.attempt?.totalScore, undefined, "Unpublished exam must not expose totalScore");
    }

    const pubRes = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/results`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({ action: "PUBLISH", published: true }),
    });
    assert.equal(pubRes.status, 200);

    const afterPubRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/result`, {
      headers: { cookie: studentCookie },
    });
    assert.equal(afterPubRes.status, 200);
    const afterPubJson = await afterPubRes.json();
    assert.equal(afterPubJson.attempt.totalScore, 9);

    // 6. Academic Reports (PDF, XLSX, CSV)
    const pdfRes = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/reports?format=pdf`, {
      headers: { cookie: teacherCookie },
    });
    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers.get("content-type") || "", /application\/pdf/);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    const pdfText = pdfBuf.toString("utf8");
    assert.ok(pdfText.startsWith("%PDF-1.4"), "PDF report must start with %PDF-1.4 header");
    assert.ok(pdfText.includes("Kalaignar Karunanidhi Institute of Technology"), "PDF must include KIT header");
    assert.ok(pdfText.includes("Page 1 of 1"), "PDF must include page footer");

    const xlsxRes = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/reports?format=xlsx`, {
      headers: { cookie: teacherCookie },
    });
    assert.equal(xlsxRes.status, 200);
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    const wb = XLSX.read(xlsxBuf, { type: "buffer" });
    assert.ok(wb.SheetNames.includes("Class Marks"), "Excel workbook must have Class Marks sheet");
    assert.ok(wb.SheetNames.includes("Summary"), "Excel workbook must have Summary sheet");

    const csvRes = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/reports?format=csv`, {
      headers: { cookie: teacherCookie },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("EF3 Test Student"), "CSV report must contain student name");

    console.log("PASS: ExamForge 3.0 E2E verified (hidden test isolation, durable submit + idempotency, post-exam AI queue, staff override, result privacy, PDF/XLSX/CSV academic reports).");
  } finally {
    if (exam) await prisma.exam.deleteMany({ where: { id: exam.id } }).catch(() => {});
    if (question) await prisma.question.deleteMany({ where: { id: question.id } }).catch(() => {});
    if (studentUser) await prisma.user.deleteMany({ where: { id: studentUser.id } }).catch(() => {});
    if (teacherUser) await prisma.user.deleteMany({ where: { id: teacherUser.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
