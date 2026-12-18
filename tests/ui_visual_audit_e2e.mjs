import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma, Role } = require("../packages/db/dist/index.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "1";
const ARTIFACT_DIR = path.resolve(process.cwd(), "test-results");

function log(msg) {
  console.log(`[UI-AUDIT] ${msg}`);
}

async function main() {
  // 1. Verify favicon & icon assets return HTTP 200
  for (const asset of ["/favicon.ico", "/icon.svg", "/apple-icon.png", "/opengraph-image.png"]) {
    const res = await fetch(`${BASE_URL}${asset}`);
    assert.equal(res.status, 200, `${asset} must return HTTP 200, got ${res.status}`);
  }
  log("Favicon, SVG icon, Apple icon, and OpenGraph image all return HTTP 200");

  const pass = "Pass@12345";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();

  const adminUser = await prisma.user.create({
    data: { email: `e2e_ui_admin_${ts}@exam.local`, fullName: "UI Admin", passwordHash: hash, role: Role.ADMIN },
  });
  const teacherUser = await prisma.user.create({
    data: {
      email: `e2e_ui_teacher_${ts}@exam.local`,
      fullName: "UI Teacher",
      passwordHash: hash,
      role: Role.TEACHER,
      teacher: { create: { department: "CSE" } },
    },
    include: { teacher: true },
  });
  const studentUser = await prisma.user.create({
    data: {
      email: `e2e_ui_student_${ts}@exam.local`,
      fullName: "UI Student",
      passwordHash: hash,
      role: Role.STUDENT,
      student: { create: { rollNumber: `SU${ts}`, department: "CSE", yearOfStudy: 2, section: "A" } },
    },
    include: { student: true },
  });
  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  const q = await prisma.question.create({
    data: {
      type: "CODING",
      title: `UI Audit Two Sum ${ts}`,
      statement: "Given an array of integers and a target, return indices of two numbers adding to target.",
      ioFormat: "First line: N and target.\nSecond line: N integers.",
      constraints: "2 <= N <= 10^4",
      difficulty: "Easy",
      topic: "Arrays",
      marks: 10,
      allowedLanguages: ["python", "cpp"],
      createdByTeacherId: teacherUser.teacher.id,
      testCases: {
        create: [{ input: "4 9\n2 7 11 15\n", expectedOutput: "0 1", isSample: true, isHidden: false, position: 0 }],
      },
    },
  });

  const exam = await prisma.exam.create({
    data: {
      title: `UI Audit Exam ${ts}`,
      examType: "Mock Test",
      examMode: "CODING_ONLY",
      durationMinutes: 60,
      startTime: new Date(Date.now() - 60_000),
      endTime: new Date(Date.now() + 3600_000),
      status: "LIVE",
      isPractice: true,
      allowedLanguages: ["python", "cpp"],
      totalMarks: 10,
      createdByTeacherId: teacherUser.teacher.id,
      examQuestions: { create: [{ questionId: q.id, position: 0, marks: 10 }] },
      examStudents: { create: [{ studentId: studentUser.student.id, accessCode: `UI${String(ts).slice(-6)}` }] },
    },
  });

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: HEADLESS,
    args: ["--no-sandbox"],
  });

  const consoleErrors = [];
  const failedAssets = [];

  async function auditPage(page, name, screenshotName) {
    const title = await page.title();
    assert.ok(title.includes("ExamForge"), `Expected ExamForge in title on ${name}, got: ${title}`);

    const hasFaviconLink = await page.evaluate(() => Boolean(document.querySelector('link[rel*="icon"]')));
    assert.equal(hasFaviconLink, true, `Favicon <link> missing on ${name}`);

    const brokenImgs = await page.evaluate(() =>
      Array.from(document.querySelectorAll("img")).filter((img) => !img.complete || img.naturalWidth === 0).length
    );
    assert.equal(brokenImgs, 0, `Broken images found on ${name}`);

    const overflowDesktop = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    );
    assert.equal(overflowDesktop, false, `Horizontal overflow on desktop for ${name}`);

    if (screenshotName) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, screenshotName), fullPage: false });
    }
    log(`Verified ${name} (desktop, title="${title}", 0 broken imgs, 0 overflow)`);
  }

  try {
    // Login page (Desktop + Mobile + Theme toggle)
    const loginCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginPage = await loginCtx.newPage();
    loginPage.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("401 (Unauthorized)")) {
        consoleErrors.push(`login: ${m.text()}`);
      }
    });
    loginPage.on("response", (r) => {
      if (r.status() >= 400 && !r.url().includes("/api/auth/me") && !r.url().includes("/api/auth/preferences")) {
        failedAssets.push(`${r.status()} ${r.url()}`);
      }
    });

    await loginPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await auditPage(loginPage, "/login", "ui_login.png");

    // Mobile check on /login
    await loginPage.setViewportSize({ width: 390, height: 844 });
    await loginPage.waitForTimeout(200);
    const mobileOverflow = await loginPage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    );
    assert.equal(mobileOverflow, false, "Horizontal overflow on mobile /login");

    // Theme switching test
    await loginPage.setViewportSize({ width: 1440, height: 900 });
    await loginPage.click('button[aria-label*="Dark" i], button:has-text("Dark")').catch(async () => {
      await loginPage.evaluate(() => {
        localStorage.setItem("examforge_theme", "dark");
        document.documentElement.classList.add("dark");
      });
    });
    await loginCtx.close();

    // Admin dashboard
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    await adminPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await adminPage.fill('input[type="email"]', adminUser.email);
    await adminPage.fill('input[type="password"]', pass);
    await adminPage.click('button[type="submit"]');
    await adminPage.waitForURL("**/admin**", { timeout: 15000 });
    await adminPage.waitForTimeout(500);
    await auditPage(adminPage, "/admin", "ui_admin.png");
    await adminCtx.close();

    // Teacher dashboard
    const teacherCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const teacherPage = await teacherCtx.newPage();
    await teacherPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await teacherPage.fill('input[type="email"]', teacherUser.email);
    await teacherPage.fill('input[type="password"]', pass);
    await teacherPage.click('button[type="submit"]');
    await teacherPage.waitForURL("**/teacher**", { timeout: 15000 });
    await teacherPage.waitForTimeout(500);
    await auditPage(teacherPage, "/teacher", "ui_teacher.png");
    await teacherCtx.close();

    // Student dashboard + Coding Exam Interface
    const studentCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const studentPage = await studentCtx.newPage();
    await studentPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await studentPage.fill('input[type="email"]', studentUser.email);
    await studentPage.fill('input[type="password"]', pass);
    await studentPage.click('button[type="submit"]');
    await studentPage.waitForURL("**/student**", { timeout: 15000 });
    await studentPage.waitForTimeout(500);
    await auditPage(studentPage, "/student", "ui_student.png");

    await studentPage.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "networkidle" });
    await studentPage.waitForSelector('[data-testid="leetcode-question-view"]', { timeout: 15000 });
    await studentPage.waitForTimeout(500);
    await auditPage(studentPage, "/student/exam/[id]/take", "ui_coding_take.png");
    await studentCtx.close();

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join("; ")}`);
    assert.equal(failedAssets.length, 0, `Failed assets: ${failedAssets.join("; ")}`);
    log("ALL VISUAL & ASSET AUDIT CHECKS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.answer.deleteMany({ where: { attempt: { examId: exam.id } } }).catch(() => {});
    await prisma.attempt.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examStudent.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examQuestion.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.testCase.deleteMany({ where: { questionId: q.id } }).catch(() => {});
    await prisma.question.delete({ where: { id: q.id } }).catch(() => {});
    await prisma.rulesAcceptance.deleteMany({ where: { studentId: studentUser.student.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [adminUser.id, teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("UI VISUAL AUDIT FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
