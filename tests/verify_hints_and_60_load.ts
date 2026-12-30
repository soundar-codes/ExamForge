import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { BENCHMARK_QUESTIONS } from "../apps/web/src/lib/coding-engine/benchmark-questions.ts";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

function testAll12BenchmarkHints() {
  for (const b of BENCHMARK_QUESTIONS) {
    const out = generateHintConfigForQuestion({
      title: b.spec.title,
      statement: b.spec.description,
      constraints: b.spec.constraints,
      questionCategory: b.spec.category,
      dataStructures: b.spec.dataStructures,
      parameters: b.spec.parameters,
      returnType: b.spec.returnType,
      sampleInput: b.samples[0].input,
      sampleOutput: b.samples[0].expectedOutput,
    });
    assert.equal(out.config.level1.enabled, true, `${b.spec.id} Level 1 must be enabled`);
    assert.equal(out.config.level2.enabled, true, `${b.spec.id} Level 2 must be enabled`);
    assert.equal(out.config.level3.enabled, false, `${b.spec.id} Level 3 must default to disabled`);
    assert.ok(out.animationValid && out.stepCount >= 1, `${b.spec.id} Level 2 animation must be valid (${out.stepCount} steps)`);
  }
  console.log("PASS: All 12 benchmark questions (linear & nonlinear) generate valid 3-level hints and animations.");
}

async function testHintApisAndFairness() {
  const tag = `ef3-hint-${Date.now()}`;
  const pass = "HintTest#2026";
  const hash = await bcrypt.hash(pass, 6);
  let teacher, student, question, exam;

  try {
    teacher = await prisma.user.create({
      data: {
        email: `${tag}-t@kit.edu`,
        passwordHash: hash,
        fullName: "Hint Teacher",
        role: Role.TEACHER,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    student = await prisma.user.create({
      data: {
        email: `${tag}-s@kit.edu`,
        passwordHash: hash,
        fullName: "Hint Student",
        role: Role.STUDENT,
        isActive: true,
        student: {
          create: {
            rollNumber: `${tag}-R1`,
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
        title: `${tag} Binary Tree Max Depth`,
        type: "CODING",
        difficulty: "Easy",
        subject: "DSA",
        topic: "Trees",
        statement: "Find the maximum depth of a binary tree.",
        marks: 10,
        createdBy: { connect: { id: teacher.teacher.id } },
        testCases: {
          create: [
            { input: '{"root":[3,9,20,null,null,15,7]}', expectedOutput: "3", isSample: true, isHidden: false, position: 0 },
            { input: '{"root":[1,2,3,4,5,6]}', expectedOutput: "3", isSample: false, isHidden: true, position: 1 },
          ],
        },
      },
    });
    const now = new Date();
    exam = await prisma.exam.create({
      data: {
        title: `${tag} Hint Exam`,
        examType: "CODING_ONLY",
        durationMinutes: 60,
        totalMarks: 10,
        status: "LIVE",
        isPractice: false,
        allowHintLevel1: true,
        allowHintLevel2: true,
        allowHintLevel3: false,
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 3_600_000),
        createdBy: { connect: { id: teacher.teacher.id } },
        examQuestions: { create: [{ questionId: question.id, position: 0, marks: 10 }] },
        examStudents: { create: [{ studentId: student.student.id, accessCode: `${tag}-AC` }] },
      },
    });

    const login = async (email: string) => {
      const r = await fetch(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.88" },
        body: JSON.stringify({ email, password: pass }),
      });
      assert.equal(r.status, 200);
      return r.headers.get("set-cookie") || "";
    };

    const tCookie = await login(teacher.email);
    const sCookie = await login(student.email);

    // 1. Teacher auto-generates and approves hints
    const autoRes = await fetch(`${BASE_URL}/api/teacher/questions/${question.id}/hints`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: tCookie },
      body: JSON.stringify({ action: "AUTO_GENERATE" }),
    });
    assert.equal(autoRes.status, 200);
    const autoJson = await autoRes.json();
    assert.equal(autoJson.animationValid, true);

    const approveRes = await fetch(`${BASE_URL}/api/teacher/questions/${question.id}/hints`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: tCookie },
      body: JSON.stringify({
        action: "SAVE_AND_APPROVE",
        hintConfig: {
          ...autoJson.hintConfig,
          level3: { ...autoJson.hintConfig.level3, enabled: true, approachGuidance: "Secret approach" },
        },
      }),
    });
    assert.equal(approveRes.status, 200);

    // 2. Student precheck & start -> Level 1 & 2 enabled, Level 3 disabled by exam.allowHintLevel3 = false, no hidden tests leaked
    await fetch(`${BASE_URL}/api/student/exams/${exam.id}/precheck`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: sCookie },
      body: JSON.stringify({ latencyMs: 10, downloadMbps: 50, wsConnected: true, cameraOk: true, browserOk: true, passed: true }),
    });
    const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: sCookie },
    });
    assert.equal(startRes.status, 200);
    const startJson = await startRes.json();
    const q = startJson.questions[0];
    assert.equal(q.hintConfig.level1.enabled, true);
    assert.equal(q.hintConfig.level2.enabled, true);
    assert.equal(q.hintConfig.level3.enabled, false, "Level 3 must stay disabled when exam.allowHintLevel3 is false");
    assert.ok(!JSON.stringify(q.hintConfig).includes("Secret approach"));
    assert.ok(!JSON.stringify(startJson).includes("[1,2,3,4,5,6]"), "Hidden test case must never leak into hints");

    // 3. Log hint usage idempotently
    const logRes = await fetch(`${BASE_URL}/api/student/attempts/${startJson.attempt.id}/hint-usage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: sCookie },
      body: JSON.stringify({ questionId: question.id, hintLevel: 2 }),
    });
    assert.equal(logRes.status, 200);
    const count = await prisma.hintUsageLog.count({ where: { attemptId: startJson.attempt.id } });
    assert.equal(count, 1);

    console.log("PASS: Hint preparation, approval, Level 3 exam fairness, hidden-test isolation, and usage logging verified.");
  } finally {
    if (exam) await prisma.exam.deleteMany({ where: { id: exam.id } }).catch(() => {});
    if (question) await prisma.question.deleteMany({ where: { id: question.id } }).catch(() => {});
    if (student) await prisma.user.deleteMany({ where: { id: student.id } }).catch(() => {});
    if (teacher) await prisma.user.deleteMany({ where: { id: teacher.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

async function main() {
  assert.equal(BENCHMARK_QUESTIONS.length, 12);
  await testHintApisAndFairness();
}

main().catch((err) => {
  console.error("HINT TEST FAILED:", err);
  process.exit(1);
});
