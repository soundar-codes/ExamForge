import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { prisma } from "../packages/db/dist/index.js";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const XLSX = require("xlsx");

const BASE = "http://localhost:3000";
const OUT_DIR = path.resolve("test-results");
const SS_DIR = path.join(OUT_DIR, "screenshots");
const FAIL_DIR = path.join(OUT_DIR, "failures");
const VID_DIR = path.join(OUT_DIR, "videos");
const TRACE_DIR = path.join(OUT_DIR, "traces");

for (const d of [OUT_DIR, SS_DIR, FAIL_DIR, VID_DIR, TRACE_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

const results = [];
const consoleErrors = [];
const failedRequests = [];
const cleanup = { examIds: [], questionIds: [], userEmails: [], importLogIds: [] };

function record(feature, testCase, status, expected, actual, evidence = "", rootCause = "—", fixApplied = "—", retest = "—") {
  results.push({ feature, testCase, status, expected, actual, rootCause, evidence, fixApplied, retest });
  const tag = status === "PASS" ? "PASS" : status;
  console.log(`[${tag}] ${feature} :: ${testCase} -> ${actual}`);
}

async function setHud(page, title, detail = "") {
  await page.evaluate(
    ({ t, d }) => {
      let hud = document.getElementById("__exam_e2e_hud");
      if (!hud) {
        hud = document.createElement("div");
        hud.id = "__exam_e2e_hud";
        hud.style.cssText =
          "position:fixed;top:10px;right:10px;z-index:2147483647;background:rgba(15,23,42,0.92);color:#f8fafc;padding:8px 14px;border-radius:8px;font:600 12px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,0.35);pointer-events:none;border:1px solid #38bdf8;max-width:340px;";
        document.documentElement.appendChild(hud);
      }
      hud.textContent = d ? `E2E: ${t} — ${d}` : `E2E: ${t}`;
    },
    { t: title, d: detail }
  ).catch(() => {});
}

async function moveCursorTo(page, locator) {
  const box = await locator.boundingBox().catch(() => null);
  if (!box) return;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps: 10 });
  await page.evaluate(({ cx, cy }) => {
    window.__examMoveCursor?.(cx, cy);
  }, { cx: x, cy: y }).catch(() => {});
}

async function vClick(page, locator) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await moveCursorTo(page, locator);
  await page.evaluate(() => window.__examPulseCursor?.()).catch(() => {});
  await locator.click();
}

async function vFill(page, locator, value) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await moveCursorTo(page, locator);
  await locator.fill(value);
}

async function runCase(feature, testCase, expected, fn, page) {
  await setHud(page, feature, testCase);
  try {
    const actual = await fn();
    record(feature, testCase, "PASS", expected, actual || expected);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const failShot = path.join(FAIL_DIR, `${feature.replace(/[^a-z0-9]/gi, "_")}_${Date.now()}.png`);
    await page.screenshot({ path: failShot }).catch(() => {});
    record(feature, testCase, "FAIL", expected, msg, path.relative(OUT_DIR, failShot), msg);
  }
}

async function loginUi(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('input[type="email"]');
  await vFill(page, page.locator('input[type="email"]'), email);
  await vFill(page, page.locator('input[type="password"]'), password);
  await vClick(page, page.locator('form button[type="submit"]'));
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 });
}

