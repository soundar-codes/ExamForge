import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { BENCHMARK_QUESTIONS } from "../apps/web/src/lib/coding-engine/benchmark-questions.ts";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = "http://127.0.0.1:3000";

async function run() {
  const tag = `ef3-chrome-${Date.now()}`;
  const pass = "ChromeVal#2026";
  const hash = await bcrypt.hash(pass, 6);
  let teacher, student, exam;
  const qIds = [];
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });

  try {
    teacher = await prisma.user.create({
      data: {
        email: `${tag}-t@kit.edu`,
        passwordHash: hash,
        fullName: "Chrome Val Teacher",
        role: Role.TEACHER,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    student = await prisma.user.create({
      data: {
        email: `${tag}-s@kit.edu`,
        passwordHash: hash,
        fullName: "Chrome Val Student",
        role: Role.STUDENT,
        isActive: true,
        student: {
          create: {
            rollNumber: `${tag}-R1`,
            department: "CSE",
            yearOfStudy: 3,
            section: "A",
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });

    // Seed 3 representative benchmark questions: Two Sum (Array), Reverse Linked List (ListNode), Max Depth (TreeNode)
    const selected = [BENCHMARK_QUESTIONS[0], BENCHMARK_QUESTIONS[1], BENCHMARK_QUESTIONS[3]];
    for (let i = 0; i < selected.length; i++) {
      const b = selected[i];
      const q = await prisma.question.create({
        data: {
          title: `${tag} ${b.spec.title}`,
          type: "CODING",
          difficulty: b.spec.difficulty,
          subject: "DSA",
          topic: b.spec.category,
          statement: b.spec.description,
          constraints: b.spec.constraints,
          marks: 10,
          executionMode: "FUNCTION",
          functionName: b.spec.functionName,
          parametersJson: b.spec.parameters,
          returnType: b.spec.returnType,
          dataStructures: b.spec.dataStructures,
          comparisonMode: b.spec.comparisonMode,
          diagramConfig: b.spec.diagramConfig,
          allowedLanguages: ["c", "cpp", "python", "java"],
          createdBy: { connect: { id: teacher.teacher.id } },
          testCases: {
            create: [
              ...b.samples.map((s, idx) => ({
                input: s.input,
                expectedOutput: s.expectedOutput,
                explanation: s.explanation,
                isSample: true,
                isHidden: false,
                position: idx,
              })),
              ...b.hidden.map((h, idx) => ({
                input: h.input,
                expectedOutput: h.expectedOutput,
                category: h.category,
                staffApproved: true,
                isSample: false,
                isHidden: true,
                weight: h.weight,
                position: 10 + idx,
              })),
            ],
          },
        },
      });
      qIds.push(q.id);
    }

    const now = new Date();
    exam = await prisma.exam.create({
      data: {
        title: `${tag} Chrome 4-Lang Exam`,
        examType: "CODING_ONLY",
        examMode: "CODING_ONLY",
        durationMinutes: 60,
        totalMarks: 30,
        status: "LIVE",
        isPractice: true, // Practice mode skips webcam hardware requirement in headless Chrome
        allowedLanguages: ["c", "cpp", "python", "java"],
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 3_600_000),
        createdBy: { connect: { id: teacher.teacher.id } },
        examQuestions: { create: qIds.map((id, idx) => ({ questionId: id, position: idx, marks: 10 })) },
        examStudents: { create: [{ studentId: student.student.id, accessCode: `${tag}-AC` }] },
      },
    });

    // Verify publication validator passes on qIds[0]
    const tLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.55" },
      body: JSON.stringify({ email: teacher.email, password: pass }),
    });
    const tCookie = tLogin.headers.get("set-cookie") || "";
    for (const qid of qIds) {
      const ag = await fetch(`${BASE_URL}/api/teacher/questions/${qid}/hints`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: tCookie },
        body: JSON.stringify({ action: "AUTO_GENERATE" }),
      });
      const agJson = await ag.json();
      await fetch(`${BASE_URL}/api/teacher/questions/${qid}/hints`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: tCookie },
        body: JSON.stringify({ action: "SAVE_AND_APPROVE", hintConfig: agJson.hintConfig }),
      });
    }
    const pubCheck = await fetch(`${BASE_URL}/api/teacher/questions/${qIds[0]}/publish-check`, {
      headers: { cookie: tCookie },
    });
    assert.equal(pubCheck.status, 200, "Complete question must pass publication validator");

    // Login in real Google Chrome
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.fill('input[type="email"], input[name="email"]', student.email);
    await page.fill('input[type="password"], input[name="password"]', pass);
    await Promise.all([
      page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 15000 }),
      page.click('button[type="submit"]'),
    ]);

    // Precheck -> pass & open /take
    await page.evaluate(async (exId) => {
      await fetch(`/api/student/exams/${exId}/precheck`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latencyMs: 10, downloadMbps: 50, wsConnected: true, cameraOk: true, browserOk: true, passed: true }),
      });
    }, exam.id);

    await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });

    // Test Show Hint UI + SVG Diagram
    await page.click('[data-testid="show-hint-btn"]');
    await page.waitForSelector('[data-testid="hint-panel"]', { timeout: 5000 });
    await page.click('button:has-text("Level 2: Visual Animation")');
    await page.waitForSelector('input[aria-label="Animation step timeline"]', { timeout: 5000 });
    console.log("PASS: Chrome UI Show Hint & Level 2 interactive animation verified.");

    // Test all 4 languages on Two Sum inside the actual student UI
    const twoSumSols = selected[0].solutions;
    for (const lang of ["python", "cpp", "c", "java"]) {
      await page.selectOption('[data-testid="language-selector"]', lang);
      const modalVisible = await page.locator('[data-testid="lang-switch-modal"]').isVisible().catch(() => false);
      if (modalVisible) {
        await page.locator('[data-testid="lang-switch-modal"] button').last().click();
        await page.locator('[data-testid="lang-switch-modal"]').waitFor({ state: "hidden", timeout: 5000 });
      }
      // Set Monaco value via editor instance
      await page.evaluate((code) => {
        const monaco = window.monaco;
        if (monaco?.editor) {
          const models = monaco.editor.getModels();
          if (models.length > 0) models[0].setValue(code);
        }
      }, twoSumSols[lang]);

      await page.click('button:has-text("Run Samples")');
      await page.waitForFunction(
        () => {
          const prog = document.querySelector('[data-testid="execution-progress"]');
          const el = document.querySelector('[data-testid="execution-verdict"]');
          return !prog && el && el.textContent && el.textContent.trim().length > 0;
        },
        null,
        { timeout: 90000 }
      );
      const verdict = await page.textContent('[data-testid="execution-verdict"]');
      console.log(`CHROME_UI_RUN [${lang}]: ${verdict}`);
      if (!/Sample Tests Passed/i.test(verdict || "")) {
        const panelTxt = await page.textContent('[data-testid="execution-result-panel"]').catch(() => "");
        console.log(`DETAIL [${lang}]:`, panelTxt);
      }
      assert.match(verdict || "", /Sample Tests Passed/i, `Two Sum [${lang}] must pass both samples in Chrome`);
    }

    // Submit Code in Chrome UI
    await page.click('button:has-text("Submit Code")');
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="execution-verdict"]');
        return el && /Pending/i.test(el.textContent || "");
      },
      { timeout: 15000 }
    );
    console.log("PASS: Chrome UI Submit Code persisted PENDING_EVALUATION cleanly.");
  } finally {
    await browser.close();
    if (exam) await prisma.exam.deleteMany({ where: { id: exam.id } }).catch(() => {});
    if (qIds.length) await prisma.question.deleteMany({ where: { id: { in: qIds } } }).catch(() => {});
    if (student) await prisma.user.deleteMany({ where: { id: student.id } }).catch(() => {});
    if (teacher) await prisma.user.deleteMany({ where: { id: teacher.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("CHROME VALIDATION FAILED:", err);
  process.exit(1);
});
