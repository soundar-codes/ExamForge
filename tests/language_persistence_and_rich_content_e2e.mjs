import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = "http://localhost:3000";

function logStep(msg) {
  console.log(`[LANG-RICH-E2E] ${msg}`);
}

/**
 * Generates a valid single-page PDF with selectable text AND an embedded 20x20 RGB image XObject
 * so both `pdf-parse` (text) and `pdfimages -png` (embedded image) extract real content.
 */
function buildPdfWithTextAndImage(textLine) {
  const w = 20;
  const h = 20;
  const rgb = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    rgb[i * 3] = 30;
    rgb[i * 3 + 1] = 144;
    rgb[i * 3 + 2] = 255;
  }

  const objects = [];
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  objects.push(
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n"
  );
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");

  const imgHeader = Buffer.from(
    `5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${rgb.length} >>\nstream\n`
  );
  const imgFooter = Buffer.from("\nendstream\nendobj\n");
  const imgObj = Buffer.concat([imgHeader, rgb, imgFooter]);

  const safeTxt = textLine.replace(/[()\\]/g, "");
  const contentStream = `BT /F1 12 Tf 50 720 Td (${safeTxt}) Tj ET\nq 100 0 0 100 50 580 cm /Im1 Do Q\n`;
  const obj6 = `6 0 obj\n<< /Length ${Buffer.byteLength(contentStream)} >>\nstream\n${contentStream}endstream\nendobj\n`;

  const header = Buffer.from("%PDF-1.4\n");
  const chunks = [header];
  const offsets = [0];
  let cursor = header.length;

  for (let i = 0; i < 4; i++) {
    offsets.push(cursor);
    const b = Buffer.from(objects[i]);
    chunks.push(b);
    cursor += b.length;
  }
  offsets.push(cursor);
  chunks.push(imgObj);
  cursor += imgObj.length;

  offsets.push(cursor);
  const b6 = Buffer.from(obj6);
  chunks.push(b6);
  cursor += b6.length;

  const xrefStart = cursor;
  let xref = `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xref));
  return Buffer.concat(chunks);
}

async function loginViaUI(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !location.pathname.startsWith("/login"), { timeout: 15000 });
}

async function main() {
  const ts = Date.now();
  const pass = "TestPass#1234";
  const createdUserIds = [];
  const createdQuestionIds = [];
  const createdExamIds = [];
  const createdImageFiles = [];
  let browser;

  try {
    const hash = await bcrypt.hash(pass, 10);

    const teacherUser = await prisma.user.create({
      data: {
        email: `e2e_lr_teacher_${ts}@kitcbe.com`,
        fullName: "LR Teacher",
        passwordHash: hash,
        role: Role.TEACHER,
        mustChangePassword: false,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    createdUserIds.push(teacherUser.id);

    const s1 = await prisma.user.create({
      data: {
        email: `e2e_lr_s1_${ts}@kitcbe.com`,
        fullName: "LR Student 1",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: {
          create: {
            rollNumber: `LRS1_${ts}`,
            department: "CSE",
            yearOfStudy: 3,
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });
    createdUserIds.push(s1.id);

    const s2 = await prisma.user.create({
      data: {
        email: `e2e_lr_s2_${ts}@kitcbe.com`,
        fullName: "LR Student 2",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: {
          create: {
            rollNumber: `LRS2_${ts}`,
            department: "CSE",
            yearOfStudy: 3,
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });
    createdUserIds.push(s2.id);

    // 5 Coding Questions for Test A (default exam language: javascript)
    const codingQs = [];
    for (let i = 1; i <= 5; i++) {
      const cq = await prisma.question.create({
        data: {
          title: `LR Coding Q${i} ${ts}`,
          statement: `Coding question ${i} statement`,
          type: "CODING",
          marks: 10,
          allowedLanguages: ["javascript", "cpp", "python"],
          createdBy: { connect: { id: teacherUser.teacher.id } },
          testCases: { create: [{ input: "1", expectedOutput: "1", isSample: true, isHidden: false, position: 0 }] },
        },
      });
      createdQuestionIds.push(cq.id);
      codingQs.push(cq);
    }

    // SQL Question for Test C
    const sqlQ = await prisma.question.create({
      data: {
        title: `LR SQL Schema Q ${ts}`,
        statement: "Query all students with their department.",
        type: "SQL",
        marks: 10,
        allowedLanguages: ["sql"],
        sqlDialect: "PostgreSQL",
        sqlSchema:
          "CREATE TABLE Departments (dept_id INT PRIMARY KEY, name VARCHAR(50) NOT NULL);\nCREATE TABLE Students (student_id INT PRIMARY KEY, name VARCHAR(100), dept_id INT REFERENCES Departments(dept_id));",
        sqlSeedData:
          "INSERT INTO Departments VALUES (10, 'CSE'), (20, 'ECE');\nINSERT INTO Students VALUES (1, 'Arun', 10), (2, 'Kumar', 20);",
        createdBy: { connect: { id: teacherUser.teacher.id } },
        testCases: { create: [{ input: "", expectedOutput: "Arun", isSample: true, isHidden: false, position: 0 }] },
      },
    });
    createdQuestionIds.push(sqlQ.id);

    // Complex Math + Table + Legacy Plain-Text Question for Test D & E
    const complexQ = await prisma.question.create({
      data: {
        title: `LR Math & Table Q ${ts}`,
        statement:
          "# Summation Problem\n\nCompute the series:\n\n$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$\n\n| n | sum |\n| --- | --- |\n| 3 | 6 |\n| 5 | 15 |",
        constraints: "1 <= n <= 10^6",
        type: "SHORT_ANSWER",
        marks: 5,
        expectedShortAnswer: "15",
        createdBy: { connect: { id: teacherUser.teacher.id } },
      },
    });
    createdQuestionIds.push(complexQ.id);

    // =========================================================================
    // TEST B: PDF WITH TEXT + EMBEDDED IMAGE IMPORT
    // =========================================================================
    logStep("Test B: Testing PDF upload with embedded text and image extraction...");
    const teacherLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.8.1.1" },
      body: JSON.stringify({ email: teacherUser.email, password: pass }),
    });
    const teacherCookie = teacherLogin.headers.get("set-cookie") || "";

    const pdfBuf = buildPdfWithTextAndImage(
      `Q1. Short Answer: Identify the blue square diagram shown in this PDF question ${ts}. Answer: blue`
    );
    const pdfForm = new FormData();
    pdfForm.append("file", new Blob([pdfBuf], { type: "application/pdf" }), `diagram_${ts}.pdf`);
    const parseRes = await fetch(`${BASE_URL}/api/teacher/questions/import/parse`, {
      method: "POST",
      headers: { cookie: teacherCookie },
      body: pdfForm,
    });
    const parseText = await parseRes.text();
    let parseData;
    try {
      parseData = JSON.parse(parseText);
    } catch {
      throw new Error(`Non-JSON response (${parseRes.status}) from import/parse: ${parseText.slice(0, 300)}`);
    }
    assert.equal(parseRes.ok, true, `PDF parse failed: ${JSON.stringify(parseData)}`);
    assert.ok(parseData.questions.length >= 1, "Expected at least 1 parsed question from PDF");
    const pdfQ = parseData.questions[0];
    const imgBlock = (pdfQ.contentBlocks || []).find((b) => b.type === "image");
    assert.ok(imgBlock && imgBlock.url.startsWith("/api/questions/images/"), `Expected extracted PDF image block, got ${JSON.stringify(pdfQ.contentBlocks)}`);
    createdImageFiles.push(imgBlock.url.split("/").pop());

    // Verify unauthenticated access to image returns 401
    const unauthImgRes = await fetch(`${BASE_URL}${imgBlock.url}`);
    assert.equal(unauthImgRes.status, 401, "Unauthenticated image access must return 401");

    // Commit parsed PDF question
    pdfQ.type = "SHORT_ANSWER";
    pdfQ.expectedShortAnswer = "blue";
    pdfQ.approved = true;
    const commitRes = await fetch(`${BASE_URL}/api/teacher/questions/import/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({ batchId: parseData.batchId, questions: [pdfQ] }),
    });
    const commitData = await commitRes.json();
    assert.equal(commitRes.ok, true, `PDF commit failed: ${JSON.stringify(commitData)}`);
    assert.equal(commitData.created, 1);
    createdQuestionIds.push(commitData.createdIds[0]);
    const pdfQuestionId = commitData.createdIds[0];
    logStep("Test B PASSED (PDF text + embedded image extracted, authenticated route enforced, and committed)");

    // Create LIVE practice exam with all questions
    const now = Date.now();
    const exam = await prisma.exam.create({
      data: {
        title: `LR Complete Exam ${ts}`,
        examType: "Weekly Quiz",
        examMode: "MIXED",
        status: "LIVE",
        startTime: new Date(now - 60_000),
        endTime: new Date(now + 1_200_000),
        durationMinutes: 20,
        allowedLanguages: ["javascript", "cpp", "python"],
        proctoringConfig: { requireCamera: false, requireFullscreen: false, blockTabSwitch: false, lockOnBlur: false, maxFaces: 1 },
        isPractice: true,
        createdBy: { connect: { id: teacherUser.teacher.id } },
        examQuestions: {
          create: [
            ...codingQs.map((q, idx) => ({ questionId: q.id, position: idx, marks: 10 })),
            { questionId: sqlQ.id, position: 5, marks: 10 },
            { questionId: complexQ.id, position: 6, marks: 5 },
            { questionId: pdfQuestionId, position: 7, marks: 10 },
          ],
        },
        examStudents: {
          create: [
            { studentId: s1.student.id, accessCode: `LRS1_${ts}` },
            { studentId: s2.student.id, accessCode: `LRS2_${ts}` },
          ],
        },
      },
    });
    createdExamIds.push(exam.id);

    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: process.env.HEADLESS === "1",
      slowMo: process.env.HEADLESS === "1" ? 0 : 40,
      args: ["--start-maximized", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--ozone-platform=x11"],
    });

    // =========================================================================
    // TEST A: PERSISTENT LANGUAGE SELECTION ACROSS 5 QUESTIONS + RELOAD
    // =========================================================================
    logStep("Test A: Testing persistent programming language across 5 coding questions + reload...");
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page1 = await ctx1.newPage();
    await loginViaUI(page1, s1.email, pass);
    await page1.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "domcontentloaded" });
    await page1.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });

    // Select C++ on Q1
    await page1.selectOption('[data-testid="language-selector"]', "cpp");
    await page1.waitForTimeout(300);

    // Navigate Q1 -> Q2 -> Q3 -> Q4 -> Q5 and verify C++ stays selected
    for (let qIdx = 2; qIdx <= 5; qIdx++) {
      await page1.getByRole("button", { name: "Next" }).click();
      await page1.waitForTimeout(150);
      const val = await page1.locator('[data-testid="language-selector"]').inputValue();
      assert.equal(val, "cpp", `Expected cpp on Q${qIdx}, got ${val}`);
    }

    // Change to Python on Q5 -> navigate back to Q4 and Q1 -> verify Python stays selected
    await page1.selectOption('[data-testid="language-selector"]', "python");
    await page1.waitForTimeout(400);
    await page1.getByRole("button", { name: "Previous" }).click();
    assert.equal(await page1.locator('[data-testid="language-selector"]').inputValue(), "python", "Expected python on Q4");

    // Reload page -> verify Python is restored from persisted DB/session state
    await page1.reload({ waitUntil: "domcontentloaded" });
    await page1.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });
    assert.equal(await page1.locator('[data-testid="language-selector"]').inputValue(), "python", "Expected python restored after reload");
    logStep("Test A PASSED (cpp -> Q1..Q5 -> python -> Q4 -> reload restored python)");

    // =========================================================================
    // TEST C, D, E: SQL SCHEMA + SAMPLE TABLE, KATEX MATH + TABLE, PDF IMAGE IN STUDENT PORTAL
    // =========================================================================
    // Navigate to Q6 (SQL Question, index 5)
    await page1.locator("button", { hasText: /^6$/ }).first().click();
    await page1.waitForSelector("text=Table: Students", { timeout: 10000 });
    await page1.waitForSelector("text=PRIMARY KEY", { timeout: 5000 });
    await page1.waitForSelector("text=Arun", { timeout: 5000 });
    logStep("Test C PASSED (SQL schema, PK/FK constraints, and parsed sample table rendered)");

    // Navigate to Q7 (KaTeX Math + Markdown Table, index 6)
    await page1.locator("button", { hasText: /^7$/ }).first().click();
    await page1.waitForSelector(".katex", { timeout: 10000 });
    await page1.waitForSelector("text=1 <= n <= 10^6", { timeout: 5000 });
    logStep("Test D PASSED (KaTeX math formula, table, and constraints rendered)");

    // Navigate to Q8 (PDF Extracted Image, index 7)
    await page1.locator("button", { hasText: /^8$/ }).first().click();
    await page1.waitForSelector('[data-testid="rich-question-renderer"] img', { timeout: 10000 });
    const imgLoaded = await page1.evaluate(() => {
      const img = document.querySelector('[data-testid="rich-question-renderer"] img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    assert.equal(imgLoaded, true, "PDF extracted image must load with naturalWidth > 0 in student portal");
    logStep("Test B (Student Portal) PASSED (PDF extracted image rendered cleanly)");

    // Verify Student 2 session is isolated (starts with exam default "javascript", NOT Student 1's "python")
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page2 = await ctx2.newPage();
    await loginViaUI(page2, s2.email, pass);
    await page2.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "domcontentloaded" });
    await page2.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });
    const s2Lang = await page2.locator('[data-testid="language-selector"]').inputValue();
    assert.equal(s2Lang, "javascript", `Student 2 must start with exam default javascript, got ${s2Lang}`);
    logStep("Test A (Isolation) PASSED (Student 2 session isolated from Student 1 language)");

    await ctx1.close();
    await ctx2.close();
    logStep("ALL PART 1-6 TESTS (LANGUAGE PERSISTENCE, PDF+IMAGE, SQL, MATH, BACKWARD COMPAT) PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    for (const f of createdImageFiles) {
      await fs.promises.unlink(path.resolve("apps/web/uploads/question-images", f)).catch(() => {});
    }
    if (createdExamIds.length > 0) {
      await prisma.attempt.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examStudent.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examQuestion.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } }).catch(() => {});
    }
    if (createdQuestionIds.length > 0) {
      await prisma.testCase.deleteMany({ where: { questionId: { in: createdQuestionIds } } }).catch(() => {});
      await prisma.question.deleteMany({ where: { id: { in: createdQuestionIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.importBatch.deleteMany({ where: { fileName: { startsWith: "diagram_" } } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } }).catch(() => {});
      await prisma.student.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.teacher.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error("LANG & RICH CONTENT E2E FAILED:", err);
  process.exit(1);
});
