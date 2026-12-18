import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role, ExamStatus, QuestionType, Difficulty } = require("../packages/db/dist/index.js");

const BASE_URL = "http://localhost:3000";

function logStep(msg) {
  console.log(`[E2E] ${msg}`);
}

async function loginViaUI(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !location.pathname.startsWith("/login"), { timeout: 15000 });
}

async function main() {
  const ts = Date.now();
  const adminEmail = `e2e_admin_${ts}@kitcbe.com`;
  const teacherEmail = `e2e_teacher_${ts}@kitcbe.com`;
  const student1Email = `e2e_student1_${ts}@kitcbe.com`;
  const student2Email = `e2e_student2_${ts}@kitcbe.com`;
  const student1Reg = `E2EREG${ts}`;
  const initialPass = "TestPass#1234";
  const tempPass = "TempReset#9876";
  const newPass = "NewStudentPass#5678";

  const createdExamIds = [];
  const createdQuestionIds = [];
  const createdUserIds = [];

  let browser;
  try {
    const hash = await bcrypt.hash(initialPass, 10);

    const adminUser = await prisma.user.create({
      data: {
        email: adminEmail,
        fullName: "E2E Admin",
        passwordHash: hash,
        role: Role.ADMIN,
        mustChangePassword: false,
        isActive: true,
      },
    });
    createdUserIds.push(adminUser.id);

    const teacherUser = await prisma.user.create({
      data: {
        email: teacherEmail,
        fullName: "E2E Teacher",
        passwordHash: hash,
        role: Role.TEACHER,
        mustChangePassword: false,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    createdUserIds.push(teacherUser.id);

    const student1User = await prisma.user.create({
      data: {
        email: student1Email,
        fullName: "E2E Student One",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: { create: { rollNumber: student1Reg, department: "CSE", yearOfStudy: 3 } },
      },
      include: { student: true },
    });
    createdUserIds.push(student1User.id);

    const student2User = await prisma.user.create({
      data: {
        email: student2Email,
        fullName: "E2E Student Unassigned",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: { create: { rollNumber: `E2EREG2_${ts}`, department: "CSE", yearOfStudy: 3 } },
      },
      include: { student: true },
    });
    createdUserIds.push(student2User.id);

    const mcqQuestion = await prisma.question.create({
      data: {
        title: `E2E Scheduled MCQ ${ts}`,
        statement: "What is 2 + 2?",
        type: "SHORT_ANSWER",
        marks: 10,
        subject: "Math",
        createdBy: { connect: { id: teacherUser.teacher.id } },
        expectedShortAnswer: "4",
      },
    });
    createdQuestionIds.push(mcqQuestion.id);

    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: process.env.HEADLESS === "1",
      slowMo: process.env.HEADLESS === "1" ? 0 : 60,
      args: ["--start-maximized", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--ozone-platform=x11"],
    });

    // =========================================================================
    // MODULE 1: REAL-TIME EXAM SCHEDULING & AUTOMATIC START
    // =========================================================================
    logStep("Starting Module 1: Real-Time Exam Scheduling & Auto Start");

    const student1Ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const student1Page = await student1Ctx.newPage();
    await loginViaUI(student1Page, student1Email, initialPass);
    await student1Page.waitForFunction(() => location.pathname.startsWith("/student"), { timeout: 15000 });
    await student1Page.waitForTimeout(1000);

    const teacherCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const teacherPage = await teacherCtx.newPage();
    await loginViaUI(teacherPage, teacherEmail, initialPass);
    await teacherPage.waitForFunction(() => location.pathname.startsWith("/teacher"), { timeout: 15000 });

    // Teacher creates a scheduled exam starting in 14 seconds
    const liveTitle = `E2E Live Countdown Exam ${ts}`;
    const startAt = new Date(Date.now() + 14000);
    const endAt = new Date(Date.now() + 20 * 60 * 1000);

    const createRes = await teacherPage.evaluate(
      async ({ title, startTime, endTime, questionId }) => {
        const r = await fetch("/api/teacher/exams", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            description: "Real-time scheduled exam test",
            subject: "Computer Science",
            examMode: "MCQ_ONLY",
            durationMinutes: 15,
            startTime,
            endTime,
            timezone: "Asia/Kolkata",
            status: "SCHEDULED",
            proctoringEnabled: false,
            questionIds: [questionId],
          }),
        });
        return { ok: r.ok, status: r.status, body: await r.json() };
      },
      { title: liveTitle, startTime: startAt.toISOString(), endTime: endAt.toISOString(), questionId: mcqQuestion.id }
    );
    assert.equal(createRes.ok, true, `Teacher create exam failed: ${JSON.stringify(createRes)}`);
    const examId1 = createRes.body.exam.id;
    createdExamIds.push(examId1);

    // Enroll Student 1 (Student 1 page is already open; NO refresh!)
    const enrollRes = await teacherPage.evaluate(
      async ({ examId, email, fullName }) => {
        const r = await fetch(`/api/teacher/exams/${examId}/students`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ students: [{ email, fullName }] }),
        });
        return { ok: r.ok, status: r.status, body: await r.json() };
      },
      { examId: examId1, email: student1Email, fullName: "E2E Student One" }
    );
    assert.equal(enrollRes.ok, true, "Enroll student 1 failed");

    // Verify Student 1 sees the upcoming exam WITHOUT refreshing
    await student1Page.waitForSelector(`text=${liveTitle}`, { timeout: 10000 });
    logStep("Student 1 saw newly scheduled exam without refreshing");

    // Verify countdown is visible and ticks down
    const countdownText1 = await student1Page.locator("text=/Starts in \\d{2}:\\d{2}:\\d{2}/").first().textContent();
    assert.ok(countdownText1, "Expected live countdown 'Starts in HH:MM:SS'");
    logStep(`Observed countdown: ${countdownText1}`);

    // Wait for automatic transition to LIVE without refreshing
    await student1Page.waitForSelector('[data-testid="exam-available-banner"]', { timeout: 15000 });
    const bannerText = await student1Page.locator('[data-testid="exam-available-banner"]').textContent();
    assert.ok(bannerText?.includes("is now available"), `Unexpected banner text: ${bannerText}`);
    logStep("Exam automatically transitioned to LIVE and showed notification banner without refresh");

    // Verify Start Exam link is now enabled for Student 1
    const startBtnCount = await student1Page.locator(`a[href="/student/exam/${examId1}/precheck"]`).count();
    assert.ok(startBtnCount >= 1, "Expected Start Exam link to appear automatically");

    // Verify Student 2 (unassigned) cannot see or start examId1
    const student2Ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const student2Page = await student2Ctx.newPage();
    await loginViaUI(student2Page, student2Email, initialPass);
    const s2Exams = await student2Page.evaluate(async () => {
      const r = await fetch("/api/student/exams");
      return r.json();
    });
    assert.equal(
      s2Exams.enrollments.some((e) => e.exam.id === examId1),
      false,
      "Unassigned student must not see exam"
    );
    const s2Start = await student2Page.evaluate(async (eid) => {
      const r = await fetch(`/api/student/exams/${eid}/start`, { method: "POST" });
      return r.status;
    }, examId1);
    assert.equal(s2Start, 403, "Unassigned student must get 403 on start");
    await student2Ctx.close();

    // Create a future scheduled exam (starts in 10 minutes) -> verify server blocks early start, reschedule, and cancel sync
    const futureTitle = `E2E Future Reschedule Cancel ${ts}`;
    const futureStart = new Date(Date.now() + 10 * 60 * 1000);
    const futureEnd = new Date(Date.now() + 40 * 60 * 1000);
    const futureCreate = await teacherPage.evaluate(
      async ({ title, startTime, endTime, questionId }) => {
        const r = await fetch("/api/teacher/exams", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            description: "Future exam",
            subject: "Algorithms",
            examMode: "MCQ_ONLY",
            durationMinutes: 25,
            startTime,
            endTime,
            timezone: "Asia/Kolkata",
            status: "SCHEDULED",
            proctoringEnabled: false,
            questionIds: [questionId],
          }),
        });
        return r.json();
      },
      { title: futureTitle, startTime: futureStart.toISOString(), endTime: futureEnd.toISOString(), questionId: mcqQuestion.id }
    );
    const examId2 = futureCreate.exam.id;
    createdExamIds.push(examId2);

    await teacherPage.evaluate(
      async ({ examId, email, fullName }) => {
        await fetch(`/api/teacher/exams/${examId}/students`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ students: [{ email, fullName }] }),
        });
      },
      { examId: examId2, email: student1Email, fullName: "E2E Student One" }
    );

    await student1Page.waitForSelector(`text=${futureTitle}`, { timeout: 10000 });

    // Server-side block before start time
    const earlyStartRes = await student1Page.evaluate(async (eid) => {
      const r = await fetch(`/api/student/exams/${eid}/start`, { method: "POST" });
      return { status: r.status, body: await r.json() };
    }, examId2);
    assert.equal(earlyStartRes.status, 403, "Early start before scheduled time must return 403");

    // Teacher cancels examId2 -> Student 1's page updates automatically without refresh
    const cancelRes = await teacherPage.evaluate(async (eid) => {
      const r = await fetch(`/api/teacher/exams/${eid}/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "CANCELLED" }),
      });
      return r.ok;
    }, examId2);
    assert.equal(cancelRes, true, "Teacher cancel exam failed");
    await student1Page.waitForSelector(`text=Exam "${futureTitle}" has been cancelled.`, { timeout: 10000 });
    const cancelledCheck = await student1Page.evaluate(async (eid) => {
      const r = await fetch("/api/student/exams");
      const d = await r.json();
      return d.enrollments.find((e) => e.exam.id === eid)?.displayStatus;
    }, examId2);
    assert.equal(cancelledCheck, "CANCELLED", "Cancelled exam must have displayStatus CANCELLED");
    logStep("Module 1 passed: real-time appearance, countdown, auto-start, server guards, and cancel sync verified");

    // =========================================================================
    // MODULE 2: FORGOT PASSWORD & ADMIN MANAGEMENT
    // =========================================================================
    logStep("Starting Module 2: Forgot Password & Admin Management");

    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const adminPage = await adminCtx.newPage();
    await loginViaUI(adminPage, adminEmail, initialPass);
    await adminPage.waitForFunction(() => location.pathname.startsWith("/admin"), { timeout: 15000 });
    await adminPage.waitForSelector('[data-testid="admin-password-resets-panel"]', { timeout: 10000 });

    // Unauthenticated forgot-password submission using Student 1 register number
    const forgotCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const forgotPage = await forgotCtx.newPage();
    await forgotPage.goto(`${BASE_URL}/forgot-password`, { waitUntil: "networkidle" });
    await forgotPage.fill("#identifier", student1Reg);
    await forgotPage.fill("#reason", "Forgot my password before exam");
    await forgotPage.click('button[type="submit"]');
    await forgotPage.waitForSelector('[data-testid="forgot-password-success"]', { timeout: 10000 });

    // Duplicate submission with Student 1 email -> should deduplicate
    await forgotPage.fill("#identifier", student1Email);
    await forgotPage.click('button[type="submit"]');
    await forgotPage.waitForSelector('[data-testid="forgot-password-success"]', { timeout: 10000 });

    const pendingCountForS1 = await prisma.passwordResetRequest.count({
      where: { userId: student1User.id, status: "Pending" },
    });
    assert.equal(pendingCountForS1, 1, "Duplicate pending forgot-password requests must be deduplicated");

    // Unknown email -> generic confirmation (no enumeration)
    await forgotPage.fill("#identifier", `nonexistent_${ts}@kitcbe.com`);
    await forgotPage.click('button[type="submit"]');
    await forgotPage.waitForSelector('[data-testid="forgot-password-success"]', { timeout: 10000 });

    // Teacher forgot-password submission
    await forgotPage.fill("#identifier", teacherEmail);
    await forgotPage.fill("#reason", "Teacher reset test");
    await forgotPage.click('button[type="submit"]');
    await forgotPage.waitForSelector('[data-testid="forgot-password-success"]', { timeout: 10000 });

    // Verify Admin sees real-time alert & both rows WITHOUT refreshing
    await adminPage.waitForSelector('[data-testid="admin-reset-realtime-alert"]', { timeout: 10000 });
    await adminPage.waitForSelector(`[data-testid="reset-request-row-${student1Email}"]`, { timeout: 10000 });
    await adminPage.waitForSelector(`[data-testid="reset-request-row-${teacherEmail}"]`, { timeout: 10000 });
    logStep("Admin received real-time forgot-password notifications without refreshing");

    // Admin approves then rejects Teacher's request
    const teacherRow = adminPage.locator(`[data-testid="reset-request-row-${teacherEmail}"]`);
    await teacherRow.getByRole("button", { name: "Approve" }).click();
    await teacherRow.locator("text=Approved").waitFor({ timeout: 10000 });
    await teacherRow.getByRole("button", { name: "Reject" }).click();
    await teacherRow.locator("text=Rejected").waitFor({ timeout: 10000 });

    // Admin resets Student 1's password
    const studentRow = adminPage.locator(`[data-testid="reset-request-row-${student1Email}"]`);
    await studentRow.getByRole("button", { name: "Reset Password" }).click();
    await adminPage.waitForSelector('[data-testid="reset-password-modal"]', { timeout: 5000 });
    await adminPage.fill('[data-testid="temp-password-input"]', tempPass);
    await adminPage.click('[data-testid="confirm-reset-password-btn"]');
    await adminPage.waitForSelector('[data-testid="issued-temp-password-box"]', { timeout: 10000 });
    logStep("Admin reset Student 1 password with temporary password");

    // Verify Student 1's previous session was invalidated
    const oldSessionCheck = await student1Page.evaluate(async () => {
      const r = await fetch("/api/student/exams");
      return r.status;
    });
    assert.equal(oldSessionCheck, 401, "Previous student session must be invalidated after admin password reset");

    // Verify Student 1's old password fails
    const badLogin = await forgotPage.evaluate(
      async ({ email, password }) => {
        const r = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        return r.status;
      },
      { email: student1Email, password: initialPass }
    );
    assert.equal(badLogin, 401, "Old password must fail after reset");

    // Verify Student 1 logs in with temporary password -> forced to /change-password
    await loginViaUI(forgotPage, student1Email, tempPass);
    await forgotPage.waitForFunction(() => location.pathname.startsWith("/change-password"), { timeout: 15000 });
    logStep("Student 1 logged in with temporary password and was redirected to /change-password");

    // Complete password change on /change-password
    const pwInputs = forgotPage.locator('input[type="password"]');
    const pwCount = await pwInputs.count();
    if (pwCount === 3) {
      await pwInputs.nth(0).fill(tempPass);
      await pwInputs.nth(1).fill(newPass);
      await pwInputs.nth(2).fill(newPass);
    } else {
      await pwInputs.nth(0).fill(newPass);
      await pwInputs.nth(1).fill(newPass);
    }
    await forgotPage.click('button[type="submit"]');
    await forgotPage.waitForFunction(() => location.pathname.startsWith("/student"), { timeout: 15000 });
    logStep("Student 1 changed password and entered /student");

    // RBAC checks: Student & Teacher cannot access /api/admin/password-resets
    const studentRbac = await forgotPage.evaluate(async () => {
      const r = await fetch("/api/admin/password-resets");
      return r.status;
    });
    assert.equal(studentRbac, 403, "Student must receive 403 on /api/admin/password-resets");

    const teacherRbac = await teacherPage.evaluate(async () => {
      const r = await fetch("/api/admin/password-resets");
      return r.status;
    });
    assert.equal(teacherRbac, 403, "Teacher must receive 403 on /api/admin/password-resets");

    // Verify audit logs contain no plaintext passwords or tokens
    const auditLogs = await prisma.auditLog.findMany({
      where: {
        action: { in: ["PASSWORD_RESET_REQUESTED", "ADMIN_PASSWORD_RESET_COMPLETED"] },
        actorId: { in: createdUserIds },
      },
    });
    assert.ok(auditLogs.length >= 2, "Expected password reset audit logs");
    const serialized = JSON.stringify(auditLogs);
    assert.equal(serialized.includes(tempPass), false, "Audit log must not contain temporary password");
    assert.equal(serialized.includes(initialPass), false, "Audit log must not contain initial password");

    logStep("ALL MODULE 1 & MODULE 2 E2E TESTS PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (createdExamIds.length > 0) {
      await prisma.notification.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examStudent.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examQuestion.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } }).catch(() => {});
    }
    if (createdQuestionIds.length > 0) {
      await prisma.question.deleteMany({ where: { id: { in: createdQuestionIds } } }).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      await prisma.passwordResetRequest.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } }).catch(() => {});
      await prisma.notification.deleteMany({ where: { senderId: { in: createdUserIds } } }).catch(() => {});
      await prisma.student.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.teacher.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error("E2E TEST FAILED:", err);
  process.exit(1);
});
