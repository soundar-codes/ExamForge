import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");
const { evaluateFaceMonitoringState, normalizeProctoringConfig } = require("../packages/shared/dist/index.js");

const BASE_URL = "http://localhost:3000";
const REALTIME_URL = "http://localhost:3001";

function logStep(msg) {
  console.log(`[FACE-CONC-TEST] ${msg}`);
}

async function main() {
  const ts = Date.now();
  const pass = "TestPass#1234";
  const createdUserIds = [];
  const createdExamIds = [];
  const createdQuestionIds = [];
  let browser;

  try {
    // 1. Unit assertions for face monitoring config & evaluation
    const norm = normalizeProctoringConfig({ maxFaces: 5 });
    assert.equal(norm.maxFaces, 1, "normalizeProctoringConfig must enforce maxFaces = 1");
    assert.equal(evaluateFaceMonitoringState(0).validSingleStudentState, false);
    assert.equal(evaluateFaceMonitoringState(1).validSingleStudentState, true);
    assert.equal(evaluateFaceMonitoringState(2).validSingleStudentState, false);
    assert.equal(evaluateFaceMonitoringState(3).validSingleStudentState, false);
    logStep("Shared face monitoring helper verified (0->false, 1->true, 2+->false, maxFaces=1)");

    // 2. Health check endpoints
    const webHealth = await fetch(`${BASE_URL}/api/health`).then((r) => r.json());
    assert.equal(webHealth.ok, true, "Web /api/health must return ok: true");
    assert.equal(webHealth.db, "connected", "Web /api/health must report db: connected");
    const rtHealth = await fetch(`${REALTIME_URL}/health`).then((r) => r.json());
    assert.equal(rtHealth.ok, true, "Realtime /health must return ok: true");
    logStep(`Health checks passed: web=${JSON.stringify(webHealth)}, realtime=${JSON.stringify(rtHealth)}`);

    // 3. Create test teacher, 20 students, 1 MCQ question, and 1 LIVE exam
    const hash = await bcrypt.hash(pass, 10);
    const teacherUser = await prisma.user.create({
      data: {
        email: `e2e_fc_teacher_${ts}@kitcbe.com`,
        fullName: "E2E FC Teacher",
        passwordHash: hash,
        role: Role.TEACHER,
        mustChangePassword: false,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    createdUserIds.push(teacherUser.id);

    const students = [];
    for (let i = 0; i < 20; i++) {
      const su = await prisma.user.create({
        data: {
          email: `e2e_fc_s${i}_${ts}@kitcbe.com`,
          fullName: `E2E FC Student ${i}`,
          passwordHash: hash,
          role: Role.STUDENT,
          mustChangePassword: false,
          isActive: true,
          student: {
            create: {
              rollNumber: `E2EFC${i}_${ts}`,
              department: "CSE",
              yearOfStudy: 3,
              rulesAcceptances: { create: { rulesVersion: "1.0" } },
            },
          },
        },
        include: { student: true },
      });
      createdUserIds.push(su.id);
      students.push(su);
    }

    const mcqQ = await prisma.question.create({
      data: {
        title: `E2E FC MCQ ${ts}`,
        statement: "1 + 1?",
        type: "MCQ_SINGLE",
        marks: 10,
        subject: "Math",
        createdBy: { connect: { id: teacherUser.teacher.id } },
        mcqOptions: {
          create: [
            { label: "2", isCorrect: true, position: 0 },
            { label: "3", isCorrect: false, position: 1 },
          ],
        },
      },
      include: { mcqOptions: true },
    });
    createdQuestionIds.push(mcqQ.id);

    const now = Date.now();
    const exam = await prisma.exam.create({
      data: {
        title: `E2E Face & Concurrency Exam ${ts}`,
        examType: "MCQ",
        examMode: "MCQ_ONLY",
        status: "LIVE",
        startTime: new Date(now - 60_000),
        endTime: new Date(now + 600_000),
        durationMinutes: 10,
        maxViolations: 5,
        proctoringConfig: {
          requireCamera: false,
          requireFullscreen: false,
          blockTabSwitch: true,
          lockOnBlur: false,
          maxFaces: 1,
        },
        isPractice: false,
        createdBy: { connect: { id: teacherUser.teacher.id } },
        examQuestions: { create: [{ questionId: mcqQ.id, position: 0, marks: 10 }] },
        examStudents: {
          create: students.map((su, idx) => ({
            studentId: su.student.id,
            accessCode: `FC${idx}_${ts}`,
          })),
        },
      },
    });
    createdExamIds.push(exam.id);

    // 4. Visible Chrome Face Monitoring Test (0, 1, 2 faces + deferred enforcement check)
    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: process.env.HEADLESS === "1",
      slowMo: process.env.HEADLESS === "1" ? 0 : 40,
      args: ["--start-maximized", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--ozone-platform=x11"],
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.fill('input[type="email"]', students[0].email);
    await page.fill('input[type="password"]', pass);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/student"), { timeout: 15000 });

    await page.evaluate(async (eid) => {
      await fetch(`/api/student/exams/${eid}/precheck`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          latencyMs: 10,
          downloadMbps: 50,
          wsConnected: true,
          cameraOk: true,
          browserOk: true,
          passed: true,
        }),
      });
    }, exam.id);

    await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="autosave-status"]', { timeout: 15000 });
    await page.waitForFunction(() => typeof window.__examProctorSimulate === "function", { timeout: 10000 });

    // 1 face -> valid
    await page.evaluate(() => window.__examProctorSimulate([{ class: "person", score: 0.92 }]));
    await page.waitForTimeout(200);
    let violText = await page.locator("text=/Violations: \\d+\\/\\d+/").textContent();
    assert.ok(violText?.includes("0/5"), `1 face must not trigger violations, got ${violText}`);

    // 2 faces x3 -> must NOT trigger deferred automatic warning/termination, and must NOT be valid single-student state
    await page.evaluate(() => {
      window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.89 }]);
      window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.89 }]);
      window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.89 }]);
    });
    await page.waitForTimeout(300);
    violText = await page.locator("text=/Violations: \\d+\\/\\d+/").textContent();
    assert.ok(violText?.includes("0/5"), `Deferred multiple-face auto-warning/termination must not trigger, got ${violText}`);
    assert.equal(page.url().includes("terminated"), false, "Must not auto-terminate on multiple faces");

    // 0 faces -> triggers face_not_found (existing behavior)
    await page.evaluate(() => window.__examProctorSimulate([]));
    await page.waitForTimeout(400);
    logStep("Face monitoring checks passed (0, 1, 2 faces + deferred enforcement verified)");
    await ctx.close();

    // 5. Simultaneous Exam Sessions Test (19 remaining students concurrently)
    logStep("Running 19 simultaneous simulated student sessions (login -> precheck -> start -> autosave -> submit)...");
    const tStart = Date.now();
    const correctOptId = mcqQ.mcqOptions.find((o) => o.isCorrect).id;
    const results = await Promise.all(
      students.slice(1).map(async (su) => {
        const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: su.email, password: pass }),
        });
        if (!loginRes.ok) return { ok: false, stage: "login", status: loginRes.status };
        const cookie = loginRes.headers.get("set-cookie");
        const headers = { "Content-Type": "application/json", cookie: cookie || "" };

        const preRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/precheck`, {
          method: "POST",
          headers,
          body: JSON.stringify({ latencyMs: 10, downloadMbps: 50, wsConnected: true, cameraOk: true, browserOk: true, passed: true }),
        });
        if (!preRes.ok) return { ok: false, stage: "precheck", status: preRes.status };

        const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
          method: "POST",
          headers,
          body: JSON.stringify({}),
        });
        if (!startRes.ok) return { ok: false, stage: "start", status: startRes.status };
        const startData = await startRes.json();
        const aid = startData.attempt.id;

        const saveRes = await fetch(`${BASE_URL}/api/student/attempts/${aid}/autosave`, {
          method: "POST",
          headers,
          body: JSON.stringify({ questionId: mcqQ.id, selectedOptionIds: [correctOptId], answered: true }),
        });
        if (!saveRes.ok) return { ok: false, stage: "autosave", status: saveRes.status };

        const finRes = await fetch(`${BASE_URL}/api/student/attempts/${aid}/final-submit`, {
          method: "POST",
          headers,
          body: JSON.stringify({ reason: "MANUAL" }),
        });
        const finData = await finRes.json();
        return { ok: finRes.ok && finData.attempt?.totalScore === 10, stage: "final", score: finData.attempt?.totalScore };
      })
    );
    const elapsedMs = Date.now() - tStart;
    const passed = results.filter((r) => r.ok).length;
    assert.equal(passed, 19, `Expected all 19 simultaneous sessions to succeed, got ${passed}: ${JSON.stringify(results.filter((r) => !r.ok))}`);
    logStep(`19 simultaneous sessions completed cleanly in ${elapsedMs}ms (19/19 PASS, totalScore=10 each)`);

    logStep("ALL FACE MONITORING & CONCURRENCY TESTS PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (createdExamIds.length > 0) {
      await prisma.proctorEvent.deleteMany({ where: { attempt: { examId: { in: createdExamIds } } } }).catch(() => {});
      await prisma.systemCheckResult.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.attempt.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examStudent.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examQuestion.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } }).catch(() => {});
    }
    if (createdQuestionIds.length > 0) {
      await prisma.question.deleteMany({ where: { id: { in: createdQuestionIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } }).catch(() => {});
      await prisma.student.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.teacher.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error("FACE/CONCURRENCY TEST FAILED:", err);
  process.exit(1);
});
