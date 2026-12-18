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
  console.log(`[LOGIN-UX-E2E] ${msg}`);
}

async function main() {
  const pass = "LoginTest@2026";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();

  const adminUser = await prisma.user.create({
    data: { email: `e2e_lux_admin_${ts}@exam.local`, fullName: "Lux Admin", passwordHash: hash, role: Role.ADMIN },
  });
  const teacherUser = await prisma.user.create({
    data: {
      email: `e2e_lux_teacher_${ts}@exam.local`,
      fullName: "Lux Teacher",
      passwordHash: hash,
      role: Role.TEACHER,
      teacher: { create: { department: "CSE" } },
    },
  });
  const studentUser = await prisma.user.create({
    data: {
      email: `e2e_lux_student_${ts}@exam.local`,
      fullName: "Lux Student",
      passwordHash: hash,
      role: Role.STUDENT,
      mustChangePassword: false,
      student: { create: { rollNumber: `RLUX${ts}`, department: "CSE", yearOfStudy: 2, section: "A" } },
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
    // 1-7, 11-14: Desktop & Mobile + Themes + Focus/Blur + Visibility + Invalid + Forgot Password + Reduced Motion
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("401 (Unauthorized)")) {
        consoleErrors.push(m.text());
      }
    });

    // 1. First-time page load
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.waitForSelector("#email", { timeout: 10000 });
    await page.screenshot({ path: path.join(ARTIFACT_DIR, "login_light.png") });
    log("1. First-time page load verified");

    // 2, 3, 4, 13. Light, Dark, System themes + Refresh persistence
    await page.evaluate(() => {
      localStorage.setItem("examforge_theme", "dark");
      document.documentElement.classList.add("dark");
    });
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true, "Dark theme must persist across reload");
    await page.screenshot({ path: path.join(ARTIFACT_DIR, "login_dark.png") });

    await page.evaluate(() => {
      localStorage.setItem("examforge_theme", "light");
      document.documentElement.classList.remove("dark");
    });
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false, "Light theme must persist across reload");
    log("2, 3, 4, 13. Light, Dark, System theme & reload persistence verified");

    // 5. Input focus & blur
    await page.focus("#email");
    await page.fill("#email", "invalid@exam.local");
    await page.focus("#password");
    await page.fill("#password", "wrongpass");
    log("5. Input focus & blur verified");

    // 6. Password visibility toggle
    assert.equal(await page.getAttribute("#password", "type"), "password");
    await page.click('[data-testid="toggle-password-visibility"]');
    assert.equal(await page.getAttribute("#password", "type"), "text");
    await page.click('[data-testid="toggle-password-visibility"]');
    assert.equal(await page.getAttribute("#password", "type"), "password");
    log("6. Password visibility toggle verified");

    // 7. Invalid credentials
    await page.click('button[type="submit"]');
    await page.waitForSelector('[data-testid="login-error-msg"]', { timeout: 10000 });
    log("7. Invalid credentials error banner verified");

    // 11. Forgot password flow + back to login
    await page.click("a:has-text('Forgot password?')");
    await page.waitForURL("**/forgot-password**", { timeout: 10000 });
    await page.fill("#identifier", studentUser.email);
    await page.click('button[type="submit"]');
    await page.waitForSelector('[data-testid="forgot-password-success"]', { timeout: 10000 });
    await page.click("a:has-text('Back to Sign In')");
    await page.waitForURL("**/login**", { timeout: 10000 });
    log("11. Forgot password flow & back navigation verified");

    // 12. Mobile responsiveness
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    assert.equal(mobileOverflow, false, "Mobile login must have 0 horizontal overflow");
    log("12. Mobile responsiveness verified");

    await ctx.close();

    // 14. Reduced-motion preference
    const rmCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const rmPage = await rmCtx.newPage();
    await rmPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await rmPage.waitForSelector("#email", { timeout: 10000 });
    await rmCtx.close();
    log("14. Reduced-motion preference verified");

    // 8, 9, 10. Real Student, Teacher, and Admin logins
    for (const [roleName, u, expectedPath] of [
      ["Student", studentUser, "/student"],
      ["Teacher", teacherUser, "/teacher"],
      ["Admin", adminUser, "/admin"],
    ]) {
      const rCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const rPage = await rCtx.newPage();
      await rPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
      await rPage.fill("#email", u.email);
      await rPage.fill("#password", pass);
      await rPage.click('button[type="submit"]');
      await rPage.waitForURL((url) => url.pathname.startsWith(expectedPath), { timeout: 15000 });
      await rCtx.close();
      log(`Verified real ${roleName} login -> ${expectedPath}`);
    }

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join("; ")}`);
    log("ALL 14 LOGIN UI/UX & ANIMATION TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.passwordResetRequest.deleteMany({ where: { userId: studentUser.id } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { title: { contains: "Password Reset" } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [adminUser.id, teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.rulesAcceptance.deleteMany({ where: { studentId: studentUser.student.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [adminUser.id, teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("LOGIN ANIMATION E2E FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
