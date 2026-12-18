import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = "http://localhost:3000";

function logStep(msg) {
  console.log(`[ACBS-E2E] ${msg}`);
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
  let browser;

  try {
    const hash = await bcrypt.hash(pass, 10);

    const adminUser = await prisma.user.create({
      data: {
        email: `e2e_acbs_admin_${ts}@kitcbe.com`,
        fullName: "ACBS Admin",
        passwordHash: hash,
        role: Role.ADMIN,
        mustChangePassword: false,
        isActive: true,
      },
    });
    createdUserIds.push(adminUser.id);

    const teacherUser = await prisma.user.create({
      data: {
        email: `e2e_acbs_teacher_${ts}@kitcbe.com`,
        fullName: "ACBS Teacher",
        passwordHash: hash,
        role: Role.TEACHER,
        mustChangePassword: false,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    createdUserIds.push(teacherUser.id);

    const cseStudents = [];
    for (let i = 0; i < 3; i++) {
      const u = await prisma.user.create({
        data: {
          email: `e2e_acbs_cse${i}_${ts}@kitcbe.com`,
          fullName: `ACBS CSE Student ${i}`,
          passwordHash: hash,
          role: Role.STUDENT,
          mustChangePassword: false,
          isActive: true,
          student: {
            create: {
              rollNumber: `ACBSCSE${i}_${ts}`,
              department: "CSE",
              yearOfStudy: 3,
              section: "A",
              rulesAcceptances: { create: { rulesVersion: "1.0" } },
            },
          },
        },
        include: { student: true },
      });
      createdUserIds.push(u.id);
      cseStudents.push(u);
    }

    const disabledCse = await prisma.user.create({
      data: {
        email: `e2e_acbs_disabled_${ts}@kitcbe.com`,
        fullName: "ACBS Disabled CSE",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: false,
        student: {
          create: {
            rollNumber: `ACBSDIS_${ts}`,
            department: "CSE",
            yearOfStudy: 3,
            section: "A",
          },
        },
      },
      include: { student: true },
    });
    createdUserIds.push(disabledCse.id);

    const eceStudent = await prisma.user.create({
      data: {
        email: `e2e_acbs_ece_${ts}@kitcbe.com`,
        fullName: "ACBS ECE Student",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: {
          create: {
            rollNumber: `ACBSECE_${ts}`,
            department: "ECE",
            yearOfStudy: 2,
            section: "B",
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });
    createdUserIds.push(eceStudent.id);

    // 2 Coding Questions
    const q1 = await prisma.question.create({
      data: {
        title: `ACBS Double Input ${ts}`,
        statement: "Read an integer and print 2*n",
        type: "CODING",
        marks: 10,
        subject: "Python",
        allowedLanguages: ["python"],
        createdBy: { connect: { id: teacherUser.teacher.id } },
        testCases: {
          create: [
            { input: "5", expectedOutput: "10", isHidden: false, position: 0 },
            { input: "7", expectedOutput: "14", isHidden: true, position: 1 },
          ],
        },
      },
    });
    createdQuestionIds.push(q1.id);

    const q2 = await prisma.question.create({
      data: {
        title: `ACBS Triple Input ${ts}`,
        statement: "Read an integer and print 3*n",
        type: "CODING",
        marks: 10,
        subject: "Python",
        allowedLanguages: ["python"],
        createdBy: { connect: { id: teacherUser.teacher.id } },
        testCases: {
          create: [
            { input: "4", expectedOutput: "12", isHidden: false, position: 0 },
            { input: "9", expectedOutput: "27", isHidden: true, position: 1 },
          ],
        },
      },
    });
    createdQuestionIds.push(q2.id);

    const now = Date.now();
    const codingExam = await prisma.exam.create({
      data: {
        title: `ACBS Coding & Battery Exam ${ts}`,
        examType: "CODING",
        examMode: "CODING_ONLY",
        status: "LIVE",
        startTime: new Date(now - 60_000),
        endTime: new Date(now + 600_000),
        durationMinutes: 10,
        allowedLanguages: ["python"],
        proctoringConfig: { requireCamera: false, requireFullscreen: false, blockTabSwitch: false, lockOnBlur: false, maxFaces: 1 },
        isPractice: true,
        createdBy: { connect: { id: teacherUser.teacher.id } },
        examQuestions: {
          create: [
            { questionId: q1.id, position: 0, marks: 10 },
            { questionId: q2.id, position: 1, marks: 10 },
          ],
        },
      },
    });
    createdExamIds.push(codingExam.id);

    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: process.env.HEADLESS === "1",
      slowMo: process.env.HEADLESS === "1" ? 0 : 40,
      args: [
        "--start-maximized",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--ozone-platform=x11",
        ...(process.env.HEADLESS === "1" ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] : []),
      ],
    });

    // =========================================================================
    // 1. ADMIN SELECT ALL, INDETERMINATE, DESELECT, FILTER & BULK EXAM ASSIGN
    // =========================================================================
    logStep("1. Testing Admin Select All, indeterminate state, filter & bulk exam assignment");
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const adminPage = await adminCtx.newPage();
    await loginViaUI(adminPage, adminUser.email, pass);
    await adminPage.goto(`${BASE_URL}/admin/users`, { waitUntil: "domcontentloaded" });
    await adminPage.waitForSelector('[data-testid="select-all-students-checkbox"]', { timeout: 15000 });

    await adminPage.fill('input[placeholder="Search name, email, reg no..."]', `e2e_acbs_`);
    await adminPage.fill('input[placeholder="Dept (e.g. CSE)"]', "CSE");
    await adminPage.fill('input[placeholder="Year"]', "3");
    await adminPage.fill('input[placeholder="Section"]', "A");
    await adminPage.waitForTimeout(800);

    // Select All -> 3 active CSE students selected (disabled skipped)
    await adminPage.click('[data-testid="select-all-students-checkbox"]');
    await adminPage.waitForSelector('[data-testid="selected-student-count"]', { timeout: 5000 });
    let countTxt = await adminPage.locator('[data-testid="selected-student-count"]').textContent();
    assert.ok(countTxt?.includes("3 student(s) selected"), `Expected 3 selected, got: ${countTxt}`);

    // Deselect 1 student -> indeterminate state
    const firstRowCb = adminPage.locator("tbody tr input[type='checkbox']:not([disabled])").first();
    await firstRowCb.click();
    const isIndet = await adminPage.evaluate(() => {
      const el = document.querySelector('[data-testid="select-all-students-checkbox"]');
      return Boolean(el && el.indeterminate);
    });
    assert.equal(isIndet, true, "Select All checkbox must be indeterminate when partially selected");

    // Re-select all -> Bulk assign codingExam
    await adminPage.click('[data-testid="select-all-students-checkbox"]');
    await adminPage.selectOption('[data-testid="bulk-assign-exam-select"]', codingExam.id);
    await adminPage.click('[data-testid="admin-bulk-assign-exam-btn"]');
    await adminPage.waitForSelector("text=Assigned", { timeout: 10000 });

    // Second click -> duplicate prevention (0 assigned, 3 skipped)
    await adminPage.click('[data-testid="admin-bulk-assign-exam-btn"]');
    await adminPage.waitForSelector("text=already assigned skipped", { timeout: 10000 });
    logStep("Admin Select All & duplicate-safe bulk assignment passed");

    // =========================================================================
    // 2. CODING QUESTION TEST CASE ISOLATION + 3. BATTERY MONITORING (<5%)
    // =========================================================================
    logStep("2 & 3. Testing Coding Test-Case Isolation and <5% Battery Monitoring");
    const studentCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const studentPage = await studentCtx.newPage();
    await loginViaUI(studentPage, cseStudents[0].email, pass);
    await studentPage.goto(`${BASE_URL}/student/exam/${codingExam.id}/take`, { waitUntil: "domcontentloaded" });
    await studentPage.waitForSelector('[data-testid="autosave-status"]', { timeout: 15000 });

    // Execute Q1 (2*n) via Submit Code
    await studentPage.waitForFunction(() => Boolean(window.monaco), { timeout: 15000 });
    await studentPage.waitForTimeout(400);
    await studentPage.evaluate(() => {
      const models = window.monaco.editor.getModels();
      if (models[0]) models[0].setValue("n = int(input())\nprint(n * 2)\n");
    });
    await studentPage.waitForTimeout(200);
    await studentPage.getByRole("button", { name: "Submit Code" }).click();
    await studentPage.waitForSelector("text=Accepted", { timeout: 25000 });
    logStep("Q1 executed and passed all test cases (Accepted)");

    // Navigate to Q2 -> Q1 results must NOT be shown
    await studentPage.getByRole("button", { name: "Next" }).click();
    await studentPage.waitForTimeout(300);
    const q2HasQ1Accepted = await studentPage.locator("text=Accepted").count();
    assert.equal(q2HasQ1Accepted, 0, "Q2 must NOT inherit Q1's Accepted test case results");
    assert.equal(await studentPage.locator("text=/Passed:/").count(), 0, "Q2 must NOT show Q1's Passed count");

    // Execute Q2 (wrong answer on purpose -> Wrong Answer)
    await studentPage.evaluate(() => {
      const models = window.monaco.editor.getModels();
      if (models[0]) models[0].setValue("print(999)\n");
    });
    await studentPage.waitForTimeout(200);
    await studentPage.getByRole("button", { name: "Submit Code" }).click();
    await studentPage.waitForSelector("text=Wrong Answer", { timeout: 25000 });
    logStep("Q2 executed independently with Wrong Answer");

    // Navigate back to Q1 -> must show Q1's Accepted result, NOT Q2's Wrong Answer
    await studentPage.getByRole("button", { name: "Previous" }).click();
    await studentPage.waitForSelector("text=Accepted", { timeout: 5000 });
    assert.equal(await studentPage.locator("text=Wrong Answer").count(), 0, "Q1 must show its own Accepted result");
    logStep("Per-question coding test-case isolation passed");

    // Battery Monitoring Tests (100%, 10%, 5%, 4%, 2%, 12% recovery)
    await studentPage.waitForFunction(() => typeof window.__examBatterySimulate === "function", { timeout: 10000 });
    await studentPage.evaluate(async () => {
      await window.__examBatterySimulate(100, false);
      await window.__examBatterySimulate(10, false);
      await window.__examBatterySimulate(5, false);
    });
    assert.equal(await studentPage.locator('[data-testid="battery-low-banner"]').count(), 0, "Battery >= 5% must not trigger alert");

    // Drop to 4% -> triggers banner + DB event
    await studentPage.evaluate(() => window.__examBatterySimulate(4, false));
    await studentPage.waitForSelector('[data-testid="battery-low-banner"]', { timeout: 5000 });
    const batBannerTxt = await studentPage.locator('[data-testid="battery-low-banner"]').textContent();
    assert.ok(batBannerTxt?.includes("Battery Low! Your device battery is below 5%. Please connect your charger immediately."));

    // Drop to 2% -> deduplicated (still only 1 ProctorEvent)
    await studentPage.evaluate(() => window.__examBatterySimulate(2, false));
    await studentPage.waitForTimeout(300);
    const batEvents = await prisma.proctorEvent.count({
      where: { attempt: { examId: codingExam.id, studentId: cseStudents[0].student.id }, eventType: "battery_low" },
    });
    assert.equal(batEvents, 1, "Repeated <5% readings must not spam duplicate battery alerts");

    // Recover to 12% -> clears banner and resets lowBatteryAlerted
    await studentPage.evaluate(() => window.__examBatterySimulate(12, true));
    await studentPage.waitForFunction(() => !document.querySelector('[data-testid="battery-low-banner"]'), { timeout: 5000 });
    const attAfterRec = await prisma.attempt.findFirst({
      where: { examId: codingExam.id, studentId: cseStudents[0].student.id },
      select: { lowBatteryAlerted: true, batteryLevel: true },
    });
    assert.equal(attAfterRec?.lowBatteryAlerted, false, "Battery recovery must reset lowBatteryAlerted");
    assert.equal(attAfterRec?.batteryLevel, 12);
    logStep("Battery monitoring (100/10/5/4/2/12% + deduplication + recovery) passed");

    await studentCtx.close();

    // =========================================================================
    // 4. EXAM SCHEDULING FOR NEWLY ENROLLED STUDENTS AFTER SCHEDULING
    // =========================================================================
    logStep("4. Testing dynamic exam visibility for students enrolled AFTER scheduling");
    const teacherCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const teacherPage = await teacherCtx.newPage();
    await loginViaUI(teacherPage, teacherUser.email, pass);

    const schedTitle = `ACBS Targeted Java Exam ${ts}`;
    const createSchedRes = await teacherPage.evaluate(
      async ({ title, qid, startIso, endIso }) => {
        const r = await fetch("/api/teacher/exams", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            examType: "Weekly Quiz",
            examMode: "CODING_ONLY",
            status: "SCHEDULED",
            startTime: startIso,
            endTime: endIso,
            durationMinutes: 30,
            targetDepartment: "CSE",
            targetYear: 3,
            targetSection: "A",
            questions: [{ questionId: qid, position: 0, marks: 10 }],
          }),
        });
        return { ok: r.ok, body: await r.json() };
      },
      {
        title: schedTitle,
        qid: q1.id,
        startIso: new Date(Date.now() + 120_000).toISOString(),
        endIso: new Date(Date.now() + 1_800_000).toISOString(),
      }
    );
    assert.equal(createSchedRes.ok, true, `Targeted exam create failed: ${JSON.stringify(createSchedRes)}`);
    createdExamIds.push(createSchedRes.body.exam.id);

    // Admin adds a NEW student to CSE Year 3 Section A AFTER the exam was scheduled!
    const lateEmail = `e2e_acbs_late_cse_${ts}@kitcbe.com`;
    const lateCreateRes = await adminPage.evaluate(
      async ({ email, password, rollNumber }) => {
        const r = await fetch("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            fullName: "Late Enrolled CSE Student",
            password,
            role: "STUDENT",
            department: "CSE",
            yearOfStudy: 3,
            section: "A",
            rollNumber,
          }),
        });
        return { ok: r.ok, body: await r.json() };
      },
      { email: lateEmail, password: pass, rollNumber: `ACBSLATE_${ts}` }
    );
    assert.equal(lateCreateRes.ok, true, "Admin create late student failed");
    createdUserIds.push(lateCreateRes.body.user.id);

    // Late-enrolled CSE 3 A student logs in -> must see the already-scheduled exam!
    const lateCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const latePage = await lateCtx.newPage();
    await loginViaUI(latePage, lateEmail, pass);
    await latePage.waitForSelector(`text=${schedTitle}`, { timeout: 10000 });

    // Unrelated ECE 2 B student must NOT see it!
    const eceCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ecePage = await eceCtx.newPage();
    await loginViaUI(ecePage, eceStudent.email, pass);
    const eceExams = await ecePage.evaluate(() => fetch("/api/student/exams").then((r) => r.json()));
    assert.equal(
      eceExams.enrollments.some((e) => e.exam.title === schedTitle),
      false,
      "Unrelated ECE student must NOT see CSE 3 A targeted exam"
    );

    await lateCtx.close();
    await eceCtx.close();
    await teacherCtx.close();
    await adminCtx.close();
    logStep("ALL 4 FEATURES (ADMIN SELECT ALL, CODING ISOLATION, BATTERY <5%, LATE ENROLLMENT SCHEDULING) PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (createdExamIds.length > 0) {
      await prisma.proctorEvent.deleteMany({ where: { attempt: { examId: { in: createdExamIds } } } }).catch(() => {});
      await prisma.codeSubmission.deleteMany({ where: { attempt: { examId: { in: createdExamIds } } } }).catch(() => {});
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
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } }).catch(() => {});
      await prisma.student.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.teacher.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error("ACBS E2E TEST FAILED:", err);
  process.exit(1);
});