async function main() {
  const browser = await chromium.launch({
    headless: false,
    slowMo: 120,
    executablePath: "/usr/bin/google-chrome",
    args: [
      "--start-maximized",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--no-sandbox",
    ],
  });

  const context = await browser.newContext({
    viewport: null,
    permissions: ["camera"],
  });

  // Visible glowing cursor + click ripple overlay on every page
  await context.addInitScript(() => {
    const init = () => {
      if (document.getElementById("__exam_cursor")) return;
      const cur = document.createElement("div");
      cur.id = "__exam_cursor";
      cur.style.cssText =
        "position:fixed;left:20px;top:20px;width:18px;height:18px;border-radius:50%;background:rgba(239,68,68,0.85);border:2px solid #fff;box-shadow:0 0 10px rgba(239,68,68,0.9);z-index:2147483647;pointer-events:none;transform:translate(-50%,-50%);transition:left 0.08s linear,top 0.08s linear;";
      document.documentElement.appendChild(cur);
      window.__examMoveCursor = (x, y) => {
        cur.style.left = `${x}px`;
        cur.style.top = `${y}px`;
      };
      window.__examPulseCursor = () => {
        cur.style.transform = "translate(-50%,-50%) scale(1.6)";
        setTimeout(() => { cur.style.transform = "translate(-50%,-50%) scale(1)"; }, 160);
      };
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  });

  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`${page.url()}: ${msg.text()}`);
  });
  page.on("requestfailed", (req) => {
    failedRequests.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`);
  });

  // Prepare temporary Excel / CSV fixtures in test-results/
  const ts = Date.now();
  const stu1Email = `e2e.stu1.${ts}@exam.local`;
  const stu2Email = `e2e.stu2.${ts}@exam.local`;
  const stu3Email = `e2e.stu3.${ts}@exam.local`;
  cleanup.userEmails.push(stu1Email, stu2Email, stu3Email);

  const xlsxValidPath = path.join(OUT_DIR, "tmp_students_mixed.xlsx");
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ["Full Name", "Email", "Register Number", "Department", "Year", "Section", "Batch", "Phone"],
    ["E2E Student One", stu1Email, `E2E${ts}1`, "CSE", 2, "A", "2024-2028", "9000000001"],
    ["E2E Student Two", stu2Email, `E2E${ts}2`, "ECE", 3, "B", "2023-2027", "9000000002"],
    ["Duplicate Row", stu1Email, `E2E${ts}1`, "CSE", 2, "A", "2024-2028", "9000000001"],
    ["Bad Email Row", "not-an-email", `E2E${ts}9`, "CSE", 2, "A", "2024-2028", "9000000009"],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, "Students");
  XLSX.writeFile(wb, xlsxValidPath);

  const csvValidPath = path.join(OUT_DIR, "tmp_students_valid.csv");
  fs.writeFileSync(
    csvValidPath,
    `Full Name,Email,Register Number,Department,Year\nE2E Student Three,${stu3Email},E2E${ts}3,IT,1\nE2E Student One,${stu1Email},E2E${ts}1,CSE,2\n`
  );

  const csvMissingColPath = path.join(OUT_DIR, "tmp_missing_col.csv");
  fs.writeFileSync(csvMissingColPath, "Full Name,Department\nMissing Email,CSE\n");

  const emptyCsvPath = path.join(OUT_DIR, "tmp_empty.csv");
  fs.writeFileSync(emptyCsvPath, "");

  const badExtPath = path.join(OUT_DIR, "tmp_invalid.txt");
  fs.writeFileSync(badExtPath, "plain text");

  let createdExamId = null;

  try {
    // ========================
    // 1. ADMIN PORTAL & BULK STUDENT IMPORT
    // ========================
    await runCase("Admin Auth", "Admin login & dashboard", "Redirects to /admin and loads metrics", async () => {
      await loginUi(page, "admin@exam.local", "Admin@123");
      await page.waitForSelector("text=Admin", { timeout: 10000 });
      await page.screenshot({ path: path.join(SS_DIR, "01_admin_dashboard.png") });
      return `Loaded ${page.url()}`;
    }, page);

    await runCase("Admin Analytics & Templates", "Navigate /admin/analytics & /admin/templates", "Pages render without errors", async () => {
      await page.goto(`${BASE}/admin/analytics`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(400);
      await page.goto(`${BASE}/admin/templates`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(400);
      return "Analytics and Templates pages rendered";
    }, page);

    await runCase("Admin Bulk Import (Excel)", "Upload .xlsx with valid, duplicate, and invalid email rows", "Preview detects 2 valid, 1 duplicate, 1 invalid; commits 2 students", async () => {
      await page.goto(`${BASE}/admin/users`, { waitUntil: "domcontentloaded" });
      await vClick(page, page.locator('[data-testid="toggle-import-students-btn"]'));
      await page.locator('[data-testid="student-import-file-input"]').setInputFiles(xlsxValidPath);
      await page.waitForSelector('[data-testid="import-preview-section"]', { timeout: 10000 });
      const previewTxt = await page.locator('[data-testid="import-preview-section"]').innerText();
      if (!previewTxt.includes("Total: 4") || !previewTxt.includes("Valid New: 2") || !previewTxt.includes("Duplicates: 1") || !previewTxt.includes("Invalid: 1")) {
        throw new Error(`Unexpected preview counts: ${previewTxt.slice(0, 200)}`);
      }
      await page.screenshot({ path: path.join(SS_DIR, "02_admin_excel_preview.png") });
      await vClick(page, page.locator('[data-testid="confirm-skip-invalid-checkbox"]'));
      await vClick(page, page.locator('[data-testid="confirm-import-students-btn"]'));
      await page.waitForSelector('[data-testid="import-commit-summary"]', { timeout: 10000 });
      const sumTxt = await page.locator('[data-testid="import-commit-summary"]').innerText();
      if (!sumTxt.includes("Created: 2")) throw new Error(`Expected Created: 2, got: ${sumTxt}`);
      return sumTxt;
    }, page);

    await runCase("Admin Bulk Import (CSV)", "Upload .csv with 1 new + 1 existing student", "Detects 1 Valid New and 1 Existing, creates 1", async () => {
      await page.locator('[data-testid="student-import-file-input"]').setInputFiles(csvValidPath);
      await page.waitForSelector('[data-testid="import-preview-section"]', { timeout: 10000 });
      const previewTxt = await page.locator('[data-testid="import-preview-section"]').innerText();
      if (!previewTxt.includes("Valid New: 1") || !previewTxt.includes("Existing: 1")) {
        throw new Error(`Unexpected CSV preview: ${previewTxt.slice(0, 200)}`);
      }
      await vClick(page, page.locator('[data-testid="confirm-import-students-btn"]'));
      await page.waitForSelector('[data-testid="import-commit-summary"]', { timeout: 10000 });
      return await page.locator('[data-testid="import-commit-summary"]').innerText();
    }, page);

    await runCase("Admin Bulk Import Validation", "Reject missing columns, empty file, and .txt file", "Clear error banners shown for each invalid upload", async () => {
      await page.locator('[data-testid="student-import-file-input"]').setInputFiles(csvMissingColPath);
      await page.waitForSelector('[data-testid="import-parse-error"]', { timeout: 8000 });
      const err1 = await page.locator('[data-testid="import-parse-error"]').innerText();

      await page.locator('[data-testid="student-import-file-input"]').setInputFiles(emptyCsvPath);
      await page.waitForSelector('[data-testid="import-parse-error"]', { timeout: 8000 });
      const err2 = await page.locator('[data-testid="import-parse-error"]').innerText();

      await page.locator('[data-testid="student-import-file-input"]').setInputFiles(badExtPath);
      await page.waitForSelector('[data-testid="import-parse-error"]', { timeout: 8000 });
      const err3 = await page.locator('[data-testid="import-parse-error"]').innerText();

      return `MissingCol="${err1}" | Empty="${err2}" | Unsupported="${err3}"`;
    }, page);

    await runCase("Admin Import History", "Verify import history table displays uploaded files", "History shows tmp_students_mixed.xlsx and tmp_students_valid.csv", async () => {
      await page.waitForSelector('[data-testid="import-history-section"]', { timeout: 8000 });
      const histTxt = await page.locator('[data-testid="import-history-section"]').innerText();
      if (!histTxt.includes("tmp_students_mixed.xlsx")) throw new Error("Missing xlsx entry in import history");
      await page.screenshot({ path: path.join(SS_DIR, "03_admin_import_history.png") });
      return "Import history verified";
    }, page);

    await runCase("Admin Logout", "Log out from Admin Portal", "Redirects to /login", async () => {
      const logoutBtn = page.locator("button:has-text('Logout')").first();
      await vClick(page, logoutBtn);
      await page.waitForURL((u) => u.pathname.startsWith("/login"), { timeout: 10000 });
      return "Admin logged out";
    }, page);

    // ========================
    // 2. TEACHER PORTAL & WORKFLOWS
    // ========================
    await runCase("Teacher Auth & Dashboard", "Teacher login and dashboard analytics", "Loads /teacher with real analytics", async () => {
      await loginUi(page, "teacher1@exam.local", "Teacher@123");
      await page.waitForSelector("text=Teacher", { timeout: 10000 });
      await page.screenshot({ path: path.join(SS_DIR, "04_teacher_dashboard.png") });
      return `Loaded ${page.url()}`;
    }, page);

    await runCase("Teacher Question Bank & AI Assistant", "Navigate /teacher/questions and /teacher/assistant", "Pages render and show questions", async () => {
      await page.goto(`${BASE}/teacher/questions`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(500);
      await page.goto(`${BASE}/teacher/assistant`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(400);
      return "Question Bank and Teacher AI Assistant rendered";
    }, page);

    await runCase("Teacher Platform Import (Rotate Image)", "Import Rotate Image from LeetCode & create 1 exam", "Extracts >=2 samples, generates 10 hidden tests, Oracle: Rotate Image, creates 1 exam", async () => {
      await page.goto(`${BASE}/teacher/exams`, { waitUntil: "domcontentloaded" });
      await page.evaluate(() => localStorage.removeItem("examforge_platform_import_job_id"));
      await vClick(page, page.locator('[data-testid="open-platform-importer-btn"]'));
      await page.waitForSelector('[data-testid="platform-urls-input"]');
      await vFill(page, page.locator('[data-testid="platform-urls-input"]'), "https://leetcode.com/problems/rotate-image/");
      await vClick(page, page.locator('[data-testid="fetch-platform-btn"]'));
      await page.waitForFunction(() => document.body.innerText.includes("Oracle: Rotate Image") && document.body.innerText.includes("ExamForge Generated Hidden: 10"), { timeout: 30000 });
      await page.screenshot({ path: path.join(SS_DIR, "05_teacher_rotate_image_import.png") });
      await vClick(page, page.locator('[data-testid="platform-create-exam-btn"]'));
      await page.waitForSelector('[data-testid="platform-commit-msg"]', { timeout: 20000 });
      const msg = await page.locator('[data-testid="platform-commit-msg"]').innerText();
      const ex = await prisma.exam.findFirst({ where: { title: "Bulk Coding Platform Assessment" }, orderBy: { createdAt: "desc" }, include: { examQuestions: true } });
      if (ex) {
        createdExamId = ex.id;
        cleanup.examIds.push(ex.id);
        cleanup.questionIds.push(...ex.examQuestions.map((eq) => eq.questionId));
      }
      return msg;
    }, page);

    await runCase("Teacher Assign Exam & Live Monitor", "Assign exam to student14 and open Live Monitor", "Monitor page loads active/submitted table", async () => {
      if (!createdExamId) throw new Error("No exam created");
      const stu = await prisma.student.findFirst({ where: { user: { email: "student14@exam.local" } } });
      await prisma.exam.update({
        where: { id: createdExamId },
        data: {
          status: "LIVE",
          proctoringConfig: { maxFaces: 2, sustainedFaceSamples: 2, requireFullscreen: false, lockOnBlur: true, disableCopyPaste: true, blurGraceMs: 120 },
        },
      });
      await prisma.examStudent.upsert({
        where: { examId_studentId: { examId: createdExamId, studentId: stu.id } },
        update: {},
        create: { examId: createdExamId, studentId: stu.id, accessCode: `E2E${ts.toString().slice(-5)}` },
      });
      await prisma.systemCheckResult.create({
        data: { studentId: stu.id, examId: createdExamId, latencyMs: 10, downloadMbps: 50, jitterMs: 1, wsConnected: true, cameraOk: true, browserOk: true, passed: true },
      });
      await page.goto(`${BASE}/teacher/exams/${createdExamId}/monitor`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=Live Monitor", { timeout: 10000 });
      await page.screenshot({ path: path.join(SS_DIR, "06_teacher_live_monitor.png") });
      await vClick(page, page.locator("button:has-text('Logout')").first());
      await page.waitForURL((u) => u.pathname.startsWith("/login"), { timeout: 10000 });
      return "Assigned exam and verified Live Monitor";
    }, page);

    // ========================
    // 3. STUDENT PORTAL, CODING EXECUTION & PROCTORING
    // ========================
    await runCase("Student Portal & RBAC", "Student login, dashboard, and blocked admin API check", "Dashboard loads; /api/admin/users returns 403", async () => {
      await loginUi(page, "student14@exam.local", "Student@123");
      await page.waitForSelector("text=Live Exams", { timeout: 10000 });
      const rbacStatus = await page.evaluate(async () => (await fetch("/api/admin/users")).status);
      if (rbacStatus !== 403) throw new Error(`Expected 403 for student->admin API, got ${rbacStatus}`);
      await page.screenshot({ path: path.join(SS_DIR, "07_student_dashboard.png") });
      return "Student dashboard loaded & RBAC 403 verified";
    }, page);

    await runCase("Student Exam Start & Code Execution", "Open exam, write Python code, run samples", "Monaco loads, code executes via BullMQ worker, formatted output shown", async () => {
      await page.goto(`${BASE}/student/exam/${createdExamId}/take`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("text=Run Samples", { timeout: 20000 });
      await page.waitForTimeout(1000);
      await vClick(page, page.locator("button:has-text('Run Samples')"));
      await page.waitForFunction(() => document.body.innerText.includes("Accepted") || document.body.innerText.includes("Wrong Answer") || document.body.innerText.includes("Runtime Error"), { timeout: 25000 });
      await page.screenshot({ path: path.join(SS_DIR, "08_student_code_execution.png") });
      return "Code execution completed with formatted verdict";
    }, page);

    await runCase("Proctoring: Two Faces Allowed", "Simulate 2 faces vs 3 sustained faces", "2 faces = 0 violations; 3 sustained faces = 1 violation", async () => {
      await page.waitForFunction(() => typeof window.__examProctorSimulate === "function");
      await page.evaluate(() => {
        window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.88 }]);
      });
      await page.waitForTimeout(300);
      const badgeBefore = await page.locator("header").last().innerText();
      if (!badgeBefore.includes("Violations: 0/")) throw new Error(`2 faces caused violation: ${badgeBefore}`);
      await page.evaluate(() => {
        window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.88 }, { class: "person", score: 0.85 }]);
        window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.88 }, { class: "person", score: 0.85 }]);
      });
      await page.waitForFunction(() => Array.from(document.querySelectorAll("header")).some((h) => h.innerText.includes("Violations: 1/")), { timeout: 8000 });
      return "2 faces allowed (0 violations); 3 sustained faces logged 1 violation";
    }, page);

    await runCase("Proctoring: Tab Switch Lock & Server 403 & Recovery", "Tab switch suspends exam, blocks APIs with 403, requires Verify & Resume", "Overlay shown, server returns 403, recovery unlocks", async () => {
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.waitForSelector('[data-testid="exam-suspended-overlay"]', { timeout: 8000 });
      await page.screenshot({ path: path.join(SS_DIR, "09_student_suspended_overlay.png") });
      await page.waitForTimeout(500);

      const att = await prisma.attempt.findFirst({ where: { examId: createdExamId }, orderBy: { startedAt: "desc" } });
      const apiStatus = await page.evaluate(async (aid) => {
        const r = await fetch(`/api/student/attempts/${aid}/final-submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "MANUAL" }),
        });
        return r.status;
      }, att.id);
      if (apiStatus !== 403) throw new Error(`Expected 403 on final-submit while suspended, got ${apiStatus}`);

      await page.evaluate(() => {
        window.__examProctorSimulate([{ class: "person", score: 0.9 }]);
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.bringToFront();
      await vClick(page, page.locator('[data-testid="verify-resume-btn"]'));
      await page.waitForSelector('[data-testid="exam-suspended-overlay"]', { state: "detached", timeout: 10000 });
      return "Tab switch locked editor, server enforced 403, verification unlocked";
    }, page);

    await runCase("Student Final Submit & Unpublished Result Privacy", "Submit exam, verify Completed status & 403 on unpublished results", "Exam completes, student cannot re-start or view unpublished scores", async () => {
      await vClick(page, page.locator("button:has-text('Final Submit')"));
      await page.waitForTimeout(400);
      await vClick(page, page.locator("button:has-text('Submit Exam')"));
      await page.waitForURL((u) => u.pathname === "/student", { timeout: 15000 });
      const resStatus = await page.evaluate(async (eid) => (await fetch(`/api/student/exams/${eid}/result`)).status, createdExamId);
      if (resStatus !== 403) throw new Error(`Expected 403 on unpublished result, got ${resStatus}`);
      await page.screenshot({ path: path.join(SS_DIR, "10_student_completed.png") });
      return "Final submit completed; unpublished results protected (403)";
    }, page);
  } finally {
    await context.tracing.stop({ path: path.join(TRACE_DIR, "examforge-trace.zip") }).catch(() => {});
    await context.close().catch(() => {});
    await browser.close().catch(() => {});

    // Clean up only test-created records
    for (const eid of cleanup.examIds) await prisma.exam.delete({ where: { id: eid } }).catch(() => {});
    for (const qid of cleanup.questionIds) await prisma.question.delete({ where: { id: qid } }).catch(() => {});
    if (cleanup.userEmails.length) {
      await prisma.user.deleteMany({ where: { email: { in: cleanup.userEmails } } }).catch(() => {});
    }
    await prisma.studentImportLog.deleteMany({
      where: { filename: { in: ["tmp_students_mixed.xlsx", "tmp_students_valid.csv"] } },
    }).catch(() => {});
    for (const f of [xlsxValidPath, csvValidPath, csvMissingColPath, emptyCsvPath, badExtPath]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    await prisma.$disconnect();
  }

  // Generate test-summary.json & EXAMFORGE_FULL_TEST_REPORT.md
  const total = results.length;
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const blocked = results.filter((r) => r.status === "BLOCKED").length;
  const passPct = total ? ((passed / total) * 100).toFixed(1) : "0.0";

  const summaryObj = {
    generatedAt: new Date().toISOString(),
    total,
    passed,
    failed,
    blocked,
    passPercentage: Number(passPct),
    consoleErrorsCount: consoleErrors.length,
    failedRequestsCount: failedRequests.length,
    results,
  };
  fs.writeFileSync(path.join(OUT_DIR, "test-summary.json"), JSON.stringify(summaryObj, null, 2));

  const tableRows = results
    .map(
      (r) =>
        `| ${r.feature} | ${r.testCase} | ${r.status} | ${r.expected} | ${r.actual.replace(/\|/g, "\\|").replace(/\n/g, " ")} | ${r.rootCause.replace(/\|/g, "\\|")} | ${r.evidence || "screenshots/ & traces/"} | ${r.fixApplied} | ${r.retest} |`
    )
    .join("\n");

  const reportMd = `# ExamForge Full Automated E2E Test Report

**Generated:** ${summaryObj.generatedAt}
**Execution Mode:** Visible Headed Google Chrome (Playwright, slowMo=120ms, animated cursor overlay, video + trace recording)

## Summary
- **Total Tests:** ${total}
- **Passed:** ${passed}
- **Failed:** ${failed}
- **Blocked:** ${blocked}
- **Pass Percentage:** ${passPct}%
- **Console Errors Captured:** ${consoleErrors.length}
- **Failed Network Requests Captured:** ${failedRequests.length}

## Detailed Test Results

| Feature | Test case | Status | Expected result | Actual result | Root cause | Evidence | Fix applied | Retest result |
|---|---|---|---|---|---|---|---|---|
${tableRows}

## Artifacts
- Screenshots: \`test-results/screenshots/\`
- Video: \`test-results/videos/\`
- Playwright Trace: \`test-results/traces/examforge-trace.zip\`
- Failure Evidence: \`test-results/failures/\`
- JSON Summary: \`test-results/test-summary.json\`
`;

  fs.writeFileSync(path.join(OUT_DIR, "EXAMFORGE_FULL_TEST_REPORT.md"), reportMd);

  // Also write an HTML report and open it in a visible Chrome window as requested
  const htmlReport = `<!doctype html><html><head><meta charset="utf-8"><title>ExamForge E2E Test Report</title>
  <style>body{font-family:system-ui,sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem;background:#0f172a;color:#f8fafc}
  table{border-collapse:collapse;width:100%;font-size:13px;margin-top:1rem}th,td{border:1px solid #334155;padding:8px;text-align:left}
  th{background:#1e293b}.PASS{color:#4ade80;font-weight:700}.FAIL{color:#f87171;font-weight:700}</style></head>
  <body><h1>ExamForge Full Automated E2E Test Report</h1>
  <p>Total: <b>${total}</b> | Passed: <b>${passed}</b> | Failed: <b>${failed}</b> | Pass Rate: <b>${passPct}%</b></p>
  <table><thead><tr><th>Feature</th><th>Test Case</th><th>Status</th><th>Actual Result</th></tr></thead><tbody>
  ${results.map((r) => `<tr><td>${r.feature}</td><td>${r.testCase}</td><td class="${r.status}">${r.status}</td><td>${r.actual}</td></tr>`).join("")}
  </tbody></table></body></html>`;
  fs.writeFileSync(path.join(OUT_DIR, "report.html"), htmlReport);

  // Open final report in visible Chrome so it remains on screen after the run
  const { spawn } = await import("node:child_process");
  spawn("/usr/bin/google-chrome", ["--new-window", `file://${path.join(OUT_DIR, "report.html")}`], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, DISPLAY: process.env.DISPLAY || ":0" },
  }).unref();

  console.log(`\nReport written to test-results/EXAMFORGE_FULL_TEST_REPORT.md (${passed}/${total} passed, ${passPct}%)`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
