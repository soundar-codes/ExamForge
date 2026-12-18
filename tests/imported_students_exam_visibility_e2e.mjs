import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const XLSX = require("../apps/web/node_modules/xlsx");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = "http://localhost:3000";

function logStep(msg) {
  console.log(`[IMPORT-VIS-E2E] ${msg}`);
}

function makeExcelBuffer(rows) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Students");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

async function importExcelViaAdminApi(adminCookie, filename, rows) {
  const buf = makeExcelBuffer(rows);
  const form = new FormData();
  form.append("file", new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);

  const parseRes = await fetch(`${BASE_URL}/api/admin/users/import/parse`, {
    method: "POST",
    headers: { cookie: adminCookie },
    body: form,
  });
  const parseData = await parseRes.json();
  assert.equal(parseRes.ok, true, `Parse failed for ${filename}: ${JSON.stringify(parseData)}`);

  const commitRes = await fetch(`${BASE_URL}/api/admin/users/import/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: adminCookie },
    body: JSON.stringify({
      filename,
      fileType: "xlsx",
      mode: "CREATE_ONLY",
      confirmInvalidSkip: true,
      confirmUpdateExisting: false,
      rows: parseData.rows,
    }),
  });
  const commitData = await commitRes.json();
  assert.equal(commitRes.ok, true, `Commit failed for ${filename}: ${JSON.stringify(commitData)}`);
  return commitData;
}

async function loginStudentAndFetchExams(email, password) {
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": `10.9.0.${Math.floor(Math.random() * 200) + 1}` },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(loginRes.ok, true, `Login failed for ${email}: ${loginRes.status}`);
  const cookie = loginRes.headers.get("set-cookie") || "";

  const examsRes = await fetch(`${BASE_URL}/api/student/exams`, {
    headers: { cookie },
  });
  assert.equal(examsRes.ok, true, `GET /api/student/exams failed for ${email}: ${examsRes.status}`);
  return { cookie, data: await examsRes.json() };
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
        email: `e2e_iv_admin_${ts}@kitcbe.com`,
        fullName: "IV Admin",
        passwordHash: hash,
        role: Role.ADMIN,
        mustChangePassword: false,
        isActive: true,
      },
    });
    createdUserIds.push(adminUser.id);

    const teacherUser = await prisma.user.create({
      data: {
        email: `e2e_iv_teacher_${ts}@kitcbe.com`,
        fullName: "IV Teacher",
        passwordHash: hash,
        role: Role.TEACHER,
        mustChangePassword: false,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    createdUserIds.push(teacherUser.id);

    const mechUser = await prisma.user.create({
      data: {
        email: `e2e_iv_mech_${ts}@kitcbe.com`,
        fullName: "IV Mech Student",
        passwordHash: hash,
        role: Role.STUDENT,
        mustChangePassword: false,
        isActive: true,
        student: {
          create: {
            rollNumber: `IVMECH_${ts}`,
            department: "MECH",
            yearOfStudy: 4,
            section: "Z",
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });
    createdUserIds.push(mechUser.id);

    const mcqQ = await prisma.question.create({
      data: {
        title: `IV Test MCQ ${ts}`,
        statement: "3 + 3?",
        type: "MCQ_SINGLE",
        marks: 10,
        subject: "Math",
        createdBy: { connect: { id: teacherUser.teacher.id } },
        mcqOptions: {
          create: [
            { label: "6", isCorrect: true, position: 0 },
            { label: "7", isCorrect: false, position: 1 },
          ],
        },
      },
    });
    createdQuestionIds.push(mcqQ.id);

    // Login Admin & Teacher via API
    const adminLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.9.1.1" },
      body: JSON.stringify({ email: adminUser.email, password: pass }),
    });
    const adminCookie = adminLogin.headers.get("set-cookie") || "";

    const teacherLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.9.1.2" },
      body: JSON.stringify({ email: teacherUser.email, password: pass }),
    });
    const teacherCookie = teacherLogin.headers.get("set-cookie") || "";

    // =========================================================================
    // TEST A: Import 10 CSE students via Excel -> Create Scheduled Exam -> Verify 10/10
    // =========================================================================
    logStep("Test A: Importing 10 CSE Year 3 Sec A students via Excel...");
    const batchARows = Array.from({ length: 10 }, (_, i) => ({
      "Full Name": `BatchA Student${i}`,
      Email: `e2e_iv_a${i}_${ts}@kitcbe.com`,
      "Register Number": `IVA${i}_${ts}`,
      Department: "CSE",
      Year: 3,
      Section: "A",
    }));
    const commitA = await importExcelViaAdminApi(adminCookie, `batchA_${ts}.xlsx`, batchARows);
    assert.equal(commitA.summary.created, 10, `Expected 10 created in Batch A, got ${commitA.summary.created}`);
    const batchACreds = commitA.initialCredentials;
    const batchAUsers = await prisma.user.findMany({
      where: { email: { in: batchACreds.map((c) => c.email) } },
      select: { id: true, student: { select: { id: true } } },
    });
    batchAUsers.forEach((u) => createdUserIds.push(u.id));
    await prisma.rulesAcceptance.createMany({
      data: batchAUsers.map((u) => ({ studentId: u.student.id, rulesVersion: "1.0" })),
      skipDuplicates: true,
    });

    const schedTitleA = `IV Scheduled CSE Exam ${ts}`;
    const createA = await fetch(`${BASE_URL}/api/teacher/exams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({
        title: schedTitleA,
        examType: "Weekly Quiz",
        examMode: "MCQ_ONLY",
        status: "SCHEDULED",
        startTime: new Date(Date.now() + 120_000).toISOString(),
        endTime: new Date(Date.now() + 1_800_000).toISOString(),
        durationMinutes: 20,
        targetDepartment: "CSE",
        targetYear: 3,
        targetSection: "A",
        questions: [{ questionId: mcqQ.id, position: 0, marks: 10 }],
      }),
    });
    const examAData = await createA.json();
    assert.equal(createA.ok, true, `Create Exam A failed: ${JSON.stringify(examAData)}`);
    createdExamIds.push(examAData.exam.id);

    let sawA = 0;
    for (const cred of batchACreds) {
      const { data } = await loginStudentAndFetchExams(cred.email, cred.tempPassword);
      const found = data.enrollments.find((e) => e.exam.id === examAData.exam.id && e.displayStatus === "UPCOMING");
      if (found) sawA++;
    }
    assert.equal(sawA, 10, `Test A failed: ${sawA}/10 saw scheduled exam`);
    logStep(`Test A PASSED: 10/10 Excel-imported students saw scheduled exam`);

    // =========================================================================
    // TEST B: Import 10 IT students via Excel -> Create Live Exam -> Verify 10/10 & Start Exam
    // =========================================================================
    logStep("Test B: Importing 10 IT Year 2 Sec B students via Excel...");
    const batchBRows = Array.from({ length: 10 }, (_, i) => ({
      "Full Name": `BatchB Student${i}`,
      Email: `e2e_iv_b${i}_${ts}@kitcbe.com`,
      "Register Number": `IVB${i}_${ts}`,
      Department: "IT",
      Year: 2,
      Section: "B",
    }));
    const commitB = await importExcelViaAdminApi(adminCookie, `batchB_${ts}.xlsx`, batchBRows);
    assert.equal(commitB.summary.created, 10);
    const batchBCreds = commitB.initialCredentials;
    const batchBUsers = await prisma.user.findMany({
      where: { email: { in: batchBCreds.map((c) => c.email) } },
      select: { id: true, student: { select: { id: true } } },
    });
    batchBUsers.forEach((u) => createdUserIds.push(u.id));
    await prisma.rulesAcceptance.createMany({
      data: batchBUsers.map((u) => ({ studentId: u.student.id, rulesVersion: "1.0" })),
      skipDuplicates: true,
    });

    const liveTitleB = `IV Live IT Exam ${ts}`;
    const createB = await fetch(`${BASE_URL}/api/teacher/exams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({
        title: liveTitleB,
        examType: "Weekly Quiz",
        examMode: "MCQ_ONLY",
        status: "LIVE",
        startTime: new Date(Date.now() - 60_000).toISOString(),
        endTime: new Date(Date.now() + 1_800_000).toISOString(),
        durationMinutes: 20,
        targetDepartment: "IT",
        targetYear: 2,
        targetSection: "B",
        proctoringConfig: { requireCamera: false, requireFullscreen: false },
        isPractice: true,
        questions: [{ questionId: mcqQ.id, position: 0, marks: 10 }],
      }),
    });
    const examBData = await createB.json();
    assert.equal(createB.ok, true);
    createdExamIds.push(examBData.exam.id);

    let sawB = 0;
    let startedB = 0;
    for (const cred of batchBCreds) {
      const { cookie, data } = await loginStudentAndFetchExams(cred.email, cred.tempPassword);
      const found = data.enrollments.find((e) => e.exam.id === examBData.exam.id && e.bucket === "LIVE" && e.canStart);
      if (found) sawB++;
      const startRes = await fetch(`${BASE_URL}/api/student/exams/${examBData.exam.id}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({}),
      });
      if (startRes.ok) startedB++;
    }
    assert.equal(sawB, 10, `Test B failed: ${sawB}/10 saw live exam`);
    assert.equal(startedB, 10, `Test B failed: ${startedB}/10 could start live exam`);
    logStep(`Test B PASSED: 10/10 Excel-imported students saw and started live exam`);

    // =========================================================================
    // TEST C: Schedule Exam for AIDS 1 C -> THEN Import 5 AIDS 1 C students -> Verify 5/5
    // =========================================================================
    logStep("Test C: Scheduling exam FIRST, then importing 5 AIDS 1 C students...");
    const schedTitleC = `IV Late Import AIDS Exam ${ts}`;
    const createC = await fetch(`${BASE_URL}/api/teacher/exams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({
        title: schedTitleC,
        examType: "Weekly Quiz",
        examMode: "MCQ_ONLY",
        status: "SCHEDULED",
        startTime: new Date(Date.now() + 120_000).toISOString(),
        endTime: new Date(Date.now() + 1_800_000).toISOString(),
        durationMinutes: 20,
        targetDepartment: "AIDS",
        targetYear: 1,
        targetSection: "C",
        questions: [{ questionId: mcqQ.id, position: 0, marks: 10 }],
      }),
    });
    const examCData = await createC.json();
    assert.equal(createC.ok, true);
    createdExamIds.push(examCData.exam.id);

    const batchCRows = Array.from({ length: 5 }, (_, i) => ({
      "Full Name": `BatchC Student${i}`,
      Email: `e2e_iv_c${i}_${ts}@kitcbe.com`,
      "Register Number": `IVC${i}_${ts}`,
      Department: "AIDS",
      Year: 1,
      Section: "C",
    }));
    const commitC = await importExcelViaAdminApi(adminCookie, `batchC_${ts}.xlsx`, batchCRows);
    assert.equal(commitC.summary.created, 5);
    const batchCCreds = commitC.initialCredentials;
    const batchCUsers = await prisma.user.findMany({
      where: { email: { in: batchCCreds.map((c) => c.email) } },
      select: { id: true },
    });
    batchCUsers.forEach((u) => createdUserIds.push(u.id));

    let sawC = 0;
    for (const cred of batchCCreds) {
      const { data } = await loginStudentAndFetchExams(cred.email, cred.tempPassword);
      if (data.enrollments.some((e) => e.exam.id === examCData.exam.id && e.displayStatus === "UPCOMING")) sawC++;
    }
    assert.equal(sawC, 5, `Test C failed: ${sawC}/5 late-imported students saw scheduled exam`);
    logStep(`Test C PASSED: 5/5 late-imported students saw previously scheduled exam`);

    // =========================================================================
    // TEST D: Security — Unrelated MECH 4 Z student cannot see or start CSE/IT/AIDS exams
    // =========================================================================
    const { cookie: mechCookie, data: mechExams } = await loginStudentAndFetchExams(mechUser.email, pass);
    assert.equal(
      mechExams.enrollments.some((e) => [examAData.exam.id, examBData.exam.id, examCData.exam.id].includes(e.exam.id)),
      false,
      "Unrelated MECH student must not see CSE/IT/AIDS exams"
    );
    const mechStartA = await fetch(`${BASE_URL}/api/student/exams/${examAData.exam.id}/start`, {
      method: "POST",
      headers: { cookie: mechCookie },
    });
    assert.equal(mechStartA.status, 403, "Unrelated student must get 403 on start");
    logStep("Test D PASSED: Unrelated student blocked from seeing or starting targeted exams");

    // =========================================================================
    // TEST E: Realtime Browser Verification (Open student portal -> create exam -> appears without refresh -> offline/reconnect)
    // =========================================================================
    logStep("Test E: Verifying realtime appearance & reconnect in Chrome...");
    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: process.env.HEADLESS === "1",
      slowMo: process.env.HEADLESS === "1" ? 0 : 40,
      args: ["--start-maximized", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--ozone-platform=x11"],
    });
    const sCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const sPage = await sCtx.newPage();

    // Update first Batch A student so mustChangePassword=false for direct /student portal view
    await prisma.user.update({
      where: { email: batchACreds[0].email },
      data: { mustChangePassword: false },
    });
    await sPage.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
    await sPage.fill('input[type="email"]', batchACreds[0].email);
    await sPage.fill('input[type="password"]', batchACreds[0].tempPassword);
    await sPage.click('button[type="submit"]');
    await sPage.waitForFunction(() => location.pathname.startsWith("/student"), { timeout: 15000 });
    await sPage.waitForSelector(`text=${schedTitleA}`, { timeout: 10000 });

    // While student portal is open (NO refresh!), teacher creates a new LIVE CSE 3 A exam
    const rtTitle = `IV Realtime CSE Live ${ts}`;
    const createRT = await fetch(`${BASE_URL}/api/teacher/exams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: teacherCookie },
      body: JSON.stringify({
        title: rtTitle,
        examType: "Weekly Quiz",
        examMode: "MCQ_ONLY",
        status: "LIVE",
        startTime: new Date(Date.now() - 30_000).toISOString(),
        endTime: new Date(Date.now() + 1_800_000).toISOString(),
        durationMinutes: 15,
        targetDepartment: "CSE",
        targetYear: 3,
        targetSection: "A",
        questions: [{ questionId: mcqQ.id, position: 0, marks: 10 }],
      }),
    });
    const examRT = await createRT.json();
    createdExamIds.push(examRT.exam.id);

    await sPage.waitForSelector(`text=${rtTitle}`, { timeout: 15000 });
    logStep("Student portal received newly created exam in real time without refresh");

    // Disconnect and reconnect
    await sCtx.setOffline(true);
    await sPage.waitForTimeout(300);
    await sCtx.setOffline(false);
    await sPage.waitForSelector(`text=${rtTitle}`, { timeout: 10000 });
    await sCtx.close();
    logStep("Test E PASSED: Realtime update + offline/reconnect persistence verified");

    logStep("ALL IMPORTED-STUDENT VISIBILITY TESTS (A, B, C, D, E) PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (createdExamIds.length > 0) {
      await prisma.systemCheckResult.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.attempt.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examStudent.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.examQuestion.deleteMany({ where: { examId: { in: createdExamIds } } }).catch(() => {});
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } }).catch(() => {});
    }
    if (createdQuestionIds.length > 0) {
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
  console.error("IMPORT VISIBILITY E2E FAILED:", err);
  process.exit(1);
});
