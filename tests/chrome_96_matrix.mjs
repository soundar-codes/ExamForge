import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { BENCHMARK_QUESTIONS } from "../apps/web/src/lib/coding-engine/benchmark-questions.ts";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = "http://127.0.0.1:3000";

async function main() {
  const tag = `ef3-96-${Date.now()}`;
  const pass = "Matrix96#2026";
  const hash = await bcrypt.hash(pass, 6);
  let teacher, student, exam;
  const qIds = [];
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });

  try {
    teacher = await prisma.user.create({
      data: {
        email: `${tag}-t@kit.edu`,
        passwordHash: hash,
        fullName: "Matrix Teacher",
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
        fullName: "Matrix Student",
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

    for (let i = 0; i < BENCHMARK_QUESTIONS.length; i++) {
      const b = BENCHMARK_QUESTIONS[i];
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
          customCheckerConfig: b.spec.designMethods ? { designMethods: b.spec.designMethods } : undefined,
          allowedLanguages: ["c", "cpp", "python", "java"],
          createdBy: { connect: { id: teacher.teacher.id } },
          testCases: {
            create: b.samples.map((s, idx) => ({
              input: s.input,
              expectedOutput: s.expectedOutput,
              explanation: s.explanation,
              isSample: true,
              isHidden: false,
              position: idx,
            })),
          },
        },
      });
      qIds.push(q.id);
    }

    const now = new Date();
    exam = await prisma.exam.create({
      data: {
        title: `${tag} 96-Run Exam`,
        examType: "CODING_ONLY",
        examMode: "CODING_ONLY",
        durationMinutes: 120,
        totalMarks: 120,
        status: "LIVE",
        isPractice: true,
        allowedLanguages: ["c", "cpp", "python", "java"],
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 7_200_000),
        createdBy: { connect: { id: teacher.teacher.id } },
        examQuestions: { create: qIds.map((id, idx) => ({ questionId: id, position: idx, marks: 10 })) },
        examStudents: { create: [{ studentId: student.student.id, accessCode: `${tag}-AC` }] },
      },
    });

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.fill('input[type="email"], input[name="email"]', student.email);
    await page.fill('input[type="password"], input[name="password"]', pass);
    await Promise.all([
      page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 15000 }),
      page.click('button[type="submit"]'),
    ]);

    await page.evaluate(async (exId) => {
      await fetch(`/api/student/exams/${exId}/precheck`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latencyMs: 10, downloadMbps: 50, wsConnected: true, cameraOk: true, browserOk: true, passed: true }),
      });
    }, exam.id);

    await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });

    const matrix = {};
    let totalExecutions = 0;

    for (let qi = 0; qi < BENCHMARK_QUESTIONS.length; qi++) {
      const b = BENCHMARK_QUESTIONS[qi];
      if (qi > 0) {
        await page.locator('button:not([data-testid="final-submit-btn"])').filter({ hasText: new RegExp(`^${qi + 1}$`) }).first().click();
        await page.waitForTimeout(150);
      }
      matrix[b.spec.title] = {};

      for (const lang of ["python", "cpp", "c", "java"]) {
        await page.selectOption('[data-testid="language-selector"]', lang);
        const modalVisible = await page.locator('[data-testid="lang-switch-modal"]').isVisible().catch(() => false);
        if (modalVisible) {
          await page.locator('[data-testid="lang-switch-modal"] button').last().click();
          await page.locator('[data-testid="lang-switch-modal"]').waitFor({ state: "hidden", timeout: 5000 });
        }
        await page.evaluate((code) => {
          const monaco = window.monaco;
          if (monaco?.editor) {
            const models = monaco.editor.getModels();
            if (models.length > 0) models[0].setValue(code);
          }
        }, b.solutions[lang]);

        const t0 = performance.now();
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
        const ms = Math.round(performance.now() - t0);
        const verdict = (await page.textContent('[data-testid="execution-verdict"]')) || "";
        assert.match(verdict, /Sample Tests Passed/i, `${b.spec.title} [${lang}] failed: ${verdict}`);
        totalExecutions += 2;
        matrix[b.spec.title][lang] = `PASS (${ms}ms)`;
      }
      console.log(`CHROME_96 [${qi + 1}/12] ${b.spec.title}: python=${matrix[b.spec.title].python}, cpp=${matrix[b.spec.title].cpp}, c=${matrix[b.spec.title].c}, java=${matrix[b.spec.title].java}`);
    }

    // Verify cross-origin Java sandbox isolation (127.0.0.1:3000 cannot access localhost:3000 iframe DOM)
    const isoCheck = await page.evaluate(() => {
      const iframes = Array.from(document.querySelectorAll("iframe"));
      const javaFrame = iframes.find((f) => f.src.includes("java-sandbox.html"));
      if (!javaFrame) return { found: false };
      let blocked = false;
      try {
        void javaFrame.contentWindow?.document;
      } catch {
        blocked = true;
      }
      return { found: true, src: javaFrame.src, crossOriginIsolated: blocked };
    });
    console.log("JAVA_ISOLATION_CHECK:", JSON.stringify(isoCheck));
    assert.equal(isoCheck.found, true);
    assert.equal(isoCheck.crossOriginIsolated, true, "Java sandbox iframe must be cross-origin isolated by SOP");

    console.table(matrix);
    console.log(`PASS: All ${totalExecutions} real Google Chrome browser sample executions (12 questions x 4 languages x 2 samples) passed!`);
  } finally {
    await browser.close();
    if (exam) await prisma.exam.deleteMany({ where: { id: exam.id } }).catch(() => {});
    if (qIds.length) await prisma.question.deleteMany({ where: { id: { in: qIds } } }).catch(() => {});
    if (student) await prisma.user.deleteMany({ where: { id: student.id } }).catch(() => {});
    if (teacher) await prisma.user.deleteMany({ where: { id: teacher.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("CHROME_96_FAILED:", err);
  process.exit(1);
});
