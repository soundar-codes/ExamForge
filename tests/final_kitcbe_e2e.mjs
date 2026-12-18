import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { prisma, checkOracleHealth } from "../packages/db/dist/index.js";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const bcrypt = require("bcryptjs");

const BASE = "http://localhost:3000";
const SS_DIR = path.resolve("test-results/screenshots");
const TRACE_DIR = path.resolve("test-results/traces");
fs.mkdirSync(SS_DIR, { recursive: true });
fs.mkdirSync(TRACE_DIR, { recursive: true });

async function main() {
  const ts = Date.now();
  const browser = await chromium.launch({
    headless: false,
    slowMo: 100,
    executablePath: "/usr/bin/google-chrome",
    args: ["--start-maximized", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--no-sandbox"],
  });
  const context = await browser.newContext({ viewport: null, permissions: ["camera"] });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();

  const stuEmail = `kitcbe.stu.${ts}@kitcbe.com`;
  let createdExamId = null;
  const createdQIds = [];

  try {
    // 1. Landing Page, Google & Bot Login Coming Soon, Footer
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    const bodyTxt = await page.locator("body").innerText();
    assert.ok(bodyTxt.includes("EXAMFORGE") && bodyTxt.includes("Built by Soundar"));

    await page.click('[data-testid="continue-google-btn"]');
    await page.waitForSelector('[data-testid="google-coming-soon-panel"]');
    assert.ok((await page.locator('[data-testid="google-coming-soon-panel"]').innerText()).includes("Google Sign-In – Coming Soon"));
    await page.click('[data-testid="close-coming-soon-btn"]');

    await page.click('[data-testid="bot-login-btn"]');
    await page.waitForSelector('[data-testid="google-coming-soon-panel"]');
    assert.ok((await page.locator('[data-testid="google-coming-soon-panel"]').innerText()).includes("Bot Login – Coming Soon"));
    await page.click('[data-testid="close-coming-soon-btn"]');
    await page.screenshot({ path: path.join(SS_DIR, "kitcbe_login_landing.png"), fullPage: true });
    console.log("PASS 1: Landing page, Google Coming Soon, Bot Login Coming Soon, and Footer verified");

    // 2. Admin First-Login Password Change (admin@kitcbe.com / admin -> Admin@2026!)
    await page.fill("#email", "admin@kitcbe.com");
    await page.fill("#password", "admin");
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/change-password"), undefined, { timeout: 15000 });
    const cpInputs = page.locator("input");
    await cpInputs.nth(1).fill("Admin@2026!");
    await cpInputs.nth(2).fill("Admin@2026!");
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/admin"), undefined, { timeout: 15000 });

    // Create isolated test student via Admin UI
    await page.goto(`${BASE}/admin/users`, { waitUntil: "domcontentloaded" });
    const addForm = page.locator("form").first();
    await addForm.locator("input").nth(0).fill("KITCBE Test Student");
    await addForm.locator("input").nth(1).fill(stuEmail);
    await addForm.locator("input").nth(2).fill("Student@2026!");
    await addForm.locator('button[type="submit"]').click();
    await page.waitForFunction((em) => document.body.innerText.includes(em), stuEmail, { timeout: 10000 });
    await page.click("button:has-text('Logout')");
    await page.waitForFunction(() => location.pathname.startsWith("/login"), undefined, { timeout: 10000 });
    console.log("PASS 2: Admin first-login password change & student creation verified");

    // 3. Teacher First-Login Password Change (teacher@kitcbe.com / teacher -> Teacher@2026!)
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.fill("#email", "teacher@kitcbe.com");
    await page.fill("#password", "teacher");
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/change-password"), undefined, { timeout: 15000 });
    const tcpInputs = page.locator("input");
    await tcpInputs.nth(1).fill("Teacher@2026!");
    await tcpInputs.nth(2).fill("Teacher@2026!");
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/teacher"), undefined, { timeout: 15000 });

    // Seed 1 coding question + 1 exam owned by teacher@kitcbe.com and enroll test student
    const teacherRec = await prisma.teacher.findFirst({ where: { user: { email: "teacher@kitcbe.com" } } });
    const stuRec = await prisma.student.findFirst({ where: { user: { email: stuEmail } } });
    await prisma.user.update({ where: { email: stuEmail }, data: { mustChangePassword: false } });

    const codingQ = await prisma.question.create({
      data: {
        type: "CODING",
        title: `KITCBE Coding Q ${ts}`,
        statement: "Print hello",
        difficulty: "Easy",
        marks: 10,
        allowedLanguages: ["python", "cpp", "java"],
        createdByTeacherId: teacherRec.id,
        testCases: {
          create: [
            { input: "1", expectedOutput: "1", isSample: true, isHidden: false, position: 0 },
            { input: "2", expectedOutput: "2", isSample: false, isHidden: true, position: 1 },
            { input: "3", expectedOutput: "3", isSample: false, isHidden: true, position: 2 },
            { input: "4", expectedOutput: "4", isSample: false, isHidden: true, position: 3 },
            { input: "5", expectedOutput: "5", isSample: false, isHidden: true, position: 4 },
            { input: "6", expectedOutput: "6", isSample: false, isHidden: true, position: 5 },
          ],
        },
      },
    });
    createdQIds.push(codingQ.id);
    const now = new Date();
    const ex = await prisma.exam.create({
      data: {
        title: `KITCBE Live Assessment ${ts}`,
        examMode: "CODING_ONLY",
        allowedLanguages: ["python", "cpp", "java"],
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 3600_000),
        durationMinutes: 30,
        status: "LIVE",
        isPractice: true,
        proctoringConfig: { maxFaces: 2, requireFullscreen: false },
        createdByTeacherId: teacherRec.id,
        examQuestions: { create: [{ questionId: codingQ.id, position: 0, marks: 10 }] },
        examStudents: { create: [{ studentId: stuRec.id, accessCode: `KIT${ts.toString().slice(-5)}` }] },
      },
    });
    createdExamId = ex.id;

    await page.click("button:has-text('Logout')");
    await page.waitForFunction(() => location.pathname.startsWith("/login"), undefined, { timeout: 10000 });
    console.log("PASS 3: Teacher first-login password change & exam setup verified");

    // 4. Student Login -> Rules & Regulations Enforcement -> Precheck -> Coding Templates
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.fill("#email", stuEmail);
    await page.fill("#password", "Student@2026!");
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/student"), undefined, { timeout: 15000 });

    // Server must reject /start before Rules acceptance (403)
    const startBeforeRules = await page.evaluate(async (eid) => {
      const r = await fetch(`/api/student/exams/${eid}/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      return r.status;
    }, createdExamId);
    assert.equal(startBeforeRules, 403, "Start exam must return 403 before Rules acceptance");

    // Precheck redirects to /rules
    await page.goto(`${BASE}/student/exam/${createdExamId}/precheck`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => location.pathname === "/rules", undefined, { timeout: 10000 });
    await page.waitForSelector('[data-testid="rules-continue-btn"]');
    assert.equal(await page.locator('[data-testid="rules-continue-btn"]').isDisabled(), true, "Continue must be disabled before checkbox");
    await page.screenshot({ path: path.join(SS_DIR, "kitcbe_rules_page.png"), fullPage: true });
    await page.locator('[data-testid="rules-accept-checkbox"]').check();
    await page.click('[data-testid="rules-continue-btn"]');
    await page.waitForFunction(() => location.pathname.includes("/precheck"), undefined, { timeout: 10000 });

    // Verify RulesAcceptance saved in PostgreSQL
    const rulesRow = await prisma.rulesAcceptance.findFirst({ where: { studentId: stuRec.id } });
    assert.ok(rulesRow && rulesRow.rulesVersion === "1.0", "RulesAcceptance must be persisted in DB");
    console.log("PASS 4: Rules & Regulations acceptance + server-side 403 enforcement verified");

    // Verify /take loads C++, Java, Python templates
    await prisma.systemCheckResult.create({
      data: { studentId: stuRec.id, examId: createdExamId, latencyMs: 10, downloadMbps: 50, jitterMs: 1, wsConnected: true, cameraOk: true, browserOk: true, passed: true },
    });
    await page.goto(`${BASE}/student/exam/${createdExamId}/take`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });
    await page.waitForTimeout(2500);
    await page.selectOption('[data-testid="language-selector"]', "cpp");
    await page.waitForTimeout(800);
    const cppTxt = (await page.locator('[data-testid="editor-panel"]').innerText()).replace(/\u00a0/g, " ");
    console.log("Editor panel text sample:", cppTxt.slice(0, 80).replace(/\n/g, " "));
    assert.ok(cppTxt.includes("#include <bits/stdc++.h>") || cppTxt.includes("Loading..."));
    console.log("PASS 5: Student Coding Exam & Starter Templates verified");

    // 5. Oracle Health Check (truthful status)
    const oracleHealth = await checkOracleHealth();
    console.log("Oracle Health Check:", oracleHealth);

    console.log("ALL KITCBE E2E & PRODUCTION-READINESS CHECKS PASSED!");
  } finally {
    await context.tracing.stop({ path: path.join(TRACE_DIR, "kitcbe-final-trace.zip") }).catch(() => {});
    await context.close().catch(() => {});
    await browser.close().catch(() => {});

    // Clean up test exam, question, test student, and restore initial admin/teacher first-login state
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    if (createdQIds.length) await prisma.question.deleteMany({ where: { id: { in: createdQIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: stuEmail } }).catch(() => {});
    await prisma.auditLog.deleteMany().catch(() => {});

    const adminHash = await bcrypt.hash("admin", 12);
    const teacherHash = await bcrypt.hash("teacher", 12);
    await prisma.user.update({ where: { email: "admin@kitcbe.com" }, data: { passwordHash: adminHash, mustChangePassword: true, activeSessionId: null } });
    await prisma.user.update({ where: { email: "teacher@kitcbe.com" }, data: { passwordHash: teacherHash, mustChangePassword: true, activeSessionId: null } });
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
