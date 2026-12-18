import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { prisma } from "../packages/db/dist/index.js";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const XLSX = require("xlsx");

const BASE = "http://localhost:3000";
const OUT_DIR = path.resolve("test-results");
const SS_DIR = path.join(OUT_DIR, "screenshots");
const TRACE_DIR = path.join(OUT_DIR, "traces");
for (const d of [OUT_DIR, SS_DIR, TRACE_DIR]) fs.mkdirSync(d, { recursive: true });

const metrics = {
  import500Ms: 0,
  import1000Ms: 0,
  concurrent2x200Ms: 0,
  results: [],
};

function logRes(name, status, detail) {
  metrics.results.push({ name, status, detail });
  console.log(`[${status}] ${name}: ${detail}`);
}

async function apiLogin(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

function makeMcqWorkbookBuffer(count, prefix, opts = {}) {
  const rows = [
    ["Question", "Option A", "Option B", "Option C", "Option D", "Correct Answer", "Type", "Marks", "Negative Marks", "Subject", "Topic", "Difficulty"],
  ];
  for (let i = 1; i <= count; i++) {
    if (opts.includeBlankBetween && i % 5 === 0) rows.push(["", "", "", "", "", "", "", "", "", "", "", ""]);
    const qText = `${prefix} Q${i} (${i % 2 === 0 ? "λ+π≤≥" : "std"}): What is ${i} + ${i}?`;
    rows.push([
      qText,
      String(i * 2),
      String(i * 2 + 1),
      String(i * 2 + 2),
      String(i * 2 + 3),
      "A",
      "MCQ_SINGLE",
      2,
      0.5,
      "Math",
      "Arithmetic",
      i % 3 === 0 ? "Hard" : "Easy",
    ]);
  }
  if (opts.includeEdgeCases) {
    rows.push(["", "A", "B", "C", "D", "A", "MCQ_SINGLE", 1, 0, "General", "General", "Easy"]); // missing question
    rows.push([`${prefix} Too Few Opts`, "OnlyOne", "", "", "", "A", "MCQ_SINGLE", 1, 0, "General", "General", "Easy"]); // <2 opts
    rows.push([`${prefix} Missing Ans`, "A1", "B1", "", "", "", "MCQ_SINGLE", 1, 0, "General", "General", "Easy"]); // missing answer
    rows.push([`${prefix} Bad Ans`, "A1", "B1", "", "", "Z", "MCQ_SINGLE", 1, 0, "General", "General", "Easy"]); // non-matching answer
    rows.push([`${prefix} Bad Marks`, "A1", "B1", "", "", "A", "MCQ_SINGLE", -5, -1, "General", "General", "Easy"]); // invalid marks
    rows.push([`${prefix} Q1 (std): What is 1 + 1?`, "2", "3", "4", "5", "A", "MCQ_SINGLE", 2, 0.5, "Math", "Arithmetic", "Easy"]); // duplicate
    rows.push([`${prefix} LongQ ${"x".repeat(1200)}`, "L".repeat(200), "M2", "M3", "M4", "A", "MCQ_SINGLE", 2, 0, "CS", "Long", "Medium"]); // very long
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "MCQs");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

async function pollMcqJob(cookie, jobId, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await fetch(`${BASE}/api/teacher/questions/mcq-import?jobId=${jobId}`, { headers: { Cookie: cookie } });
    const d = await r.json();
    if (d.job && ["COMPLETED", "PARTIAL", "FAILED"].includes(d.job.status)) return d.job;
    await new Promise((res) => setTimeout(res, 300));
  }
  throw new Error(`MCQ import job ${jobId} timed out`);
}

async function main() {
  const ts = Date.now();
  const teacher1Cookie = await apiLogin("teacher1@exam.local", "Teacher@123");
  const teacher2Cookie = await apiLogin("teacher2@exam.local", "Teacher@123");
  const createdQIds = [];
  const createdExamIds = [];
  const createdJobIds = [];

  try {
    // 1. Edge cases: Empty, unsupported .txt, bad columns
    {
      const fdEmpty = new FormData();
      fdEmpty.append("file", new Blob([""], { type: "text/csv" }), "empty.csv");
      const rEmpty = await fetch(`${BASE}/api/teacher/questions/mcq-import`, { method: "POST", headers: { Cookie: teacher1Cookie }, body: fdEmpty });
      assert.equal(rEmpty.status, 400);

      const fdTxt = new FormData();
      fdTxt.append("file", new Blob(["hello"], { type: "text/plain" }), "bad.txt");
      const rTxt = await fetch(`${BASE}/api/teacher/questions/mcq-import`, { method: "POST", headers: { Cookie: teacher1Cookie }, body: fdTxt });
      assert.equal(rTxt.status, 400);

      const fdCols = new FormData();
      fdCols.append("file", new Blob(["Foo,Bar\n1,2\n"], { type: "text/csv" }), "badcols.csv");
      const rCols = await fetch(`${BASE}/api/teacher/questions/mcq-import`, { method: "POST", headers: { Cookie: teacher1Cookie }, body: fdCols });
      assert.equal(rCols.status, 400);
      logRes("MCQ Malformed/Empty/BadCols", "PASS", "All 3 rejected with 400");
    }

    // 2. Edge cases + 1000 MCQs + Duplicate re-upload prevention
    {
      const buf1000 = makeMcqWorkbookBuffer(1000, `M1K_${ts}`, { includeBlankBetween: true, includeEdgeCases: true });
      const fd1 = new FormData();
      fd1.append("file", new Blob([buf1000], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `mcq_1000_${ts}.xlsx`);
      fd1.append("commit", "true");
      const t0 = Date.now();
      const res1 = await fetch(`${BASE}/api/teacher/questions/mcq-import`, { method: "POST", headers: { Cookie: teacher1Cookie }, body: fd1 });
      assert.equal(res1.status, 201);
      const j1 = await res1.json();
      createdJobIds.push(j1.jobId);
      const done1 = await pollMcqJob(teacher1Cookie, j1.jobId, 90_000);
      metrics.import1000Ms = Date.now() - t0;
      assert.equal(done1.createdCount, 1001, `Expected 1001 created (1000 + 1 long), got ${done1.createdCount}`);
      assert.ok(done1.failedCount >= 5, "Expected edge-case invalid rows reported as failed");
      assert.ok(done1.duplicateCount >= 1, "Expected duplicate row detected");
      createdQIds.push(...(done1.createdIdsJson || []));

      // Re-upload same file -> 409 duplicate prevented!
      const fdDup = new FormData();
      fdDup.append("file", new Blob([buf1000], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `mcq_1000_${ts}.xlsx`);
      fdDup.append("commit", "true");
      const resDup = await fetch(`${BASE}/api/teacher/questions/mcq-import`, { method: "POST", headers: { Cookie: teacher1Cookie }, body: fdDup });
      assert.equal(resDup.status, 409, "Re-uploading same file must return 409");
      logRes("MCQ 1000-Question Import + Edge Cases + Re-upload Guard", "PASS", `Created ${done1.createdCount}, Failed ${done1.failedCount}, Dups ${done1.duplicateCount} in ${metrics.import1000Ms}ms; re-upload blocked (409)`);
    }

    // 3. Simultaneous imports by 2 teachers (200 MCQs each)
    {
      const b1 = makeMcqWorkbookBuffer(200, `SIM1_${ts}`);
      const b2 = makeMcqWorkbookBuffer(200, `SIM2_${ts}`);
      const f1 = new FormData();
      f1.append("file", new Blob([b1], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `sim1_${ts}.xlsx`);
      f1.append("commit", "true");
      const f2 = new FormData();
      f2.append("file", new Blob([b2], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `sim2_${ts}.xlsx`);
      f2.append("commit", "true");

      const t0 = Date.now();
      const [r1, r2] = await Promise.all([
        fetch(`${BASE}/api/teacher/questions/mcq-import`, { method: "POST", headers: { Cookie: teacher1Cookie }, body: f1 }),
        fetch(`${BASE}/api/teacher/questions/mcq-import`, { method: "POST", headers: { Cookie: teacher2Cookie }, body: f2 }),
      ]);
      assert.equal(r1.status, 201);
      assert.equal(r2.status, 201);
      const [d1, d2] = await Promise.all([r1.json(), r2.json()]);
      createdJobIds.push(d1.jobId, d2.jobId);
      const [j1, j2] = await Promise.all([pollMcqJob(teacher1Cookie, d1.jobId), pollMcqJob(teacher2Cookie, d2.jobId)]);
      metrics.concurrent2x200Ms = Date.now() - t0;
      assert.equal(j1.createdCount, 200);
      assert.equal(j2.createdCount, 200);
      createdQIds.push(...(j1.createdIdsJson || []), ...(j2.createdIdsJson || []));
      logRes("Simultaneous 2-Teacher MCQ Imports (200+200)", "PASS", `Both completed 200/200 in ${metrics.concurrent2x200Ms}ms`);
    }

    // 4. Visible Headed Chrome Tests: 500-MCQ UI Upload -> MCQ-Only Exam -> Student MCQ Exam -> Coding Templates (C++, Java, Python)
    const buf500 = makeMcqWorkbookBuffer(500, `UI500_${ts}`);
    const file500Path = path.join(OUT_DIR, `tmp_mcq_500_${ts}.xlsx`);
    fs.writeFileSync(file500Path, buf500);

    const browser = await chromium.launch({
      headless: false,
      slowMo: 100,
      executablePath: "/usr/bin/google-chrome",
      args: ["--start-maximized", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--no-sandbox"],
    });
    const context = await browser.newContext({ viewport: null, permissions: ["camera"] });
    await context.tracing.start({ screenshots: true, snapshots: true });
    const page = await context.newPage();

    let mcqExamId = null;
    let codingExamId = null;

    try {
      // Teacher login in visible Chrome
      await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
      await page.fill('input[type="email"]', "teacher1@exam.local");
      await page.fill('input[type="password"]', "Teacher@123");
      await page.click('form button[type="submit"]');
      await page.waitForURL((u) => u.pathname.startsWith("/teacher"), { timeout: 15000 });

      // Navigate to /teacher/exams, select MCQ_ONLY mode, upload 500 MCQs
      await page.goto(`${BASE}/teacher/exams`, { waitUntil: "domcontentloaded" });
      await page.selectOption('[data-testid="exam-mode-select"]', "MCQ_ONLY");
      await page.waitForSelector('[data-testid="mcq-bulk-importer"]');

      const t500 = Date.now();
      await page.locator('[data-testid="mcq-import-file-input"]').setInputFiles(file500Path);
      await page.waitForSelector('[data-testid="mcq-import-preview"]', { timeout: 15000 });
      await page.click('[data-testid="mcq-commit-import-btn"]');
      await page.waitForFunction(
        () => document.querySelector('[data-testid="mcq-import-job-status"]')?.innerText.includes("COMPLETED (500/500"),
        undefined,
        { timeout: 60_000 }
      );
      metrics.import500Ms = Date.now() - t500;
      await page.screenshot({ path: path.join(SS_DIR, "mcq_500_imported.png") });
      logRes("Visible UI 500-MCQ Import", "PASS", `500/500 imported via UI in ${metrics.import500Ms}ms`);

      const latestMcqJob = await prisma.mcqImportJob.findFirst({ orderBy: { createdAt: "desc" } });
      if (latestMcqJob) {
        createdJobIds.push(latestMcqJob.id);
        createdQIds.push(...((latestMcqJob.createdIdsJson) || []));
      }

      // Create MCQ-Only Exam with 3 of the imported MCQs + Negative Marking
      const mcqSampleIds = ((latestMcqJob?.createdIdsJson) || []).slice(0, 3);
      const teacher = await prisma.teacher.findFirst({ where: { user: { email: "teacher1@exam.local" } } });
      const student = await prisma.student.findFirst({ where: { user: { email: "student14@exam.local" } } });
      const now = new Date();
      const mcqExam = await prisma.exam.create({
        data: {
          title: `Visible MCQ-Only Exam ${ts}`,
          examType: "Weekly Quiz",
          examMode: "MCQ_ONLY",
          negativeMarking: true,
          startTime: new Date(now.getTime() - 60_000),
          endTime: new Date(now.getTime() + 3600_000),
          durationMinutes: 30,
          status: "LIVE",
          isPractice: false,
          proctoringConfig: { maxFaces: 2, requireFullscreen: false },
          createdByTeacherId: teacher.id,
          examQuestions: {
            create: mcqSampleIds.map((qid, idx) => ({ questionId: qid, position: idx, marks: 2 })),
          },
          examStudents: {
            create: [{ studentId: student.id, accessCode: `MCQ${ts.toString().slice(-5)}` }],
          },
        },
      });
      mcqExamId = mcqExam.id;
      createdExamIds.push(mcqExamId);
      await prisma.systemCheckResult.create({
        data: { studentId: student.id, examId: mcqExamId, latencyMs: 10, downloadMbps: 50, jitterMs: 1, wsConnected: true, cameraOk: true, browserOk: true, passed: true },
      });

      // Create Coding Exam for C++, Java, Python template & code-preservation tests (using a question without custom QUESTION templates)
      const codingQ = await prisma.question.create({
        data: {
          type: "CODING",
          title: `Template Test Coding Q ${ts}`,
          statement: "Read an integer n and print n.",
          difficulty: "Easy",
          marks: 10,
          allowedLanguages: ["python", "cpp", "java"],
          createdByTeacherId: teacher.id,
          testCases: {
            create: [
              { input: "5", expectedOutput: "5", isSample: true, isHidden: false, position: 0 },
              { input: "1", expectedOutput: "1", isSample: false, isHidden: true, position: 1 },
              { input: "2", expectedOutput: "2", isSample: false, isHidden: true, position: 2 },
              { input: "3", expectedOutput: "3", isSample: false, isHidden: true, position: 3 },
              { input: "4", expectedOutput: "4", isSample: false, isHidden: true, position: 4 },
              { input: "6", expectedOutput: "6", isSample: false, isHidden: true, position: 5 },
            ],
          },
        },
      });
      createdQIds.push(codingQ.id);
      const codingExam = await prisma.exam.create({
        data: {
          title: `Visible Coding Templates Exam ${ts}`,
          examType: "Weekly Quiz",
          examMode: "CODING_ONLY",
          allowedLanguages: ["python", "cpp", "java"],
          startTime: new Date(now.getTime() - 60_000),
          endTime: new Date(now.getTime() + 3600_000),
          durationMinutes: 30,
          status: "LIVE",
          isPractice: true,
          createdByTeacherId: teacher.id,
          examQuestions: { create: [{ questionId: codingQ.id, position: 0, marks: 10 }] },
          examStudents: { create: [{ studentId: student.id, accessCode: `COD${ts.toString().slice(-5)}` }] },
        },
      });
      codingExamId = codingExam.id;
      createdExamIds.push(codingExamId);

      // Logout teacher -> Login student
      await page.click("button:has-text('Logout')");
      await page.waitForURL((u) => u.pathname.startsWith("/login"), { timeout: 10000 });
      await page.fill('input[type="email"]', "student14@exam.local");
      await page.fill('input[type="password"]', "Student@123");
      await page.click('form button[type="submit"]');
      await page.waitForURL((u) => u.pathname.startsWith("/student"), { timeout: 15000 });

      // Attend MCQ-Only Exam in visible Chrome
      await page.goto(`${BASE}/student/exam/${mcqExamId}/take`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("input[type='radio']", { timeout: 15000 });
      const hasCodeEditor = await page.locator('[data-testid="language-selector"]').count();
      assert.equal(hasCodeEditor, 0, "MCQ-Only exam must NOT show language selector or coding editor");

      // Answer Q1 (Option A = correct +2), Q2 (Option B = wrong -0.5), leave Q3 unanswered (0) -> total 1.5
      await page.locator("input[type='radio']").nth(0).check();
      await page.click("button:has-text('Next')");
      await page.waitForTimeout(300);
      await page.locator("input[type='radio']").nth(1).check();
      await page.waitForTimeout(6000); // allow autosave

      // Reload & verify answer persistence
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("input[type='radio']", { timeout: 15000 });
      const q1Checked = await page.locator("input[type='radio']").nth(0).isChecked();
      assert.equal(q1Checked, true, "Q1 MCQ answer must persist across page refresh");
      await page.screenshot({ path: path.join(SS_DIR, "mcq_only_student_ui.png") });

      // Verify /run is blocked on MCQ_ONLY exam (403)
      const attMcq = await prisma.attempt.findFirst({ where: { examId: mcqExamId } });
      const runBlocked = await page.evaluate(async (aid) => {
        const r = await fetch(`/api/student/attempts/${aid}/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questionId: "x", language: "python", code: "print(1)" }),
        });
        return r.status;
      }, attMcq.id);
      assert.equal(runBlocked, 403, "Server must reject /run on MCQ_ONLY exam");

      // Submit MCQ Exam & verify server-side score (2 - 0.5 = 1.5) & unpublished result 403
      await page.click("button:has-text('Final Submit')");
      await page.click("button:has-text('Submit Exam')");
      await page.waitForURL((u) => u.pathname === "/student", { waitUntil: "domcontentloaded", timeout: 15000 });
      const scoredAtt = await prisma.attempt.findUnique({ where: { id: attMcq.id } });
      assert.equal(scoredAtt.totalScore, 1.5, `Expected score 1.5 (+2 - 0.5), got ${scoredAtt.totalScore}`);
      const resPriv = await page.evaluate(async (eid) => (await fetch(`/api/student/exams/${eid}/result`)).status, mcqExamId);
      assert.equal(resPriv, 403, "Unpublished MCQ results must return 403");
      logRes("MCQ-Only Exam Student Flow & Scoring", "PASS", `No coding controls, refresh persisted answers, /run blocked (403), score=1.5 (+2 -0.5), unpublished result=403`);

      // Attend Coding Exam & verify C++, Java, Python templates + non-overwrite confirmation
      await page.goto(`${BASE}/student/exam/${codingExamId}/take`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });
      await page.waitForTimeout(1200);

      // Select C++ -> verify exact template
      await page.selectOption('[data-testid="language-selector"]', "cpp");
      await page.waitForTimeout(500);
      const cppCode = (await page.locator(".monaco-editor .view-lines").innerText()).replace(/\u00a0/g, " ");
      assert.ok(cppCode.includes("#include <bits/stdc++.h>") && cppCode.includes("int main()"), `Unexpected C++ template: ${cppCode}`);

      // Select Java -> verify exact template
      await page.selectOption('[data-testid="language-selector"]', "java");
      await page.waitForTimeout(500);
      const javaCode = (await page.locator(".monaco-editor .view-lines").innerText()).replace(/\u00a0/g, " ");
      assert.ok(javaCode.includes("public class Main") && javaCode.includes("public static void main(String[] args)"), `Unexpected Java template: ${javaCode}`);

      // Select Python -> verify exact template
      await page.selectOption('[data-testid="language-selector"]', "python");
      await page.waitForTimeout(500);
      const pyCode = (await page.locator(".monaco-editor .view-lines").innerText()).replace(/\u00a0/g, " ");
      assert.ok(pyCode.includes("def main():") && pyCode.includes('if __name__ == "__main__":'), `Unexpected Python template: ${pyCode}`);
      await page.screenshot({ path: path.join(SS_DIR, "coding_templates_verified.png") });

      // Write custom code -> switch language -> verify confirmation modal prevents silent overwrite!
      await page.locator(".monaco-editor").click();
      await page.keyboard.type("\n# custom_student_code\n");
      await page.waitForTimeout(300);
      await page.selectOption('[data-testid="language-selector"]', "cpp");
      await page.waitForSelector('[data-testid="lang-switch-modal"]', { timeout: 5000 });
      await page.screenshot({ path: path.join(SS_DIR, "coding_lang_switch_confirm.png") });
      await page.click('[data-testid="lang-switch-modal"] button:has-text("Cancel")');
      const preservedCode = (await page.locator(".monaco-editor .view-lines").innerText()).replace(/\u00a0/g, " ");
      assert.ok(preservedCode.includes("custom_student_code"), "Custom student code must be preserved on Cancel");
      logRes("Coding Templates (C++, Java, Python) & Switch Guard", "PASS", "All 3 templates verified; custom code protected by confirmation modal");
    } finally {
      await context.tracing.stop({ path: path.join(TRACE_DIR, "mcq-templates-trace.zip") }).catch(() => {});
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
      if (fs.existsSync(file500Path)) fs.unlinkSync(file500Path);
    }
  } finally {
    for (const eid of createdExamIds) await prisma.exam.delete({ where: { id: eid } }).catch(() => {});
    for (let i = 0; i < createdQIds.length; i += 200) {
      await prisma.question.deleteMany({ where: { id: { in: createdQIds.slice(i, i + 200) } } }).catch(() => {});
    }
    if (createdJobIds.length) {
      await prisma.mcqImportJob.deleteMany({ where: { id: { in: createdJobIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }

  fs.writeFileSync(path.join(OUT_DIR, "mcq_templates_metrics.json"), JSON.stringify(metrics, null, 2));
  console.log("\nALL MCQ & CODING TEMPLATE E2E TESTS PASSED!");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
