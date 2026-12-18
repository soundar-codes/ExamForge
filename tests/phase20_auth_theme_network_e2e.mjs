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
  console.log(`[PHASE20-E2E] ${msg}`);
}

async function main() {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const ts = Date.now();
  const studentEmail = `e2e_p20_student_${ts}@kitcbe.com`;
  const pass = "TestPass#1234";
  const createdUserIds = [];
  const createdExamIds = [];
  const createdQuestionIds = [];

  let browser;
  try {
    const hash = await bcrypt.hash(pass, 10);
    const studentUser = await prisma.user.create({
      data: {
        email: studentEmail,
        fullName: "E2E Phase20 Student",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: {
          create: {
            rollNumber: `E2EP20${ts}`,
            department: "CSE",
            yearOfStudy: 3,
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });
    createdUserIds.push(studentUser.id);

    const q = await prisma.question.create({
      data: {
        title: `E2E Phase20 Q ${ts}`,
        statement: "2 + 2?",
        type: "SHORT_ANSWER",
        marks: 5,
        subject: "CS",
        expectedShortAnswer: "4",
        createdBy: {
          create: {
            user: {
              create: {
                email: `e2e_p20_teacher_${ts}@kitcbe.com`,
                fullName: "E2E Phase20 Teacher",
                passwordHash: hash,
                role: Role.TEACHER,
                mustChangePassword: false,
                isActive: true,
              },
            },
            department: "CSE",
          },
        },
      },
      include: { createdBy: true },
    });
    createdQuestionIds.push(q.id);
    createdUserIds.push(q.createdBy.userId);

    const now = Date.now();
    const exam = await prisma.exam.create({
      data: {
        title: `E2E Phase20 Network & Theme Exam ${ts}`,
        examType: "MIXED",
        examMode: "MIXED",
        status: "LIVE",
        startTime: new Date(now - 60_000),
        endTime: new Date(now + 300_000),
        durationMinutes: 5,
        proctoringConfig: { requireCamera: false, requireFullscreen: false, blockTabSwitch: false, blockWindowBlur: false },
        isPractice: true,
        createdBy: { connect: { id: q.createdBy.id } },
        examQuestions: { create: [{ questionId: q.id, position: 0, marks: 5 }] },
        examStudents: { create: { studentId: studentUser.student.id, accessCode: `P20${ts}` } },
      },
    });
    createdExamIds.push(exam.id);

    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: process.env.HEADLESS === "1",
      slowMo: process.env.HEADLESS === "1" ? 0 : 60,
      args: ["--start-maximized", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--ozone-platform=x11"],
    });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    await ctx.tracing.start({ screenshots: true, snapshots: true });
    const page = await ctx.newPage();

    // 1. Login Page Checks: Demo Removed, Coming Soon, Footer
    logStep("Checking /login for demo removal, Coming Soon modals, and footer");
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    const bodyText = await page.locator("body").innerText();
    assert.equal(bodyText.includes("Demo quick-fill"), false, "Demo quick-fill must be removed");
    assert.equal(bodyText.includes("admin@exam.local"), false, "Demo credentials must not appear on /login");
    assert.ok(bodyText.includes("Built by Soundar"), "Footer must include 'Built by Soundar'");
    assert.ok(bodyText.includes("ExamForge – Smart Examination & Assessment Platform"), "Footer must include platform subtitle");

    // Google Coming Soon
    await page.getByRole("button", { name: /Continue with Google/i }).click();
    await page.waitForSelector('[aria-label="Coming Soon"]', { timeout: 5000 });
    await page.screenshot({ path: path.join(ARTIFACT_DIR, "login_google_coming_soon.png") });
    await page.getByRole("button", { name: /Close Coming Soon/i }).click();

    // Bot Coming Soon
    await page.getByRole("button", { name: /Bot Login/i }).click();
    await page.waitForSelector('[aria-label="Coming Soon"]', { timeout: 5000 });
    await page.getByRole("button", { name: /Close Coming Soon/i }).click();
    logStep("Login page checks passed");

    // 2. All 6 Theme Transitions + OS Color Scheme + Persistence
    logStep("Testing all 6 Light/Dark/System theme transitions + persistence");
    async function selectTheme(label) {
      await page.getByRole("button", { name: new RegExp(`^${label}$`, "i") }).first().click();
      await page.waitForTimeout(120);
    }

    await selectTheme("Light");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);

    // Light -> Dark
    await selectTheme("Dark");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true);
    await page.screenshot({ path: path.join(ARTIFACT_DIR, "login_dark_mode.png") });

    // Refresh persistence
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true, "Dark mode must persist after refresh");

    // Dark -> Light
    await selectTheme("Light");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);

    // Light -> System (OS light)
    await selectTheme("System");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);

    // System -> Dark -> System (with OS dark)
    await selectTheme("Dark");
    await selectTheme("System");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true, "System mode must follow OS dark");

    // System -> Light
    await selectTheme("Light");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);

    // System -> Dark via OS light
    await page.emulateMedia({ colorScheme: "light" });
    await selectTheme("System");
    await selectTheme("Dark");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true);
    logStep("All 6 theme transitions and persistence verified");

    // 3. Invalid login check + Valid Student login + Exam Network Status Indicator
    await page.fill('input[type="email"]', studentEmail);
    await page.fill('input[type="password"]', "WrongPass#999");
    await page.click('button[type="submit"]');
    await page.waitForSelector('[data-testid="login-error-msg"]', { timeout: 5000 });

    await page.fill('input[type="password"]', pass);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/student"), { timeout: 15000 });

    await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="network-status-indicator"]', { timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="network-status-indicator"]')?.textContent?.includes("Connected"),
      { timeout: 10000 }
    );
    const netTxt = await page.locator('[data-testid="network-status-indicator"]').textContent();
    await page.screenshot({ path: path.join(ARTIFACT_DIR, "exam_network_and_dark_theme.png") });
    logStep(`Live network indicator verified: ${netTxt}`);

    // Test Offline -> Online indicator transition without breaking exam
    await ctx.setOffline(true);
    await page.waitForFunction(
      () => document.querySelector('[data-testid="network-status-indicator"]')?.textContent?.includes("Offline"),
      { timeout: 10000 }
    );
    await ctx.setOffline(false);
    await page.waitForFunction(
      () => document.querySelector('[data-testid="network-status-indicator"]')?.textContent?.includes("Connected"),
      { timeout: 15000 }
    );
    logStep("Offline -> Connected network indicator recovery verified");

    await ctx.tracing.stop({ path: path.join(ARTIFACT_DIR, "phase20_auth_theme_network_trace.zip") });
    await ctx.close();
    logStep("ALL PHASE 20 AUTH, THEME & NETWORK E2E TESTS PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (createdExamIds.length > 0) {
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
  console.error("PHASE 20 E2E TEST FAILED:", err);
  process.exit(1);
});
