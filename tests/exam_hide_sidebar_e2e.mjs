import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma, Role } = require("../packages/db/dist/index.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "1";

function log(msg) {
  console.log(`[HIDE-SIDEBAR-E2E] ${msg}`);
}

async function main() {
  const pass = "Pass@12345";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();
  const teacher = await prisma.teacher.findFirst();
  assert.ok(teacher, "Seeded teacher required");

  const studentUser = await prisma.user.create({
    data: {
      email: `e2e_nosidebar_${ts}@exam.local`,
      fullName: "NoSidebar Student",
      passwordHash: hash,
      role: Role.STUDENT,
      student: { create: { rollNumber: `RNS${ts}`, department: "CSE", yearOfStudy: 2, section: "A" } },
    },
    include: { student: true },
  });
  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  const q1 = await prisma.question.create({
    data: {
      type: "MCQ_SINGLE",
      title: `NoSidebar Q1 ${ts}`,
      statement: "Select 1.",
      difficulty: "Easy",
      topic: "General",
      marks: 5,
      createdByTeacherId: teacher.id,
      mcqOptions: { create: [{ label: "1", isCorrect: true, position: 0 }, { label: "2", isCorrect: false, position: 1 }] },
    },
  });
  const q2 = await prisma.question.create({
    data: {
      type: "MCQ_SINGLE",
      title: `NoSidebar Q2 ${ts}`,
      statement: "Select 2.",
      difficulty: "Easy",
      topic: "General",
      marks: 5,
      createdByTeacherId: teacher.id,
      mcqOptions: { create: [{ label: "1", isCorrect: false, position: 0 }, { label: "2", isCorrect: true, position: 1 }] },
    },
  });

  const exam = await prisma.exam.create({
    data: {
      title: `E2E Hide Sidebar ${ts}`,
      examType: "Mock Test",
      examMode: "MCQ_ONLY",
      durationMinutes: 20,
      startTime: new Date(Date.now() - 60_000),
      endTime: new Date(Date.now() + 3600_000),
      status: "LIVE",
      isPractice: true,
      resultsPublished: true,
      totalMarks: 10,
      createdByTeacherId: teacher.id,
      examQuestions: {
        create: [
          { questionId: q1.id, position: 0, marks: 5 },
          { questionId: q2.id, position: 1, marks: 5 },
        ],
      },
      examStudents: {
        create: [{ studentId: studentUser.student.id, accessCode: `NS${String(ts).slice(-6)}` }],
      },
    },
  });

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: HEADLESS,
    args: ["--no-sandbox"],
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.fill('input[type="email"]', studentUser.email);
    await page.fill('input[type="password"]', pass);
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => url.pathname === "/student", { timeout: 15000 });

    // 1. Student dashboard displays normal sidebar
    assert.equal(await page.locator("aside").count(), 1, "Student dashboard must display sidebar");
    log("1. Student dashboard displays normal sidebar");

    // 2. Student opens active exam -> sidebar disappears, full viewport used, logout hidden
    await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="exam-fullscreen-shell"]', { timeout: 15000 });
    assert.equal(await page.locator("aside").count(), 0, "Sidebar must be completely hidden during active exam");
    assert.equal(await page.locator('[data-testid="logout-btn"]').count(), 0, "Logout button must be hidden during active exam");
    const widthOk = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2);
    assert.equal(widthOk, true, "Desktop active exam must have no horizontal overflow");

    // Mobile responsive check (no sidebar, no overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    assert.equal(await page.locator("aside").count(), 0, "Sidebar must remain hidden on mobile active exam");
    const mobileOk = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2);
    assert.equal(mobileOk, true, "Mobile active exam must have no horizontal overflow");
    await page.setViewportSize({ width: 1440, height: 900 });
    log("2. Active exam hides sidebar, uses full viewport (desktop & mobile), hides logout");

    // 3. Navigate between questions -> sidebar stays hidden
    await page.click("button:has-text('Next')");
    await page.waitForSelector(`text=NoSidebar Q2 ${ts}`, { timeout: 5000 });
    assert.equal(await page.locator("aside").count(), 0, "Sidebar must stay hidden when navigating questions");
    log("3. Question navigation keeps sidebar hidden");

    // 4. Refresh exam -> sidebar remains hidden
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="exam-fullscreen-shell"]', { timeout: 15000 });
    assert.equal(await page.locator("aside").count(), 0, "Sidebar must remain hidden after refresh");
    log("4. Refresh keeps sidebar hidden");

    // 5. Disconnect and reconnect -> sidebar remains hidden
    await ctx.setOffline(true);
    await page.waitForTimeout(800);
    await ctx.setOffline(false);
    await page.waitForTimeout(500);
    assert.equal(await page.locator("aside").count(), 0, "Sidebar must remain hidden after reconnect");
    log("5. Disconnect & reconnect keeps sidebar hidden");

    // 6. Complete exam (set startedAt > 50% ago so half-time passes, submit, check result page)
    await prisma.attempt.updateMany({
      where: { examId: exam.id, studentId: studentUser.student.id },
      data: { startedAt: new Date(Date.now() - 12 * 60_000) },
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="final-submit-btn"]:not([disabled])', { timeout: 10000 });
    await page.click('[data-testid="final-submit-btn"]');
    await page.click("button:has-text('Submit Exam')");
    await page.waitForURL((url) => url.pathname === "/student", { timeout: 15000 });

    // 7. Student returns to dashboard & result page -> normal sidebar restored
    assert.equal(await page.locator("aside").count(), 1, "Normal sidebar must be restored on student dashboard");
    await page.goto(`${BASE_URL}/student/exam/${exam.id}/result`, { waitUntil: "networkidle" });
    assert.equal(await page.locator("aside").count(), 1, "Normal sidebar must be present on result page");
    log("6 & 7. Exam completed, result page & dashboard restore normal sidebar");

    await ctx.close();
    log("ALL 7 HIDE-SIDEBAR-DURING-EXAM TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.answer.deleteMany({ where: { attempt: { examId: exam.id } } }).catch(() => {});
    await prisma.attempt.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examStudent.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examQuestion.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.mcqOption.deleteMany({ where: { questionId: { in: [q1.id, q2.id] } } }).catch(() => {});
    await prisma.question.deleteMany({ where: { id: { in: [q1.id, q2.id] } } }).catch(() => {});
    await prisma.rulesAcceptance.deleteMany({ where: { studentId: studentUser.student.id } }).catch(() => {});
    await prisma.user.delete({ where: { id: studentUser.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("HIDE SIDEBAR E2E FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
