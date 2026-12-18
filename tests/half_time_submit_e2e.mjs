import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma, Role } = require("../packages/db/dist/index.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "1";

function log(msg) {
  console.log(`[HALF-TIME-E2E] ${msg}`);
}

async function loginCookie(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": `10.8.${Math.floor(Math.random() * 200)}.1` },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.ok, true, `Login failed for ${email}`);
  return res.headers.get("set-cookie") || "";
}

async function main() {
  const pass = "Pass@12345";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();
  const teacher = await prisma.teacher.findFirst();
  assert.ok(teacher, "Seeded teacher required");

  const createdUserIds = [];
  const createdExamIds = [];
  const createdQIds = [];

  const q = await prisma.question.create({
    data: {
      type: "MCQ_SINGLE",
      title: `HalfTime Q ${ts}`,
      statement: "Select option A.",
      difficulty: "Easy",
      topic: "General",
      marks: 10,
      createdByTeacherId: teacher.id,
      mcqOptions: {
        create: [
          { label: "Option A", isCorrect: true, position: 0 },
          { label: "Option B", isCorrect: false, position: 1 },
        ],
      },
    },
  });
  createdQIds.push(q.id);

  async function makeStudent(tag) {
    const u = await prisma.user.create({
      data: {
        email: `e2e_ht_${tag}_${ts}@exam.local`,
        fullName: `HalfTime ${tag}`,
        passwordHash: hash,
        role: Role.STUDENT,
        student: { create: { rollNumber: `RHT${tag}${ts}`, department: "CSE", yearOfStudy: 2, section: "A" } },
      },
      include: { student: true },
    });
    createdUserIds.push(u.id);
    await prisma.rulesAcceptance.create({
      data: { studentId: u.student.id, rulesVersion: "1.0" },
    });
    return u;
  }

  let examSeq = 0;
  async function makeExam(title, durationMinutes, studentIds) {
    const seq = ++examSeq;
    const ex = await prisma.exam.create({
      data: {
        title,
        examType: "Mock Test",
        examMode: "MCQ_ONLY",
        durationMinutes,
        startTime: new Date(Date.now() - 120 * 60_000),
        endTime: new Date(Date.now() + 180 * 60_000),
        status: "LIVE",
        isPractice: true,
        totalMarks: 10,
        createdByTeacherId: teacher.id,
        examQuestions: { create: [{ questionId: q.id, position: 0, marks: 10 }] },
        examStudents: {
          create: studentIds.map((sid, i) => ({ studentId: sid, accessCode: `HT${seq}${i}${String(ts).slice(-5)}` })),
        },
      },
    });
    createdExamIds.push(ex.id);
    return ex;
  }

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: HEADLESS,
    args: ["--no-sandbox"],
  });

  try {
    // 1, 2, 5, 6, 7, 8, 10: 1-hour exam in real Chrome + direct API checks
    const s1 = await makeStudent("s1");
    const s2 = await makeStudent("s2");
    const exam60 = await makeExam(`E2E HalfTime 60m ${ts}`, 60, [s1.student.id, s2.student.id]);
    const cookie1 = await loginCookie(s1.email, pass);
    const cookie2 = await loginCookie(s2.email, pass);

    // Start exam for s1 (startedAt = now -> eligible in 30m)
    const start1 = await fetch(`${BASE_URL}/api/student/exams/${exam60.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie1 },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    const att1Id = start1.attempt.id;

    // Test 7: Direct API submission before half-time (both MANUAL and spoofed TIMEOUT) -> rejected 403
    const earlyManual = await fetch(`${BASE_URL}/api/student/attempts/${att1Id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie1 },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(earlyManual.status, 403, "Direct MANUAL submit before half-time must return 403");
    const earlyJson = await earlyManual.json();
    assert.equal(
      earlyJson.error,
      "Final submission is not available until 50% of the exam duration has elapsed."
    );

    const spoofTimeout = await fetch(`${BASE_URL}/api/student/attempts/${att1Id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie1 },
      body: JSON.stringify({ reason: "TIMEOUT" }),
    });
    assert.equal(spoofTimeout.status, 403, "Spoofed TIMEOUT before expiresAt must still be rejected 403");
    log("7. Direct API submission & spoofed TIMEOUT before half-time rejected with 403");

    // Browser UI tests (1, 5, 6, 2)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.fill('input[type="email"]', s1.email);
    await page.fill('input[type="password"]', pass);
    await page.click('button[type="submit"]');
    await page.waitForURL("**/student**", { timeout: 15000 });
    await page.goto(`${BASE_URL}/student/exam/${exam60.id}/take`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="final-submit-btn"]', { timeout: 15000 });

    // Test 1: Disabled before 30 minutes + minimal countdown inside button
    assert.equal(await page.locator('[data-testid="final-submit-btn"]').isDisabled(), true, "Final Submit must be disabled before 30m");
    const cdText = await page.locator('[data-testid="half-time-countdown"]').textContent();
    assert.ok(/\d{2}:\d{2}/.test(cdText || ""), `Expected MM:SS countdown, got: ${cdText}`);
    const headerText = await page.locator("header").textContent();
    assert.ok(!headerText?.includes("Final submission available in"), "Must not show verbose half-time text");
    log("1. 60-min exam: Final Submit disabled before 30 minutes with minimal countdown");

    // Test 5: Refresh before half-time -> still disabled
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="final-submit-btn"]', { timeout: 15000 });
    assert.equal(await page.locator('[data-testid="final-submit-btn"]').isDisabled(), true, "Final Submit must remain disabled after refresh");
    log("5. Refresh before half-time: Final Submit still disabled");

    // Test 6: Disconnect and reconnect -> countdown restored
    await ctx.setOffline(true);
    await page.waitForTimeout(1200);
    await ctx.setOffline(false);
    await page.waitForSelector('[data-testid="half-time-countdown"]', { timeout: 5000 });
    assert.equal(await page.locator('[data-testid="final-submit-btn"]').isDisabled(), true, "Final Submit remains disabled after reconnect");
    log("6. Disconnect & reconnect: countdown restored accurately");

    // Test 11: Two students in same exam have independent eligibility timestamps
    // Make s1 started 29m58s ago (about to cross 30m), while s2 starts now (not eligible for 30m)
    await prisma.attempt.update({
      where: { id: att1Id },
      data: { startedAt: new Date(Date.now() - (30 * 60 - 2) * 1000) },
    });
    const start2 = await fetch(`${BASE_URL}/api/student/exams/${exam60.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie2 },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    const att2Id = start2.attempt.id;

    // Reload s1 so it picks up startedAt = 29m58s ago, then wait 3s without refreshing to observe automatic enable!
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="final-submit-btn"]', { timeout: 15000 });
    await page.waitForSelector('[data-testid="final-submit-btn"]:not([disabled])', { timeout: 8000 });
    assert.equal(await page.locator('[data-testid="half-time-countdown"]').count(), 0, "Countdown must disappear after half-time");
    const btnText = (await page.locator('[data-testid="final-submit-btn"]').textContent())?.trim();
    assert.equal(btnText, "Final Submit", "Button must display only Final Submit after half-time");
    log("2. 60-min exam: Final Submit auto-enabled at 30 minutes without refresh");

    // Meanwhile s2 in the SAME exam is still blocked!
    const s2Early = await fetch(`${BASE_URL}/api/student/attempts/${att2Id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie2 },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(s2Early.status, 403, "Student 2 in same exam must still be blocked");
    log("11. Two students in same exam have independent eligibility timestamps");

    // Test 8 & 10: Direct API submission after half-time accepted, and duplicate prevented
    const s1Res = await page.evaluate(async (id) => {
      const r1 = await fetch(`/api/student/attempts/${id}/final-submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "MANUAL" }),
      });
      const j1 = await r1.json();
      const r2 = await fetch(`/api/student/attempts/${id}/final-submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "MANUAL" }),
      });
      const j2 = await r2.json();
      return { s1: r1.status, j1, s2: r2.status, j2 };
    }, att1Id);
    assert.equal(s1Res.s1, 200, "Submission after half-time must succeed");
    assert.equal(s1Res.j1.alreadySubmitted, false);
    assert.equal(s1Res.s2, 200);
    assert.equal(s1Res.j2.alreadySubmitted, true, "Duplicate submission must be idempotent");
    log("8 & 10. Direct API submission after half-time accepted & duplicate prevented");

    await ctx.close();

    // Test 3: 30-minute exam -> enabled at 15 minutes
    const s3 = await makeStudent("s3");
    const exam30 = await makeExam(`E2E HalfTime 30m ${ts}`, 30, [s3.student.id]);
    const cookie3 = await loginCookie(s3.email, pass);
    const start3 = await fetch(`${BASE_URL}/api/student/exams/${exam30.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie3 },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    await prisma.attempt.update({
      where: { id: start3.attempt.id },
      data: { startedAt: new Date(Date.now() - 14 * 60_000) }, // 14m < 15m
    });
    const res3Before = await fetch(`${BASE_URL}/api/student/attempts/${start3.attempt.id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie3 },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(res3Before.status, 403);
    await prisma.attempt.update({
      where: { id: start3.attempt.id },
      data: { startedAt: new Date(Date.now() - 15 * 60_000 - 1000) }, // > 15m
    });
    const res3After = await fetch(`${BASE_URL}/api/student/attempts/${start3.attempt.id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie3 },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(res3After.status, 200);
    log("3. 30-minute exam enabled at 15 minutes verified");

    // Test 4: 90-minute exam -> enabled at 45 minutes
    const s4 = await makeStudent("s4");
    const exam90 = await makeExam(`E2E HalfTime 90m ${ts}`, 90, [s4.student.id]);
    const cookie4 = await loginCookie(s4.email, pass);
    const start4 = await fetch(`${BASE_URL}/api/student/exams/${exam90.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie4 },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    await prisma.attempt.update({
      where: { id: start4.attempt.id },
      data: { startedAt: new Date(Date.now() - 44 * 60_000) }, // 44m < 45m
    });
    const res4Before = await fetch(`${BASE_URL}/api/student/attempts/${start4.attempt.id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie4 },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(res4Before.status, 403);
    await prisma.attempt.update({
      where: { id: start4.attempt.id },
      data: { startedAt: new Date(Date.now() - 45 * 60_000 - 1000) }, // > 45m
    });
    const res4After = await fetch(`${BASE_URL}/api/student/attempts/${start4.attempt.id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie4 },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(res4After.status, 200);
    log("4. 90-minute exam enabled at 45 minutes verified");

    // Test 9: Exam reaches end time before half-time -> automatic TIMEOUT submission still works
    const s5 = await makeStudent("s5");
    const examExp = await makeExam(`E2E HalfTime Exp ${ts}`, 60, [s5.student.id]);
    const cookie5 = await loginCookie(s5.email, pass);
    const start5 = await fetch(`${BASE_URL}/api/student/exams/${examExp.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie5 },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    await prisma.attempt.update({
      where: { id: start5.attempt.id },
      data: {
        startedAt: new Date(Date.now() - 2 * 60_000), // only 2m elapsed (< 30m)
        expiresAt: new Date(Date.now() - 1000), // but exam ended 1s ago!
      },
    });
    const resExp = await fetch(`${BASE_URL}/api/student/attempts/${start5.attempt.id}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: cookie5 },
      body: JSON.stringify({ reason: "TIMEOUT" }),
    });
    assert.equal(resExp.status, 200, "Expired attempt must auto-submit even before half-time");
    const resExpJson = await resExp.json();
    assert.equal(resExpJson.attempt.status, "AUTO_SUBMITTED_TIMEOUT");
    log("9. Auto-submission at exam end time before half-time verified");

    log("ALL 11 HALF-TIME SUBMISSION TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    if (createdExamIds.length > 0) {
      await prisma.answer.deleteMany({ where: { attempt: { examId: { in: createdExamIds } } } }).catch(() => {});
      await prisma.attempt.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examStudent.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examQuestion.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } }).catch(() => {});
    }
    if (createdQIds.length > 0) {
      await prisma.mcqOption.deleteMany({ where: { questionId: { in: createdQIds } } }).catch(() => {});
      await prisma.question.deleteMany({ where: { id: { in: createdQIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("HALF-TIME E2E FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
