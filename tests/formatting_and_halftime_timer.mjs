import assert from "node:assert/strict";
import bcrypt from "../packages/db/node_modules/bcryptjs/index.js";
import { chromium } from "playwright";
import { PrismaClient, Role } from "../packages/db/node_modules/@prisma/client/index.js";
import { buildContentBlocksFromQuestion } from "../packages/shared/dist/index.js";

const prisma = new PrismaClient();
const BASE_URL = "http://localhost:3000";
const HEADLESS = process.env.HEADLESS !== "0";

function log(msg) {
  console.log(`[FMT-TIMER-TEST] ${msg}`);
}

async function loginApi(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Login failed: ${JSON.stringify(data)}`);
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

async function main() {
  // 1. Unit check: buildContentBlocksFromQuestion preserves newlines & separates Input/Output/Constraints/Explanation
  const blocks = buildContentBlocksFromQuestion({
    statement: "First paragraph.\n\nSecond paragraph.\nExplanation:\nLine 1\n  Indented line 2",
    ioFormat: "Input Format: Line 1 is N.\nOutput Format: Print sum.",
    constraints: "1 <= N <= 10^5\n-10^9 <= A[i] <= 10^9",
  });
  assert.ok(blocks.some((b) => b.type === "heading" && b.text === "Input Format"), "Input Format heading expected");
  assert.ok(blocks.some((b) => b.type === "heading" && b.text === "Output Format"), "Output Format heading expected");
  assert.ok(blocks.some((b) => b.type === "heading" && b.text === "Explanation"), "Explanation heading expected");
  assert.ok(
    blocks.some((b) => b.type === "paragraph" && b.text.includes("Line 1\n  Indented line 2")),
    "Indentation and newlines must be preserved"
  );
  assert.ok(blocks.some((b) => b.type === "constraints" && b.items.length === 2), "Constraints must split into 2 lines");
  log("1. Content block formatting & newline/indentation preservation verified");

  const ts = Date.now();
  const pass = "FmtTimer#2026!";
  const passHash = await bcrypt.hash(pass, 10);

  const teacherUser = await prisma.user.create({
    data: {
      email: `fmt.teacher.${ts}@exam.local`,
      passwordHash: passHash,
      fullName: "Fmt Teacher",
      role: Role.TEACHER,
      mustChangePassword: false,
      teacher: { create: { department: "CSE" } },
    },
    include: { teacher: true },
  });

  const studentUser = await prisma.user.create({
    data: {
      email: `fmt.student.${ts}@exam.local`,
      passwordHash: passHash,
      fullName: "Fmt Student",
      role: Role.STUDENT,
      mustChangePassword: false,
      student: { create: { department: "CSE", yearOfStudy: 3, rollNumber: `FMT${ts}` } },
    },
    include: { student: true },
  });

  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  const question = await prisma.question.create({
    data: {
      type: "CODING",
      title: `Format & Timer Q ${ts}`,
      statement: "Compute the sum of array elements.",
      ioFormat: "Input Format:\nFirst line: N\nSecond line: N integers\nOutput Format:\nSingle integer sum",
      constraints: "1 <= N <= 1000\n0 <= A[i] <= 10^6",
      difficulty: "Easy",
      topic: "Arrays",
      marks: 10,
      createdByTeacherId: teacherUser.teacher.id,
      testCases: {
        create: [
          {
            input: "3\n1 2 3",
            expectedOutput: "6",
            isSample: true,
            isHidden: false,
            explanation: "1 + 2 + 3 = 6\nLine 2 explanation",
            position: 0,
          },
          {
            input: "2\n10 20",
            expectedOutput: "30",
            isSample: false,
            isHidden: true,
            position: 1,
          },
        ],
      },
    },
  });

  const now = Date.now();
  const exam = await prisma.exam.create({
    data: {
      title: `Format & Timer Exam ${ts}`,
      examType: "Weekly Quiz",
      examMode: "CODING_ONLY",
      startTime: new Date(now - 60_000),
      endTime: new Date(now + 120 * 60_000),
      durationMinutes: 60,
      status: "LIVE",
      isPractice: true,
      proctoringConfig: { requireCamera: false, requireFullscreen: false },
      totalMarks: 10,
      createdByTeacherId: teacherUser.teacher.id,
      examQuestions: { create: [{ questionId: question.id, position: 0, marks: 10 }] },
      examStudents: { create: [{ studentId: studentUser.student.id, accessCode: `FMT${ts}` }] },
    },
  });

  try {
    const cookie = await loginApi(studentUser.email, pass);

    // 2. Start exam and verify exact eligibleSubmitAt = startedAt + durationMinutes/2
    const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);
    const startData = await startRes.json();
    const attemptId = startData.attempt.id;
    const expectedEligibleMs =
      new Date(startData.attempt.startedAt).getTime() + (exam.durationMinutes * 60 * 1000) / 2;
    assert.equal(
      new Date(startData.attempt.eligibleSubmitAt).getTime(),
      expectedEligibleMs,
      "eligibleSubmitAt must equal startedAt + (durationMinutes * 60_000 / 2)"
    );
    log("2. Authoritative unlock formula examStartTime + (totalExamDuration / 2) verified");

    // 3. Early submission rejection (403 before 50%)
    const earlyRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(earlyRes.status, 403, "Early manual final-submit must be rejected with 403");
    const earlyData = await earlyRes.json();
    assert.ok(earlyData.error?.includes("50%"), "Error must explain 50% duration rule");
    log("3. Server-side early submission rejection (403) verified");

    // 4. Browser check: multiline test case formatting + Final Submit disabled + countdown persists after refresh
    const browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: HEADLESS,
      args: ["--no-sandbox"],
    });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 850 } });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      await page.fill("#email", studentUser.email);
      await page.fill("#password", pass);
      await page.click('button[type="submit"]');
      await page.waitForURL("**/student**", { timeout: 15000 });

      await page.goto(`${BASE_URL}/student/exam/${exam.id}/take`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="leetcode-question-view"]', { timeout: 15000 });
      await page.waitForSelector('[data-testid="sample-case-input"]', { timeout: 10000 });
      await page.waitForSelector('[data-testid="sample-case-explanation"]', { timeout: 10000 });

      const inputText = await page.locator('[data-testid="sample-case-input"]').innerText();
      assert.ok(inputText.includes("3") && inputText.includes("1 2 3"), "Sample input lines must render");
      const expText = await page.locator('[data-testid="sample-case-explanation"]').innerText();
      assert.ok(expText.includes("Line 2 explanation"), "Sample explanation must preserve lines");

      await page.waitForSelector('[data-testid="half-time-countdown"]', { timeout: 10000 });
      assert.equal(await page.locator('[data-testid="final-submit-btn"]').isDisabled(), true);
      const t1 = await page.locator('[data-testid="half-time-countdown"]').innerText();

      await page.waitForTimeout(2100);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="half-time-countdown"]', { timeout: 15000 });
      const t2 = await page.locator('[data-testid="half-time-countdown"]').innerText();
      assert.notEqual(t1, t2, "Half-time countdown must continue from server timestamp across refresh");
      assert.equal(await page.locator('[data-testid="final-submit-btn"]').isDisabled(), true);
      log("4. Browser formatting, multiline explanation, and refresh-persistent unlock countdown verified");

      // 5. Simulate 50% elapsed by shifting startedAt back 31 minutes -> verify unlock & submit
      await prisma.attempt.update({
        where: { id: attemptId },
        data: { startedAt: new Date(Date.now() - 31 * 60_000) },
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-testid="final-submit-btn"]', { timeout: 15000 });
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="final-submit-btn"]')?.hasAttribute("disabled"),
        { timeout: 10000 }
      );
      log("5. Final Submit unlocked automatically after 50% elapsed");
    } finally {
      await browser.close();
    }

    // 6. Timeout auto-submission + duplicate submission idempotency
    const freshCookie = await loginApi(studentUser.email, pass);
    await prisma.attempt.update({
      where: { id: attemptId },
      data: {
        startedAt: new Date(Date.now() - 10 * 60_000), // even < 50%, TIMEOUT must still auto-submit!
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    const timeoutRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: freshCookie },
      body: JSON.stringify({ reason: "TIMEOUT" }),
    });
    assert.equal(timeoutRes.status, 200);
    const timeoutData = await timeoutRes.json();
    assert.equal(timeoutData.attempt.status, "AUTO_SUBMITTED_TIMEOUT");
    assert.equal(timeoutData.attempt.isLocked, true);

    // Duplicate submission must return idempotently
    const dupRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: freshCookie },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(dupRes.status, 200);
    const dupData = await dupRes.json();
    assert.equal(dupData.alreadySubmitted, true);
    log("6. Timeout auto-submission and duplicate submission prevention verified");

    log("ALL FORMATTING & HALF-TIME TIMER TESTS PASSED!");
  } finally {
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.question.delete({ where: { id: question.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("FMT TIMER TEST FAILED:", err);
  process.exit(1);
});
