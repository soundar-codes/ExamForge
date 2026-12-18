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
  console.log(`[FINAL-FB-WIDTH-E2E] ${msg}`);
}

async function main() {
  const pass = "FinalTest@2026";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();

  const adminUser = await prisma.user.create({
    data: { email: `e2e_fw_admin_${ts}@exam.local`, fullName: "FW Admin", passwordHash: hash, role: Role.ADMIN },
  });
  const teacherUser = await prisma.user.create({
    data: {
      email: `e2e_fw_teacher_${ts}@exam.local`,
      fullName: "FW Teacher",
      passwordHash: hash,
      role: Role.TEACHER,
      teacher: { create: { department: "CSE" } },
    },
  });
  const studentUser = await prisma.user.create({
    data: {
      email: `e2e_fw_student_${ts}@exam.local`,
      fullName: "FW Student",
      passwordHash: hash,
      role: Role.STUDENT,
      mustChangePassword: false,
      student: { create: { rollNumber: `RFW${ts}`, department: "CSE", yearOfStudy: 3, section: "A" } },
    },
    include: { student: true },
  });
  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: HEADLESS,
    args: ["--no-sandbox"],
  });

  const consoleErrors = [];

  try {
    // 11. Private report access restrictions (unauthenticated & student blocked, admin allowed)
    const unauthIssues = await fetch(`${BASE_URL}/api/issues`);
    assert.equal(unauthIssues.status, 401, "Unauthenticated GET /api/issues must return 401");

    const sLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.4.1.1" },
      body: JSON.stringify({ email: studentUser.email, password: pass }),
    });
    const sCookie = sLogin.headers.get("set-cookie") || "";
    const studIssues = await fetch(`${BASE_URL}/api/issues`, { headers: { cookie: sCookie } });
    assert.equal(studIssues.status, 403, "Student GET /api/issues must return 403");
    log("11. Private issue report access restriction verified (401 unauth, 403 student)");

    // 7, 8, 9, 10: Real browser feedback + issue submission + admin moderation
    const sCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const sPage = await sCtx.newPage();
    sPage.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("401 (Unauthorized)")) consoleErrors.push(m.text());
    });

    // Log in as student
    await sPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await sPage.fill("#email", studentUser.email);
    await sPage.fill("#password", pass);
    await sPage.click('button[type="submit"]');
    await sPage.waitForURL("**/student**", { timeout: 15000 });

    // Open /feedback -> Option A: Share Feedback
    await sPage.goto(`${BASE_URL}/feedback`, { waitUntil: "networkidle" });
    await sPage.fill("#fb-name", studentUser.fullName);
    await sPage.fill("#fb-title", `Spacious Editor & Clear Diagnostics ${ts}`);
    await sPage.fill("#fb-comment", `The coding editor and daily CS updates are super helpful for placement prep. (${ts})`);
    await sPage.click('[data-testid="submit-feedback-btn"]');
    await sPage.waitForSelector('[data-testid="feedback-success-msg"]', { timeout: 10000 });
    log("7. Option A: Share Feedback submitted via UI");

    // Option B: Report an Issue
    await sPage.click('[data-testid="tab-report-issue"]');
    await sPage.selectOption("#iss-cat", "Coding compiler problem");
    await sPage.fill("#iss-title", `E2E Compiler Anomaly ${ts}`);
    await sPage.fill("#iss-desc", "Sample anomaly report submitted via browser UI verification.");
    await sPage.fill("#iss-expected", "Expected line marker to clear on reset.");
    await sPage.fill("#iss-actual", "Marker cleared after next run.");
    await sPage.click('[data-testid="submit-issue-btn"]');
    await sPage.waitForSelector('[data-testid="issue-success-msg"]', { timeout: 10000 });
    log("8. Option B: Report an Issue submitted via UI");
    await sCtx.close();

    // Admin moderates feedback & updates issue status/notes
    const aLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.4.1.2" },
      body: JSON.stringify({ email: adminUser.email, password: pass }),
    });
    const aCookie = aLogin.headers.get("set-cookie") || "";
    const adminIssuesRes = await fetch(`${BASE_URL}/api/issues`, { headers: { cookie: aCookie } });
    assert.equal(adminIssuesRes.status, 200, "Admin GET /api/issues must return 200");

    const fbRow = await prisma.userFeedback.findFirst({ where: { userId: studentUser.id } });
    assert.ok(fbRow, "Feedback row must exist in DB");
    const modFb = await fetch(`${BASE_URL}/api/admin/content/feedback/${fbRow.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: aCookie },
      body: JSON.stringify({ status: "APPROVED", isFeatured: true }),
    });
    assert.equal(modFb.ok, true);

    const issRow = await prisma.issueReport.findFirst({ where: { title: `E2E Compiler Anomaly ${ts}` } });
    assert.ok(issRow, "IssueReport row must exist in DB");
    const modIss = await fetch(`${BASE_URL}/api/admin/content/issues/${issRow.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: aCookie },
      body: JSON.stringify({ status: "IN_PROGRESS", adminNotes: "Verified by admin E2E" }),
    });
    assert.equal(modIss.ok, true);
    const updatedIss = await prisma.issueReport.findUnique({ where: { id: issRow.id } });
    assert.equal(updatedIss?.status, "IN_PROGRESS");
    assert.equal(updatedIss?.adminNotes, "Verified by admin E2E");
    log("9 & 10. Admin feedback moderation and issue management verified");

    // 1-6, 12, 14, 15: Full-width Desktop, Tablet, and Mobile Landing Page screenshots & overflow checks
    const lCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const lPage = await lCtx.newPage();
    lPage.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("401 (Unauthorized)")) consoleErrors.push(m.text());
    });

    await lPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await lPage.waitForSelector('[data-testid="landing-sticky-nav"]', { timeout: 10000 });
    await lPage.waitForSelector('[data-testid="tech-news-card"]', { timeout: 15000 });
    await lPage.waitForSelector('[data-testid="approved-review-card"]', { timeout: 10000 });
    await lPage.waitForSelector('[data-testid="feedback-issue-panel"]', { timeout: 10000 });

    const brokenImgs = await lPage.evaluate(() =>
      Array.from(document.querySelectorAll("img")).filter((img) => !img.complete || img.naturalWidth === 0).length
    );
    assert.equal(brokenImgs, 0, "0 broken images allowed");

    const desktopOverflow = await lPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    assert.equal(desktopOverflow, false, "Desktop landing must have 0 horizontal overflow");
    await lPage.screenshot({ path: path.join(ARTIFACT_DIR, "final_desktop.png") });

    // Tablet (768x1024)
    await lPage.setViewportSize({ width: 768, height: 1024 });
    await lPage.waitForTimeout(250);
    const tabletOverflow = await lPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    assert.equal(tabletOverflow, false, "Tablet landing must have 0 horizontal overflow");
    await lPage.screenshot({ path: path.join(ARTIFACT_DIR, "final_tablet.png") });

    // Mobile (390x844) + Dark theme
    await lPage.setViewportSize({ width: 390, height: 844 });
    await lPage.evaluate(() => {
      localStorage.setItem("examforge_theme", "dark");
      document.documentElement.classList.add("dark");
    });
    await lPage.waitForTimeout(250);
    const mobileOverflow = await lPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    assert.equal(mobileOverflow, false, "Mobile landing must have 0 horizontal overflow");
    await lPage.screenshot({ path: path.join(ARTIFACT_DIR, "final_mobile.png") });
    await lCtx.close();
    log("1-6, 12, 14, 15. Desktop, Tablet, Mobile full-width layouts & themes verified (0 overflow, 0 broken images)");

    // 13. Teacher & Admin auth still work
    for (const [u, expectedPath] of [
      [teacherUser, "/teacher"],
      [adminUser, "/admin"],
    ]) {
      const rCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const rPage = await rCtx.newPage();
      await rPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
      await rPage.fill("#email", u.email);
      await rPage.fill("#password", pass);
      await rPage.click('button[type="submit"]');
      await rPage.waitForURL((url) => url.pathname.startsWith(expectedPath), { timeout: 15000 });
      await rCtx.close();
    }
    log("13. Teacher & Admin authentication verified");

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join("; ")}`);
    log("ALL 15 FINAL FEEDBACK + FULL-WIDTH LANDING TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.issueReport.deleteMany({ where: { title: `E2E Compiler Anomaly ${ts}` } }).catch(() => {});
    await prisma.userFeedback.deleteMany({ where: { userId: studentUser.id } }).catch(() => {});
    await prisma.rulesAcceptance.deleteMany({ where: { studentId: studentUser.student.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [adminUser.id, teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("FINAL FB & FULL-WIDTH E2E FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
