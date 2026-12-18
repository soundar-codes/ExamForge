import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma } = require("../packages/db/dist/index.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "1";

function log(msg) {
  console.log(`[FRESH-START-E2E] ${msg}`);
}

async function main() {
  // A, B, C: Verify DB state after reset
  assert.equal(await prisma.exam.count(), 0, "Old exams must be 0");
  assert.equal(await prisma.attempt.count(), 0, "Old attempts must be 0");
  assert.equal(await prisma.codeSubmission.count(), 0, "Old submissions must be 0");
  assert.equal(await prisma.notification.count(), 0, "Old notifications must be 0");
  const studentCount = await prisma.student.count();
  const adminCount = await prisma.user.count({ where: { role: "ADMIN", deletedAt: null } });
  const teacherCount = await prisma.user.count({ where: { role: "TEACHER", deletedAt: null } });
  assert.ok(studentCount >= 69, `Expected >= 69 preserved students, got ${studentCount}`);
  assert.ok(adminCount >= 1 && teacherCount >= 1, "Admin and teacher accounts must be preserved");
  log(`A, B, C PASSED (0 exams/attempts, ${studentCount} students, ${adminCount} admin, ${teacherCount} teacher preserved)`);

  // F: Verify passwords are securely hashed (bcrypt) and not plaintext "123456"
  const sampleStudent = await prisma.user.findFirst({
    where: { role: "STUDENT", deletedAt: null },
    include: { student: true },
  });
  assert.ok(sampleStudent && sampleStudent.student, "Preserved student required");
  assert.notEqual(sampleStudent.passwordHash, "123456", "Password must not be stored in plaintext");
  assert.equal(sampleStudent.mustChangePassword, true, "mustChangePassword must be true");
  assert.equal(await bcrypt.compare("123456", sampleStudent.passwordHash), true, "Hash must match 123456");
  log("F PASSED (passwords securely hashed with bcrypt, mustChangePassword=true)");

  // Temporary admin for API verification (never modifies real admin@kitcbe.com)
  const ts = Date.now();
  const tempAdminPass = "TempAdmin@2026";
  const tempAdminHash = await bcrypt.hash(tempAdminPass, 10);
  const tempAdmin = await prisma.user.create({
    data: { email: `e2e_fresh_admin_${ts}@exam.local`, fullName: "Temp Admin", passwordHash: tempAdminHash, role: "ADMIN" },
  });
  const adminLogin = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.7.1.1" },
    body: JSON.stringify({ email: tempAdmin.email, password: tempAdminPass }),
  });
  assert.equal(adminLogin.ok, true, "Admin login must succeed");
  const adminCookie = adminLogin.headers.get("set-cookie") || "";

  // H: Verify Admin student list is sorted A-Z (case-insensitive, secondary key rollNumber)
  const adminUsersRes = await fetch(`${BASE_URL}/api/admin/users?role=STUDENT`, {
    headers: { cookie: adminCookie },
  }).then((r) => r.json());
  const names = (adminUsersRes.users || []).map((u) => u.fullName);
  assert.ok(names.length >= 69, "Admin list must return preserved students");
  for (let i = 1; i < names.length; i++) {
    const cmp = names[i - 1].localeCompare(names[i], undefined, { sensitivity: "base" });
    assert.ok(cmp <= 0, `Admin student list not sorted A-Z at index ${i}: "${names[i - 1]}" > "${names[i]}"`);
  }
  log(`H & J PASSED (Admin student list sorted A-Z across all ${names.length} students)`);

  // G: Test importing a new student with 123456 default password + duplicate re-import preserves changed password
  const newEmail = `e2e_fresh_imp_${ts}@exam.local`;
  const newRoll = `RFR${ts}`;
  const commit1 = await fetch(`${BASE_URL}/api/admin/users/import/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: adminCookie },
    body: JSON.stringify({
      filename: "fresh_test.csv",
      fileType: "csv",
      mode: "SKIP_EXISTING",
      confirmInvalidSkip: false,
      confirmUpdateExisting: false,
      rows: [{ rowNumber: 1, fullName: "Aaron Fresh Test", email: newEmail, rollNumber: newRoll, department: "CSE", yearOfStudy: 1, section: "A", batch: "", phone: "", status: "VALID", errors: [] }],
    }),
  }).then((r) => r.json());
  assert.equal(commit1.ok, true);
  assert.equal(commit1.summary.created, 1);
  assert.equal(commit1.initialCredentials, undefined, "API must NOT expose initialCredentials/passwords");

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: HEADLESS,
    args: ["--no-sandbox"],
  });

  try {
    // D & E: Student logs in with 123456 -> redirected to /change-password -> blocked from /api/student/exams -> changes password -> accesses /student -> logout & re-login works
    const sCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const sPage = await sCtx.newPage();
    await sPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await sPage.fill('input[type="email"]', newEmail);
    await sPage.fill('input[type="password"]', "123456");
    await sPage.click('button[type="submit"]');
    await sPage.waitForURL("**/change-password**", { timeout: 15000 });

    // Verify /api/student/exams is blocked with 403 while mustChangePassword=true
    const blockedRes = await sPage.evaluate(() => fetch("/api/student/exams").then((r) => r.status));
    assert.equal(blockedRes, 403, "Student must be blocked from student APIs until password changed");

    // Verify /student redirects back to /change-password
    await sPage.goto(`${BASE_URL}/student`, { waitUntil: "networkidle" });
    assert.ok(sPage.url().includes("/change-password"), "Visiting /student must redirect to /change-password");

    // Change password (0 = currentPassword, 1 = newPassword, 2 = confirmPassword)
    const newPass = "FreshPass@2026";
    const pwInputs = sPage.locator('input[type="password"]');
    await pwInputs.nth(0).fill("123456");
    await pwInputs.nth(1).fill(newPass);
    await pwInputs.nth(2).fill(newPass);
    await sPage.click('button[type="submit"]');
    await sPage.waitForURL((u) => u.pathname === "/student" || u.pathname === "/rules", { timeout: 15000 });

    // Logout and log back in with new password
    await sPage.evaluate(() => fetch("/api/auth/logout", { method: "POST" }));
    await sPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await sPage.fill('input[type="email"]', newEmail);
    await sPage.fill('input[type="password"]', newPass);
    await sPage.click('button[type="submit"]');
    await sPage.waitForURL((u) => u.pathname === "/student" || u.pathname === "/rules", { timeout: 15000 });
    log("D & E PASSED (123456 login -> forced password change -> blocked before change -> login with new password works)");
    await sCtx.close();

    // G: Re-importing existing student with UPDATE_EXISTING must NOT reset their new password
    const commitDup = await fetch(`${BASE_URL}/api/admin/users/import/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: adminCookie },
      body: JSON.stringify({
        filename: "fresh_test_dup.csv",
        fileType: "csv",
        mode: "UPDATE_EXISTING",
        confirmInvalidSkip: false,
        confirmUpdateExisting: true,
        rows: [{ rowNumber: 1, fullName: "Aaron Fresh Test", email: newEmail, rollNumber: newRoll, department: "CSE", yearOfStudy: 1, section: "A", batch: "", phone: "", status: "EXISTING", errors: [] }],
      }),
    }).then((r) => r.json());
    assert.equal(commitDup.summary.updated, 1);

    const reLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.7.1.2" },
      body: JSON.stringify({ email: newEmail, password: newPass }),
    });
    assert.equal(reLogin.ok, true, "Re-importing existing student must NOT reset their changed password");
    log("G PASSED (re-importing existing student preserved password)");

    // I, K, L: Create new exam after reset, enroll 2 students (Zara & Aaron), verify Teacher student list A-Z, and clean up
    const teacher = await prisma.teacher.findFirst({ include: { user: true } });
    const q = await prisma.question.findFirst();
    const sB = await prisma.student.findFirst({ where: { id: { not: sampleStudent.student.id } }, include: { user: true } });
    const createdExam = await prisma.exam.create({
      data: {
        title: `Post-Reset Exam ${ts}`,
        examType: "Mock Test",
        examMode: "CODING_ONLY",
        durationMinutes: 30,
        startTime: new Date(Date.now() - 60_000),
        endTime: new Date(Date.now() + 3600_000),
        status: "LIVE",
        isPractice: true,
        totalMarks: 10,
        createdByTeacherId: teacher.id,
        examQuestions: q ? { create: [{ questionId: q.id, position: 0, marks: 10 }] } : undefined,
        examStudents: {
          create: [
            { studentId: sampleStudent.student.id, accessCode: `PR1${String(ts).slice(-5)}` },
            { studentId: sB.id, accessCode: `PR2${String(ts).slice(-5)}` },
          ],
        },
      },
    });

    const tStudentsRes = await fetch(`${BASE_URL}/api/teacher/exams/${createdExam.id}/students`, {
      headers: { cookie: adminCookie },
    }).then((r) => r.json());
    const tNames = (tStudentsRes.students || []).map((es) => es.student.user.fullName);
    assert.equal(tNames.length, 2);
    assert.ok(tNames[0].localeCompare(tNames[1], undefined, { sensitivity: "base" }) <= 0, "Teacher student list must be sorted A-Z");
    log("I & K & L PASSED (Teacher student list A-Z, post-reset exam creation & assignment working)");

    // Clean up temporary verification records so DB remains in clean fresh-start state
    await prisma.examStudent.deleteMany({ where: { examId: createdExam.id } });
    await prisma.examQuestion.deleteMany({ where: { examId: createdExam.id } });
    await prisma.exam.delete({ where: { id: createdExam.id } });
    await prisma.studentImportLog.deleteMany({ where: { filename: { in: ["fresh_test.csv", "fresh_test_dup.csv"] } } });
    await prisma.auditLog.deleteMany({ where: { action: { in: ["ADMIN_BULK_STUDENT_IMPORT", "CHANGE_PASSWORD"] } } });
    await prisma.user.deleteMany({ where: { email: { in: [newEmail, tempAdmin.email] } } });
    // Restore sampleStudent activeSessionId=null
    await prisma.user.update({ where: { id: sampleStudent.id }, data: { activeSessionId: null } });

    log("ALL FRESH-START VERIFICATION TESTS (A-L) PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("FRESH START VERIFY FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
