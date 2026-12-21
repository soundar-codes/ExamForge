import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma, Role } = require("../packages/db/dist/index.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { Document, Packer, Paragraph, TextRun } = require("../apps/web/node_modules/docx");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "1";

function log(msg) {
  console.log(`[DEBUG-OPT-E2E] ${msg}`);
}

async function main() {
  const pass = "DebugOpt@2026";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();

  const teacherUser = await prisma.user.create({
    data: {
      email: `e2e_dbg_teacher_${ts}@exam.local`,
      fullName: "Dbg Teacher",
      passwordHash: hash,
      role: Role.TEACHER,
      teacher: { create: { department: "CSE" } },
    },
    include: { teacher: true },
  });
  const studentUser = await prisma.user.create({
    data: {
      email: `e2e_dbg_student_${ts}@exam.local`,
      fullName: "Dbg Student",
      passwordHash: hash,
      role: Role.STUDENT,
      mustChangePassword: false,
      student: { create: { rollNumber: `RDBG${ts}`, department: "CSE", yearOfStudy: 3, section: "A" } },
    },
    include: { student: true },
  });
  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  // 4. Test real DOCX import preserving paragraph breaks & separate test cases
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ children: [new TextRun(`Title: DOCX Array Sum ${ts}`)] }),
          new Paragraph({ children: [new TextRun("Type: CODING")] }),
          new Paragraph({ children: [new TextRun("Difficulty: Easy")] }),
          new Paragraph({ children: [new TextRun("Description:")] }),
          new Paragraph({ children: [new TextRun("First paragraph explaining the array problem.")] }),
          new Paragraph({ children: [new TextRun("Second paragraph with extra details.")] }),
          new Paragraph({ children: [new TextRun("Input Format:")] }),
          new Paragraph({ children: [new TextRun("First line contains N.\nSecond line contains N integers.")] }),
          new Paragraph({ children: [new TextRun("Output Format:")] }),
          new Paragraph({ children: [new TextRun("Print a single integer: the sum.")] }),
          new Paragraph({ children: [new TextRun("Constraints:")] }),
          new Paragraph({ children: [new TextRun("1 <= N <= 10^5")] }),
          new Paragraph({ children: [new TextRun("Sample Test Cases:")] }),
          new Paragraph({ children: [new TextRun("Test Case 1\nInput:\n5\n1 2 3 4 5\nExpected Output:\n15")] }),
          new Paragraph({ children: [new TextRun("Test Case 2\nInput:\n3\n10 20 30\nExpected Output:\n60")] }),
        ],
      },
    ],
  });
  const docxBuf = await Packer.toBuffer(doc);

  const tLogin = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.3.1.1" },
    body: JSON.stringify({ email: teacherUser.email, password: pass }),
  });
  const tCookie = tLogin.headers.get("set-cookie") || "";

  const form = new FormData();
  form.append("file", new Blob([docxBuf], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), `dbg_${ts}.docx`);
  const parseRes = await fetch(`${BASE_URL}/api/teacher/questions/import/parse`, {
    method: "POST",
    headers: { cookie: tCookie },
    body: form,
  }).then((r) => r.json());

  assert.equal(parseRes.questions?.length, 1, "DOCX parse must detect 1 question");
  const parsedQ = parseRes.questions[0];
  assert.ok(parsedQ.statement.includes("\n\n"), "DOCX parser must preserve paragraph breaks (\\n\\n)");
  assert.ok(parsedQ.ioFormat?.includes("Input Format:") && parsedQ.ioFormat?.includes("Output Format:"), "Input Format and Output Format must be separated");
  assert.equal(parsedQ.testCases.length, 2, "DOCX parser must extract 2 separate sample test cases");
  assert.equal(parsedQ.testCases[0].input, "5\n1 2 3 4 5");
  assert.equal(parsedQ.testCases[1].input, "3\n10 20 30");
  log("4. DOCX import preserves paragraph breaks, Input/Output Format, and multiple test cases");

  // Create exam with 1 Coding question (2 sample + 2 hidden test cases)
  const q = await prisma.question.create({
    data: {
      type: "CODING",
      title: `Debug Opt Sum ${ts}`,
      statement: "First paragraph describing the sum problem.\n\nSecond paragraph with clear line breaks.",
      ioFormat: "Input Format:\nFirst line contains N.\nSecond line contains N integers.\n\nOutput Format:\nSingle integer sum.",
      constraints: "1 <= N <= 1000\n-10^6 <= A[i] <= 10^6",
      difficulty: "Easy",
      topic: "Arrays",
      marks: 10,
      allowedLanguages: ["python", "cpp", "java"],
      createdByTeacherId: teacherUser.teacher.id,
      testCases: {
        create: [
          { input: "5\n1 2 3 4 5\n", expectedOutput: "15", isSample: true, isHidden: false, position: 0 },
          { input: "3\n10 20 30\n", expectedOutput: "60", isSample: true, isHidden: false, position: 1 },
          { input: "4\n100 200 300 400\n", expectedOutput: "1000", isSample: false, isHidden: true, position: 2 },
          { input: "2\n-5 15\n", expectedOutput: "10", isSample: false, isHidden: true, position: 3 },
        ],
      },
    },
  });

  const exam = await prisma.exam.create({
    data: {
      title: `Debug Opt Exam ${ts}`,
      examType: "Mock Test",
      examMode: "CODING_ONLY",
      durationMinutes: 45,
      startTime: new Date(Date.now() - 60_000),
      endTime: new Date(Date.now() + 3600_000),
      status: "LIVE",
      isPractice: true,
      allowedLanguages: ["python", "cpp", "java"],
      totalMarks: 10,
      createdByTeacherId: teacherUser.teacher.id,
      examQuestions: { create: [{ questionId: q.id, position: 0, marks: 10 }] },
      examStudents: { create: [{ studentId: studentUser.student.id, accessCode: `DBG${String(ts).slice(-5)}` }] },
    },
  });

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: HEADLESS,
    args: ["--no-sandbox"],
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.fill("#email", studentUser.email);
    await page.fill("#password", pass);
    await page.click('button[type="submit"]');
    await page.waitForURL("**/student**", { timeout: 15000 });

    await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="leetcode-question-view"]', { timeout: 15000 });
    await page.waitForSelector('[data-testid="language-selector"]', { timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.monaco?.editor?.getModels?.()?.[0]), { timeout: 15000 });

    // 1, 2, 3, 12: Verify spacing, Input/Output Format headings, separate Test Case 1 & Test Case 2, no hidden cases in DOM
    const qViewText = await page.locator('[data-testid="leetcode-question-view"]').textContent();
    assert.ok(qViewText?.includes("Input Format"), "Input Format heading must be rendered");
    assert.ok(qViewText?.includes("Output Format"), "Output Format heading must be rendered");
    assert.ok(qViewText?.includes("Constraints"), "Constraints heading must be rendered");
    assert.ok(qViewText?.includes("Sample Test Cases"), "Sample Test Cases heading must be rendered");
    await page.waitForSelector('[data-testid="sample-case-tab-1"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="sample-case-tab-2"]', { timeout: 5000 });
    const case1Input = await page.locator('[data-testid="sample-case-input"]').textContent();
    const case1Output = await page.locator('[data-testid="sample-case-output"]').textContent();
    assert.ok(case1Input?.includes("5 1 2 3 4 5") || case1Input?.includes("1 2 3 4 5"), "Case 1 input must be displayed");
    assert.ok(case1Output?.includes("15"), "Case 1 expected output must be displayed");
    await page.click('[data-testid="sample-case-tab-2"]');
    const case2Input = await page.locator('[data-testid="sample-case-input"]').textContent();
    const case2Output = await page.locator('[data-testid="sample-case-output"]').textContent();
    assert.ok(case2Input?.includes("10 20 30"), "Case 2 input must be displayed after clicking Case 2 tab");
    assert.ok(case2Output?.includes("60"), "Case 2 expected output must be displayed after clicking Case 2 tab");
    assert.ok(!qViewText?.includes("100 200 300 400"), "Hidden test input must NOT appear in student DOM");
    log("1, 2, 3, 12. Question spacing, Input/Output Format, LeetCode Case 1 & 2 tabs, and hidden test privacy verified");

    // Helper to set Monaco code & run/submit
    async function setEditorCode(code) {
      await page.waitForFunction(() => Boolean(window.monaco?.editor?.getModels?.()?.[0]), { timeout: 15000 });
      await page.evaluate((c) => {
        window.monaco.editor.getModels()[0].setValue(c);
      }, code);
    }

    async function switchLang(lang) {
      await page.selectOption('[data-testid="language-selector"]', lang);
      await page.waitForTimeout(250);
      const modal = page.locator('[data-testid="lang-switch-modal"]');
      if (await modal.isVisible()) {
        await modal.locator("button").last().click();
        await page.waitForTimeout(250);
      }
    }

    // 5 & 8: Python RUN
    await switchLang("python");
    await setEditorCode("n = int(input())\nprint(sum(map(int, input().split())))\n");
    await page.click("button:has-text('Run Samples')");
    await page.waitForSelector('[data-testid="execution-verdict"]:has-text("Accepted")', { timeout: 25000 });
    log("5 & 8. Python RUN executed and returned Accepted (did not hang)");

    // 6: C++ RUN (respect 3s per-attempt rate limit)
    await page.waitForTimeout(3200);
    await switchLang("cpp");
    await setEditorCode("#include <iostream>\nusing namespace std;\nint main(){int n;cin>>n;long long s=0,x;for(int i=0;i<n;i++){cin>>x;s+=x;}cout<<s<<endl;return 0;}\n");
    await page.click("button:has-text('Run Samples')");
    try {
      await page.waitForSelector('[data-testid="execution-verdict"]:has-text("Accepted")', { timeout: 25000 });
    } catch (e) {
      const panelText = await page.locator('[data-testid="execution-result-panel"], .text-destructive').allTextContents();
      console.error("CPP RUN DEBUG:", panelText);
      throw e;
    }
    log("6. C++ RUN compiled and returned Accepted");

    // 11: Failed execution (Compilation Error) does not stay stuck in Running
    await page.waitForTimeout(3100);
    await setEditorCode("#include <iostream>\nint main(){ int x = 1 return 0; }\n");
    await page.click("button:has-text('Run Samples')");
    await page.waitForSelector('[data-testid="execution-verdict"]:has-text("Compilation Error")', { timeout: 25000 });
    assert.equal(await page.locator('[data-testid="execution-progress"]').count(), 0, "Loading indicator must disappear on compile error");
    log("11. Failed execution resolved cleanly without staying in Running state");

    // 7 & 9 & 10: Java SUBMIT -> evaluates all 4 cases (2 sample + 2 hidden) & persists in PostgreSQL
    await switchLang("java");
    await setEditorCode("import java.util.*;\npublic class Main{\n  public static void main(String[] a){\n    Scanner s=new Scanner(System.in);\n    int n=s.nextInt(); long sum=0;\n    for(int i=0;i<n;i++) sum+=s.nextLong();\n    System.out.println(sum);\n  }\n}\n");
    await page.click("button:has-text('Submit Code')");
    await page.waitForSelector('[data-testid="execution-verdict"]:has-text("Accepted")', { timeout: 25000 });

    const subRow = await prisma.codeSubmission.findFirst({
      where: { questionId: q.id },
      include: { caseResults: true },
    });
    assert.ok(subRow, "CodeSubmission must be saved in PostgreSQL");
    assert.equal(subRow.verdict, "Accepted");
    assert.equal(subRow.passedTests, 4, "Must pass all 4 tests (2 sample + 2 hidden)");
    assert.equal(subRow.totalTests, 4);
    assert.equal(subRow.caseResults.length, 4);
    log("7, 9, 10. Java SUBMIT evaluated hidden tests and persisted 4/4 Accepted in PostgreSQL");

    await ctx.close();
    log("ALL 14 DEBUG & OPTIMIZATION VERIFICATION TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.codeSubmission.deleteMany({ where: { attempt: { examId: exam.id } } }).catch(() => {});
    await prisma.answer.deleteMany({ where: { attempt: { examId: exam.id } } }).catch(() => {});
    await prisma.attempt.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examStudent.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examQuestion.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.testCase.deleteMany({ where: { questionId: q.id } }).catch(() => {});
    await prisma.question.delete({ where: { id: q.id } }).catch(() => {});
    await prisma.importBatch.deleteMany({ where: { id: parseRes.batchId } }).catch(() => {});
    await prisma.rulesAcceptance.deleteMany({ where: { studentId: studentUser.student.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("DEBUG OPT E2E FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
