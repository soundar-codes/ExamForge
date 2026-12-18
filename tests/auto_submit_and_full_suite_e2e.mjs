import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = "http://localhost:3000";
const ARTIFACT_DIR = path.resolve("test-results");

function logStep(msg) {
  console.log(`[AUTO-SUBMIT-E2E] ${msg}`);
}

async function passPrecheck(page, examId) {
  const ok = await page.evaluate(async (eid) => {
    const r = await fetch(`/api/student/exams/${eid}/precheck`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        latencyMs: 12,
        downloadMbps: 50,
        jitterMs: 2,
        wsConnected: true,
        cameraOk: true,
        browserOk: true,
        passed: true,
      }),
    });
    return r.ok;
  }, examId);
  assert.equal(ok, true, `Precheck failed for exam ${examId}`);
}

async function loginViaUI(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !location.pathname.startsWith("/login"), { timeout: 15000 });
}

async function main() {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const ts = Date.now();
  const teacherEmail = `e2e_as_teacher_${ts}@kitcbe.com`;
  const studentEmail = `e2e_as_student_${ts}@kitcbe.com`;
  const pass = "TestPass#1234";

  const createdUserIds = [];
  const createdQuestionIds = [];
  const createdExamIds = [];

  let browser;
  try {
    const hash = await bcrypt.hash(pass, 10);

    const teacherUser = await prisma.user.create({
      data: {
        email: teacherEmail,
        fullName: "E2E AutoSubmit Teacher",
        passwordHash: hash,
        role: Role.TEACHER,
        mustChangePassword: false,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    createdUserIds.push(teacherUser.id);

    const studentUser = await prisma.user.create({
      data: {
        email: studentEmail,
        fullName: "E2E AutoSubmit Student",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: {
          create: {
            rollNumber: `E2EAS${ts}`,
            department: "CSE",
            yearOfStudy: 3,
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });
    createdUserIds.push(studentUser.id);

    const mcqQ = await prisma.question.create({
      data: {
        title: `E2E AutoSubmit MCQ ${ts}`,
        statement: "What is 2 + 2?",
        type: "MCQ_SINGLE",
        marks: 10,
        subject: "Math",
        createdBy: { connect: { id: teacherUser.teacher.id } },
        mcqOptions: {
          create: [
            { label: "3", isCorrect: false, position: 0 },
            { label: "4", isCorrect: true, position: 1 },
            { label: "5", isCorrect: false, position: 2 },
          ],
        },
      },
      include: { mcqOptions: true },
    });
    createdQuestionIds.push(mcqQ.id);

    const shortQ = await prisma.question.create({
      data: {
        title: `E2E AutoSubmit Short ${ts}`,
        statement: "Type the word hello",
        type: "SHORT_ANSWER",
        marks: 10,
        subject: "CS",
        createdBy: { connect: { id: teacherUser.teacher.id } },
        expectedShortAnswer: "hello",
      },
    });
    createdQuestionIds.push(shortQ.id);

    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: process.env.HEADLESS === "1",
      slowMo: process.env.HEADLESS === "1" ? 0 : 60,
      args: [
        "--start-maximized",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--ozone-platform=x11",
        ...(process.env.HEADLESS === "1" ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] : []),
      ],
    });

    // =========================================================================
    // C1: STUDENT ANSWERS QUESTIONS, FORGETS FINAL SUBMIT -> AUTO-SUBMITTED
    // =========================================================================
    logStep("Scenario C1: Student answers MCQ + Short Answer and waits for timer expiry");

    const now1 = Date.now();
    const exam1 = await prisma.exam.create({
      data: {
        title: `E2E AutoSubmit Live Exam ${ts}`,
        instructions: "Auto-submit test exam",
        examType: "MIXED",
        examMode: "MIXED",
        status: "LIVE",
        startTime: new Date(now1 - 60_000),
        endTime: new Date(now1 + 28_000),
        durationMinutes: 5,
        proctoringConfig: { requireCamera: false, requireFullscreen: false, blockTabSwitch: false, blockWindowBlur: false },
        isPractice: false,
        createdBy: { connect: { id: teacherUser.teacher.id } },
        examQuestions: {
          create: [
            { questionId: mcqQ.id, position: 0, marks: 10 },
            { questionId: shortQ.id, position: 1, marks: 10 },
          ],
        },
        examStudents: {
          create: {
            studentId: studentUser.student.id,
            accessCode: `AC1${ts}`,
          },
        },
      },
    });
    createdExamIds.push(exam1.id);

    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx1.tracing.start({ screenshots: true, snapshots: true });
    const page1 = await ctx1.newPage();

    await loginViaUI(page1, studentEmail, pass);
    await passPrecheck(page1, exam1.id);
    await page1.goto(`${BASE_URL}/student/exam/${exam1.id}/take`, { waitUntil: "networkidle" });
    await page1.waitForSelector('[data-testid="autosave-status"]', { timeout: 15000 });

    // Answer Q1 (MCQ)
    await page1.locator('label:has-text("4")').first().click();
    // Move to Q2 (Short Answer)
    await page1.getByRole("button", { name: "Next" }).click();
    await page1.locator("textarea, input[type='text']").last().fill("hello");
    // Wait for autosave tick (5s) + Saved indicator
    await page1.waitForTimeout(6000);
    const saveTxt = await page1.locator('[data-testid="autosave-status"]').textContent();
    logStep(`Autosave status observed: ${saveTxt}`);

    // Wait for timer to hit 00:00 and trigger automatic submission
    await page1.waitForSelector('[data-testid="auto-submit-expired-modal"]', { timeout: 30000 });
    const modalText = await page1.locator('[data-testid="auto-submit-expired-modal"]').textContent();
    assert.ok(modalText?.includes("Time is up! Your exam has been automatically submitted successfully."), `Unexpected modal text: ${modalText}`);
    await page1.screenshot({ path: path.join(ARTIFACT_DIR, "module3_auto_submitted_modal.png") });
    logStep("Auto-submit modal displayed with exact confirmation message");

    const attempt1 = await prisma.attempt.findFirst({
      where: { examId: exam1.id, studentId: studentUser.student.id },
    });
    assert.ok(attempt1, "Attempt 1 must exist");
    assert.equal(attempt1.isLocked, true, "Attempt 1 must be locked");
    assert.equal(attempt1.status, "AUTO_SUBMITTED_TIMEOUT", "Attempt 1 status must be AUTO_SUBMITTED_TIMEOUT");
    assert.ok(attempt1.finalizedAt, "Attempt 1 finalizedAt must be set");
    assert.equal(attempt1.finalizationReason, "TIMEOUT", "Attempt 1 finalizationReason must be TIMEOUT");
    assert.equal(attempt1.totalScore, 20, `Expected totalScore 20 from preserved MCQ+Short answers, got ${attempt1.totalScore}`);
    logStep(`DB verified for C1: status=${attempt1.status}, totalScore=${attempt1.totalScore}`);

    // Verify post-expiry modification is rejected (409)
    const postExpiryAutosave = await page1.evaluate(async ({ aid, qid }) => {
      const r = await fetch(`/api/student/attempts/${aid}/autosave`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: qid, textAnswer: "tamper", answered: true }),
      });
      return r.status;
    }, { aid: attempt1.id, qid: shortQ.id });
    assert.equal(postExpiryAutosave, 409, "Post-expiry autosave must be rejected with 409");

    await ctx1.tracing.stop({ path: path.join(ARTIFACT_DIR, "auto_submit_trace.zip") });
    await ctx1.close();

    // =========================================================================
    // C2: STUDENT CLOSES BROWSER BEFORE EXPIRY -> WORKER FINALIZES AFTER DEADLINE
    // =========================================================================
    logStep("Scenario C2: Student closes browser before expiry; worker finalizes after deadline");

    const now2 = Date.now();
    const exam2 = await prisma.exam.create({
      data: {
        title: `E2E Worker AutoSubmit Exam ${ts}`,
        instructions: "Worker auto-submit test",
        examType: "MCQ",
        examMode: "MCQ_ONLY",
        status: "LIVE",
        startTime: new Date(now2 - 60_000),
        endTime: new Date(now2 + 8_000),
        durationMinutes: 5,
        proctoringConfig: { requireCamera: false, requireFullscreen: false, blockTabSwitch: false, blockWindowBlur: false },
        isPractice: false,
        createdBy: { connect: { id: teacherUser.teacher.id } },
        examQuestions: {
          create: [{ questionId: mcqQ.id, position: 0, marks: 10 }],
        },
        examStudents: {
          create: {
            studentId: studentUser.student.id,
            accessCode: `AC2${ts}`,
          },
        },
      },
    });
    createdExamIds.push(exam2.id);

    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page2 = await ctx2.newPage();
    await loginViaUI(page2, studentEmail, pass);
    await passPrecheck(page2, exam2.id);
    const start2 = await page2.evaluate(async (eid) => {
      const r = await fetch(`/api/student/exams/${eid}/start`, { method: "POST" });
      return r.json();
    }, exam2.id);
    const attempt2Id = start2.attempt.id;
    const correctOptId = mcqQ.mcqOptions.find((o) => o.isCorrect).id;
    await page2.evaluate(async ({ aid, qid, oid }) => {
      await fetch(`/api/student/attempts/${aid}/autosave`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: qid, selectedOptionIds: [oid], answered: true }),
      });
    }, { aid: attempt2Id, qid: mcqQ.id, oid: correctOptId });

    // Close browser BEFORE deadline
    await ctx2.close();
    logStep("Closed student browser before deadline; waiting for worker auto-finalization...");
    await new Promise((r) => setTimeout(r, 11_000));

    const attempt2 = await prisma.attempt.findUnique({ where: { id: attempt2Id } });
    assert.equal(attempt2.isLocked, true, "Worker must lock expired attempt even with browser closed");
    assert.equal(attempt2.status, "AUTO_SUBMITTED_TIMEOUT", "Worker must set AUTO_SUBMITTED_TIMEOUT");
    assert.equal(attempt2.totalScore, 10, "Worker must score saved MCQ answer");
    logStep(`DB verified for C2 (browser closed): status=${attempt2.status}, totalScore=${attempt2.totalScore}`);

    // =========================================================================
    // C3: CONCURRENT FINAL-SUBMIT RACE -> IDEMPOTENT SINGLE FINALIZATION
    // =========================================================================
    logStep("Scenario C3: Concurrent final-submit requests -> single finalization & single audit log");

    const now3 = Date.now();
    const exam3 = await prisma.exam.create({
      data: {
        title: `E2E Race Test Exam ${ts}`,
        instructions: "Concurrent submit race test",
        examType: "MCQ",
        examMode: "MCQ_ONLY",
        status: "LIVE",
        startTime: new Date(now3 - 60_000),
        endTime: new Date(now3 + 120_000),
        durationMinutes: 5,
        proctoringConfig: { requireCamera: false, requireFullscreen: false, blockTabSwitch: false, blockWindowBlur: false },
        isPractice: false,
        createdBy: { connect: { id: teacherUser.teacher.id } },
        examQuestions: {
          create: [{ questionId: mcqQ.id, position: 0, marks: 10 }],
        },
        examStudents: {
          create: {
            studentId: studentUser.student.id,
            accessCode: `AC3${ts}`,
          },
        },
      },
    });
    createdExamIds.push(exam3.id);

    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page3 = await ctx3.newPage();
    await loginViaUI(page3, studentEmail, pass);
    await passPrecheck(page3, exam3.id);
    const raceRes = await page3.evaluate(async (eid) => {
      const s = await fetch(`/api/student/exams/${eid}/start`, { method: "POST" }).then((r) => r.json());
      const aid = s.attempt.id;
      const calls = await Promise.all(
        Array.from({ length: 5 }, () =>
          fetch(`/api/student/attempts/${aid}/final-submit`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "MANUAL" }),
          }).then((r) => r.json())
        )
      );
      return { aid, calls };
    }, exam3.id);

    const freshSubmits = raceRes.calls.filter((c) => c.alreadySubmitted === false).length;
    const dupSubmits = raceRes.calls.filter((c) => c.alreadySubmitted === true).length;
    assert.equal(freshSubmits, 1, `Expected exactly 1 fresh finalization, got ${freshSubmits}`);
    assert.equal(dupSubmits, 4, `Expected 4 idempotent duplicate returns, got ${dupSubmits}`);

    const auditCount = await prisma.auditLog.count({
      where: { entityType: "attempt", entityId: raceRes.aid },
    });
    assert.equal(auditCount, 1, `Expected exactly 1 AuditLog entry for attempt ${raceRes.aid}, got ${auditCount}`);
    await ctx3.close();
    logStep("Scenario C3 passed: 5 concurrent final-submit calls produced 1 finalization & 1 audit log");

    logStep("ALL MODULE 3 AUTO-SUBMISSION E2E TESTS PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (createdExamIds.length > 0) {
      await prisma.attempt.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.notification.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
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
  console.error("AUTO-SUBMIT E2E TEST FAILED:", err);
  process.exit(1);
});
