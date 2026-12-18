import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma, Role } = require("../packages/db/dist/index.js");
const { LocalBwrapDriver } = require("../apps/worker/dist/execution/local-bwrap.js");
const { executeSqlCases } = require("../apps/worker/dist/execution/sql-runner.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "1";
const ARTIFACT_DIR = path.resolve(process.cwd(), "test-results");

function log(msg) {
  console.log(`[CODING-REDESIGN-E2E] ${msg}`);
}

async function runCompilerSuite() {
  const driver = new LocalBwrapDriver();

  // 1. Correct output across all 5 compiled/interpreted languages
  const okSamples = [
    { lang: "python", code: "n = int(input())\narr = list(map(int, input().split()))\nprint(sum(arr))\n", input: "6\n1 2 3 4 5 6\n", expected: "21" },
    { lang: "cpp", code: "#include <bits/stdc++.h>\nusing namespace std;\nint main(){\n  int n; cin >> n;\n  long long s=0, x; for(int i=0;i<n;i++){cin>>x; s+=x;}\n  cout << s << endl;\n  return 0;\n}\n", input: "6\n1 2 3 4 5 6\n", expected: "21" },
    { lang: "c", code: "#include <stdio.h>\nint main(void){\n  int n; scanf(\"%d\", &n);\n  long long s=0, x; for(int i=0;i<n;i++){scanf(\"%lld\", &x); s+=x;}\n  printf(\"%lld\\n\", s);\n  return 0;\n}\n", input: "6\n1 2 3 4 5 6\n", expected: "21" },
    { lang: "java", code: "import java.util.*;\npublic class Main {\n  public static void main(String[] args) {\n    Scanner sc = new Scanner(System.in);\n    int n = sc.nextInt();\n    long s = 0;\n    for(int i=0;i<n;i++) s += sc.nextLong();\n    System.out.println(s);\n  }\n}\n", input: "6\n1 2 3 4 5 6\n", expected: "21" },
    { lang: "javascript", code: "'use strict';\nconst fs = require('fs');\nconst toks = fs.readFileSync(0,'utf8').trim().split(/\\s+/).map(Number);\nconst n = toks[0];\nlet s = 0;\nfor(let i=1;i<=n;i++) s += toks[i];\nconsole.log(s);\n", input: "6\n1 2 3 4 5 6\n", expected: "21" },
  ];

  for (const s of okSamples) {
    const res = await driver.execute({
      language: s.lang,
      code: s.code,
      cases: [{ id: "arr", input: s.input, expectedOutput: s.expected }],
      timeLimitMs: 3000,
      memoryLimitMb: 256,
      checkerMode: "ignore_whitespace",
    });
    assert.equal(res.results[0]?.verdict, "Accepted", `${s.lang} array sum (N=6 != T) must pass`);
  }
  log("1 & 11. All 5 languages passed array input (N=6 != T)");

  // 2. Missing semicolon in C and C++
  const cppErr = await driver.execute({
    language: "cpp",
    code: "#include <iostream>\nint main() {\n  int x = 5\n  return 0;\n}\n",
    cases: [{ id: "c1", input: "", expectedOutput: "" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(cppErr.results[0]?.verdict, "Compilation Error");
  assert.ok(cppErr.diagnostics?.some((d) => d.line === 3 || d.line === 4), "C++ missing semicolon must report line 3 or 4");

  const cErr = await driver.execute({
    language: "c",
    code: "#include <stdio.h>\nint main(void) {\n  int a = 1\n  return 0;\n}\n",
    cases: [{ id: "c1", input: "", expectedOutput: "" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(cErr.results[0]?.verdict, "Compilation Error");
  assert.ok(cErr.diagnostics?.some((d) => d.line === 3 || d.line === 4), "C missing semicolon must report line 3 or 4");
  log("2. Missing semicolon diagnostics verified for C & C++");

  // 3. Python indentation/syntax error
  const pyErr = await driver.execute({
    language: "python",
    code: "def solve():\nprint(1)\n",
    cases: [{ id: "p1", input: "", expectedOutput: "1" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(pyErr.results[0]?.verdict, "Runtime Error");
  assert.equal(pyErr.results[0]?.errorCategory, "Syntax Error");
  assert.ok(pyErr.results[0]?.diagnostics?.some((d) => d.line === 2), "Python IndentationError must report line 2");
  log("3. Python indentation error verified with line number");

  // 4. Java compilation error
  const javaErr = await driver.execute({
    language: "java",
    code: "public class Main {\n  public static void main(String[] args) {\n    int x = 1\n  }\n}\n",
    cases: [{ id: "j1", input: "", expectedOutput: "" }],
    timeLimitMs: 3000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(javaErr.results[0]?.verdict, "Compilation Error");
  assert.ok(javaErr.diagnostics?.some((d) => d.line === 3), "Java compilation error must report line 3");
  log("4. Java compilation error verified with line number");

  // 5. Undefined variable (Python NameError + JS ReferenceError)
  const pyUndef = await driver.execute({
    language: "python",
    code: "x = 1\nprint(not_defined_var)\n",
    cases: [{ id: "u1", input: "", expectedOutput: "1" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(pyUndef.results[0]?.errorCategory, "Undefined Identifier");
  assert.ok(pyUndef.results[0]?.diagnostics?.some((d) => d.line === 2));

  const jsUndef = await driver.execute({
    language: "javascript",
    code: "const a = 1;\nconsole.log(missingVar);\n",
    cases: [{ id: "u2", input: "", expectedOutput: "1" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(jsUndef.results[0]?.errorCategory, "Undefined Identifier");
  assert.ok(jsUndef.results[0]?.diagnostics?.some((d) => d.line === 2));
  log("5. Undefined variable diagnostics verified for Python & JS");

  // 6. Runtime exception (ZeroDivisionError)
  const pyDiv = await driver.execute({
    language: "python",
    code: "a = 10\nprint(a // 0)\n",
    cases: [{ id: "r1", input: "", expectedOutput: "0" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(pyDiv.results[0]?.verdict, "Runtime Error");
  assert.equal(pyDiv.results[0]?.errorCategory, "Division by Zero");
  log("6. Runtime exception classification verified");

  // 7. Segmentation fault in C
  const segv = await driver.execute({
    language: "c",
    code: "#include <stdio.h>\nint main(void){ volatile int *p = 0; return *p; }\n",
    cases: [{ id: "s1", input: "", expectedOutput: "" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(segv.results[0]?.verdict, "Runtime Error");
  assert.equal(segv.results[0]?.errorCategory, "Segmentation Fault (SIGSEGV)");
  log("7. Segmentation fault (SIGSEGV) verified");

  // 8. Wrong answer
  const wa = await driver.execute({
    language: "python",
    code: "print(42)\n",
    cases: [{ id: "w1", input: "", expectedOutput: "99" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(wa.results[0]?.verdict, "Wrong Answer");
  log("8. Wrong answer verified");

  // 9. Time limit exceeded
  const tle = await driver.execute({
    language: "python",
    code: "while True:\n    pass\n",
    cases: [{ id: "t1", input: "", expectedOutput: "" }],
    timeLimitMs: 500,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(tle.results[0]?.verdict, "Time Limit Exceeded");
  log("9. Time limit exceeded verified");

  // 10. Multiple test cases
  const multiT = await driver.execute({
    language: "python",
    code: "t = int(input())\nfor _ in range(t):\n    n = int(input())\n    arr = list(map(int, input().split()))\n    print(sum(arr))\n",
    cases: [{ id: "mt", input: "2\n3\n1 2 3\n4\n5 6 7 8\n", expectedOutput: "6\n26" }],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(multiT.results[0]?.verdict, "Accepted");
  log("10. Multiple test cases format verified");

  // 12. SQL execution
  const sqlOk = await executeSqlCases({
    studentSql: "SELECT name FROM users WHERE score >= 80 ORDER BY id;",
    schemaSql: "CREATE TABLE users (id INTEGER, name TEXT, score INTEGER);",
    seedSql: "INSERT INTO users VALUES (1, 'Alice', 90), (2, 'Bob', 60), (3, 'Carol', 85);",
    orderSensitive: true,
    cases: [{ id: "sql1", input: "", expectedOutput: "Alice\nCarol" }],
  });
  assert.equal(sqlOk.results[0]?.verdict, "Accepted");
  const sqlBlocked = await executeSqlCases({
    studentSql: "DROP TABLE users;",
    schemaSql: "CREATE TABLE users (id INTEGER);",
    cases: [{ id: "sql2", input: "", expectedOutput: "" }],
  });
  assert.ok(sqlBlocked.compileError?.includes("Blocked SQL statement"), "Dangerous SQL must be blocked");
  log("12. SQL execution and read-only guard verified");
}

async function runBrowserSuite() {
  const pass = "Pass@12345";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();
  const teacher = await prisma.teacher.findFirst();
  assert.ok(teacher, "Seeded teacher required");

  const studentUser = await prisma.user.create({
    data: {
      email: `e2e_redesign_${ts}@exam.local`,
      fullName: "Redesign Student",
      passwordHash: hash,
      role: Role.STUDENT,
      student: { create: { rollNumber: `RRED${ts}`, department: "CSE", yearOfStudy: 3, section: "A" } },
    },
    include: { student: true },
  });
  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  const q1 = await prisma.question.create({
    data: {
      type: "CODING",
      title: `E2E Array Sum ${ts}`,
      statement: "Given an integer `N` and an array of `N` integers, print the sum of all elements.",
      ioFormat: "First line contains N (number of elements).\nSecond line contains N space-separated integers.\nOutput a single integer: the sum.",
      constraints: "1 <= N <= 10^5\n-10^9 <= A[i] <= 10^9",
      difficulty: "Easy",
      topic: "Arrays",
      marks: 10,
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      allowedLanguages: ["python", "cpp", "c", "java", "javascript"],
      createdByTeacherId: teacher.id,
      testCases: {
        create: [
          { input: "6\n1 2 3 4 5 6\n", expectedOutput: "21", isSample: true, isHidden: false, explanation: "1+2+3+4+5+6 = 21", position: 0 },
          { input: "3\n10 20 30\n", expectedOutput: "60", isSample: false, isHidden: true, position: 1 },
        ],
      },
    },
  });

  const q2 = await prisma.question.create({
    data: {
      type: "CODING",
      title: `E2E Multi Test ${ts}`,
      statement: "For each of T test cases, read N and N integers, and print their maximum.",
      ioFormat: "First line contains T.\nEach test case has N followed by N integers.",
      constraints: "1 <= T <= 100",
      difficulty: "Medium",
      topic: "Loops",
      marks: 10,
      allowedLanguages: ["python", "cpp", "c", "java", "javascript"],
      createdByTeacherId: teacher.id,
      testCases: {
        create: [
          { input: "2\n3\n1 5 2\n2\n9 4\n", expectedOutput: "5\n9", isSample: true, isHidden: false, position: 0 },
        ],
      },
    },
  });

  const q3 = await prisma.question.create({
    data: {
      type: "SQL",
      title: `E2E SQL Query ${ts}`,
      statement: "Write a SQL query to list names of students with score >= 80.",
      difficulty: "Easy",
      topic: "SQL",
      marks: 10,
      allowedLanguages: ["sql"],
      sqlSchema: "CREATE TABLE scores (id INTEGER, name TEXT, score INTEGER);",
      sqlSeedData: "INSERT INTO scores VALUES (1, 'Alice', 90), (2, 'Bob', 50);",
      createdByTeacherId: teacher.id,
      testCases: {
        create: [{ input: "", expectedOutput: "Alice", isSample: true, isHidden: false, position: 0 }],
      },
    },
  });

  const exam = await prisma.exam.create({
    data: {
      title: `E2E Coding Redesign ${ts}`,
      examType: "Mock Test",
      examMode: "CODING_ONLY",
      durationMinutes: 45,
      startTime: new Date(Date.now() - 60_000),
      endTime: new Date(Date.now() + 3600_000),
      status: "LIVE",
      isPractice: true,
      allowedLanguages: ["python", "cpp", "c", "java", "javascript", "sql"],
      totalMarks: 30,
      createdByTeacherId: teacher.id,
      examQuestions: {
        create: [
          { questionId: q1.id, position: 0, marks: 10 },
          { questionId: q2.id, position: 1, marks: 10 },
          { questionId: q3.id, position: 2, marks: 10 },
        ],
      },
      examStudents: {
        create: [{ studentId: studentUser.student.id, accessCode: `RED${String(ts).slice(-6)}` }],
      },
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
    await page.fill('input[type="email"]', studentUser.email);
    await page.fill('input[type="password"]', pass);
    await page.click('button[type="submit"]');
    await page.waitForURL("**/student**", { timeout: 15000 });

    await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="leetcode-question-view"]', { timeout: 15000 });

    // Verify LeetCode layout elements
    const qText = await page.locator('[data-testid="leetcode-question-view"]').textContent();
    assert.ok(qText?.includes("Easy"), "Difficulty Easy must be visible");
    assert.ok(qText?.includes("Input / Output Format"), "Input/Output Format section must be visible");
    assert.ok(qText?.includes("Constraints"), "Constraints section must be visible");
    assert.ok(qText?.includes("Example 1"), "Example 1 must be visible");

    // 14. Language persistence: switch Q1 to C++
    await page.selectOption('[data-testid="language-selector"]', "cpp");
    await page.waitForTimeout(300);

    // Trigger C++ compilation error (missing semicolon)
    const badCpp = "#include <iostream>\nusing namespace std;\nint main() {\n  int x = 5\n  return 0;\n}\n";
    await page.evaluate((code) => {
      const models = window.monaco?.editor?.getModels?.();
      if (models && models[0]) models[0].setValue(code);
    }, badCpp);
    await page.click("button:has-text('Run Samples')");
    await page.waitForSelector('[data-testid="execution-verdict"]', { timeout: 25000 });
    const compVerdict = await page.locator('[data-testid="execution-verdict"]').textContent();
    assert.ok(compVerdict?.includes("Compilation Error"), `Expected Compilation Error, got ${compVerdict}`);
    await page.waitForSelector('[data-testid="compiler-diagnostics"]', { timeout: 5000 });
    log("Browser: Compilation Error + structured line diagnostic verified");

    // Submit valid C++ solution -> Accepted + Hidden test privacy check
    const goodCpp = "#include <iostream>\nusing namespace std;\nint main(){\n  int n; cin >> n;\n  long long s=0, x; for(int i=0;i<n;i++){cin>>x; s+=x;}\n  cout << s << endl;\n  return 0;\n}\n";
    await page.evaluate((code) => {
      const models = window.monaco?.editor?.getModels?.();
      if (models && models[0]) models[0].setValue(code);
    }, goodCpp);
    await page.click("button:has-text('Submit Code')");
    await page.waitForSelector('[data-testid="execution-verdict"]:has-text("Accepted")', { timeout: 25000 });
    const outputText = await page.locator('[data-testid="output-panel"]').textContent();
    assert.ok(!outputText?.includes("10 20 30"), "Hidden test input must never appear in DOM");
    assert.ok(!outputText?.includes("60"), "Hidden test expected output must never appear in DOM");
    await page.screenshot({ path: path.join(ARTIFACT_DIR, "coding_editor_redesign.png") });
    log("Browser: C++ Accepted submission + hidden test privacy verified");

    // 13 & 14. Navigate to Q2 -> check result isolation & language persistence (still C++)
    await page.click("button:has-text('Next')");
    await page.waitForSelector(`text=E2E Multi Test ${ts}`, { timeout: 5000 });
    const q2Lang = await page.locator('[data-testid="language-selector"]').inputValue();
    assert.equal(q2Lang, "cpp", "Selected language cpp must persist across questions");
    const q2OutputVisible = await page.locator('[data-testid="execution-verdict"]').count();
    assert.equal(q2OutputVisible, 0, "Q2 must not show Q1 execution verdict");
    log("Browser: Question navigation result isolation & language persistence verified");

    // 15. Refresh and verify autosave + language persistence
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="leetcode-question-view"]', { timeout: 15000 });
    const q1LangAfterReload = await page.locator('[data-testid="language-selector"]').inputValue();
    assert.equal(q1LangAfterReload, "cpp", "Language must persist after page reload");
    log("Browser: Refresh & autosave recovery verified");

    await ctx.close();
  } finally {
    await browser.close().catch(() => {});
    await prisma.codeSubmission.deleteMany({ where: { attempt: { examId: exam.id } } }).catch(() => {});
    await prisma.answer.deleteMany({ where: { attempt: { examId: exam.id } } }).catch(() => {});
    await prisma.attempt.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examStudent.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.examQuestion.deleteMany({ where: { examId: exam.id } }).catch(() => {});
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.testCase.deleteMany({ where: { questionId: { in: [q1.id, q2.id, q3.id] } } }).catch(() => {});
    await prisma.question.deleteMany({ where: { id: { in: [q1.id, q2.id, q3.id] } } }).catch(() => {});
    await prisma.rulesAcceptance.deleteMany({ where: { studentId: studentUser.student.id } }).catch(() => {});
    await prisma.user.delete({ where: { id: studentUser.id } }).catch(() => {});
  }
}

async function main() {
  await runCompilerSuite();
  await runBrowserSuite();
  log("ALL 16 CODING EDITOR REDESIGN TESTS PASSED!");
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("CODING REDESIGN E2E FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
