import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { prisma } from "../packages/db/dist/index.js";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const bcrypt = require("bcryptjs");

const BASE = "http://localhost:3000";
const SS_DIR = path.resolve("test-results/screenshots");
fs.mkdirSync(SS_DIR, { recursive: true });

async function apiLogin(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function main() {
  const ts = Date.now();
  const adminCookie = await apiLogin("admin@exam.local", "Admin@123");
  const teacher1Cookie = await apiLogin("teacher1@exam.local", "Teacher@123");

  const t1 = await prisma.teacher.findFirst({ where: { user: { email: "teacher1@exam.local" } }, include: { user: true } });
  const t2 = await prisma.teacher.findFirst({ where: { user: { email: "teacher2@exam.local" } }, include: { user: true } });
  const codingQ = await prisma.question.findFirst({ where: { type: "CODING" } });

  // Isolated fixtures
  const t2Log = await prisma.auditLog.create({
    data: { actorId: t2.userId, action: `T2_KEEP_LOG_${ts}`, entityType: "Exam" },
  });
  await prisma.auditLog.createMany({
    data: Array.from({ length: 5 }, (_, i) => ({
      actorId: t1.userId,
      action: `T1_CLEAR_LOG_${ts}_${i}`,
      entityType: "Exam",
    })),
  });
  // 1,200 bulk logs for Admin clear-all performance test
  await prisma.auditLog.createMany({
    data: Array.from({ length: 1200 }, (_, i) => ({
      actorId: null,
      action: `BULK_LOG_${ts}_${i}`,
      entityType: "System",
    })),
  });

  // Teacher tests (1 DRAFT owned by t1, 1 LIVE owned by t1 with attempt, 1 owned by t2)
  const now = new Date();
  const draftExam = await prisma.exam.create({
    data: {
      title: `Cleanup Draft ${ts}`,
      startTime: now,
      endTime: new Date(now.getTime() + 3600_000),
      durationMinutes: 30,
      status: "DRAFT",
      createdByTeacherId: t1.id,
      examQuestions: { create: [{ questionId: codingQ.id, position: 0, marks: 10 }] },
    },
  });
  const liveExam = await prisma.exam.create({
    data: {
      title: `Cleanup Live ${ts}`,
      startTime: now,
      endTime: new Date(now.getTime() + 3600_000),
      durationMinutes: 30,
      status: "LIVE",
      createdByTeacherId: t1.id,
      examQuestions: { create: [{ questionId: codingQ.id, position: 0, marks: 10 }] },
    },
  });
  const t2Exam = await prisma.exam.create({
    data: {
      title: `T2 Protected Exam ${ts}`,
      startTime: now,
      endTime: new Date(now.getTime() + 3600_000),
      durationMinutes: 30,
      status: "DRAFT",
      createdByTeacherId: t2.id,
    },
  });
  const adminBulkExam1 = await prisma.exam.create({
    data: {
      title: `Admin Bulk Del 1 ${ts}`,
      startTime: now,
      endTime: new Date(now.getTime() + 3600_000),
      durationMinutes: 30,
      status: "ENDED",
      createdByTeacherId: t1.id,
    },
  });

  // Isolated student with attempt, submission, answer, proctor event, and session
  const pwHash = await bcrypt.hash("TestStu@123", 10);
  const stuEmail = `cleanup.stu.${ts}@exam.local`;
  const stuUser = await prisma.user.create({
    data: {
      email: stuEmail,
      fullName: `Cleanup Student ${ts}`,
      passwordHash: pwHash,
      role: "STUDENT",
      student: { create: { rollNumber: `CLN${ts}`, department: "CSE", yearOfStudy: 2, section: "A", batch: "2024" } },
    },
    include: { student: true },
  });
  const stuCookie = await apiLogin(stuEmail, "TestStu@123");
  const stuAttempt = await prisma.attempt.create({
    data: {
      examId: liveExam.id,
      studentId: stuUser.student.id,
      attemptNumber: 1,
      expiresAt: new Date(now.getTime() + 1800_000),
      answers: { create: [{ questionId: codingQ.id, position: 0, maxScore: 10, code: "print(1)", answered: true }] },
      codeSubmissions: { create: [{ questionId: codingQ.id, language: "python", code: "print(1)", verdict: "Accepted", totalTests: 1, passedTests: 1, score: 10 }] },
      proctorEvents: { create: [{ eventType: "tab_switch", severity: "medium" }] },
    },
  });

  // Unassigned student for teacher scope check
  const stu2Email = `cleanup.unassigned.${ts}@exam.local`;
  const stu2User = await prisma.user.create({
    data: {
      email: stu2Email,
      fullName: `Unassigned Student ${ts}`,
      passwordHash: pwHash,
      role: "STUDENT",
      student: { create: { rollNumber: `UNA${ts}`, department: "ECE", yearOfStudy: 1 } },
    },
    include: { student: true },
  });

  const browser = await chromium.launch({
    headless: false,
    slowMo: 100,
    executablePath: "/usr/bin/google-chrome",
    args: ["--start-maximized", "--no-sandbox"],
  });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();

  try {
    // 1. Permission checks via direct API
    const unauthLogs = await fetch(`${BASE}/api/admin/logs`, {
      method: "DELETE",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ clearAll: true }),
    });
    assert.equal(unauthLogs.status, 403, "Teacher must get 403 on DELETE /api/admin/logs");

    const unauthExam = await fetch(`${BASE}/api/teacher/exams/${t2Exam.id}`, {
      method: "DELETE",
      headers: { Cookie: teacher1Cookie },
    });
    assert.equal(unauthExam.status, 403, "Teacher1 must get 403 deleting Teacher2's exam");

    const unauthStu = await fetch(`${BASE}/api/admin/students/${stu2User.student.id}`, {
      method: "DELETE",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ confirmed: true }),
    });
    assert.equal(unauthStu.status, 403, "Teacher1 must get 403 removing unassigned student");

    const activeNoConfirm = await fetch(`${BASE}/api/teacher/exams/${liveExam.id}`, {
      method: "DELETE",
      headers: { Cookie: teacher1Cookie },
    });
    assert.equal(activeNoConfirm.status, 409, "Active test deletion without confirmActive must return 409");
    console.log("PASS 1: All server-side RBAC & active-test 409 safeguards verified");

    // 2. Visible Chrome: Teacher Clear Past Logs + Teacher Delete Tests
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.fill("#email", "teacher1@exam.local");
    await page.fill("#password", "Teacher@123");
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/teacher"), undefined, { timeout: 15000 });

    await page.waitForSelector('[data-testid="teacher-clear-logs-btn"]', { timeout: 10000 });
    await page.click('[data-testid="teacher-clear-logs-btn"]');
    await page.waitForSelector('[data-testid="teacher-log-confirm-modal"]');
    await page.click('[data-testid="teacher-confirm-delete-logs-btn"]');
    await page.waitForSelector('[data-testid="teacher-logs-msg"]', { timeout: 10000 });
    await page.screenshot({ path: path.join(SS_DIR, "cleanup_teacher_logs_cleared.png") });

    const t1LogsRemaining = await prisma.auditLog.count({ where: { actorId: t1.userId } });
    const t2LogStillThere = await prisma.auditLog.findUnique({ where: { id: t2Log.id } });
    assert.equal(t1LogsRemaining, 0, "Teacher1 logs must be 0 in PostgreSQL");
    assert.ok(t2LogStillThere, "Teacher2 log must NOT be deleted");
    console.log("PASS 2: Teacher Clear Past Logs deleted DB records & preserved Teacher2 logs");

    // Teacher Delete Draft & Live Tests in UI
    await page.goto(`${BASE}/teacher/exams`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(`[data-testid="teacher-delete-exam-${draftExam.id}"]`, { timeout: 10000 });
    await page.click(`[data-testid="teacher-delete-exam-${draftExam.id}"]`);
    await page.waitForSelector('[data-testid="teacher-delete-exam-modal"]');
    await page.click('[data-testid="teacher-confirm-delete-exam-btn"]');
    await page.waitForSelector('[data-testid="teacher-exam-action-msg"]', { timeout: 10000 });
    assert.equal(await prisma.exam.findUnique({ where: { id: draftExam.id } }), null, "Draft exam must be deleted from DB");

    // Duplicate delete returns 404
    const dupDelStatus = await page.evaluate(async (eid) => {
      const r = await fetch(`/api/teacher/exams/${eid}`, { method: "DELETE" });
      return r.status;
    }, draftExam.id);
    assert.equal(dupDelStatus, 404, "Duplicate delete must return 404");

    // Delete LIVE exam with active confirmation checkbox
    await page.click(`[data-testid="teacher-delete-exam-${liveExam.id}"]`);
    await page.waitForSelector('[data-testid="teacher-delete-exam-modal"]');
    await page.locator('[data-testid="teacher-delete-exam-modal"] input[type="checkbox"]').check();
    await page.click('[data-testid="teacher-confirm-delete-exam-btn"]');
    await page.waitForSelector('[data-testid="teacher-delete-exam-modal"]', { state: "detached", timeout: 10000 });
    assert.equal(await prisma.exam.findUnique({ where: { id: liveExam.id } }), null, "Live exam must be deleted from DB");
    assert.equal(await prisma.attempt.findUnique({ where: { id: stuAttempt.id } }), null, "Cascaded attempt must be deleted from DB");
    console.log("PASS 3: Teacher Delete Draft & Active Tests + Cascade + 404 duplicate guard verified");

    // Logout teacher -> Login Admin
    await page.click("button:has-text('Logout')");
    await page.waitForFunction(() => location.pathname.startsWith("/login"), undefined, { timeout: 10000 });
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.fill("#email", "admin@exam.local");
    await page.fill("#password", "Admin@123");
    await page.click('form button[type="submit"]');
    await page.waitForFunction(() => location.pathname.startsWith("/admin"), undefined, { timeout: 15000 });

    // 3. Admin Clear Past Logs (1,200+ records) + Admin Delete Test
    await page.waitForSelector('[data-testid="admin-clear-past-logs-btn"]', { timeout: 10000 });
    await page.click('[data-testid="admin-clear-past-logs-btn"]');
    await page.waitForSelector('[data-testid="admin-log-confirm-modal"]');
    await page.click('[data-testid="admin-confirm-delete-logs-btn"]');
    await page.waitForSelector('[data-testid="admin-logs-msg"]', { timeout: 15000 });
    const adminMsg = await page.locator('[data-testid="admin-logs-msg"]').innerText();
    const deletedNum = Number(adminMsg.match(/\d+/)?.[0] || 0);
    assert.ok(deletedNum >= 1200, `Expected >=1200 logs deleted, got: ${adminMsg}`);
    assert.equal(await prisma.auditLog.count({ where: { action: { startsWith: `BULK_LOG_${ts}` } } }), 0);

    await page.click(`[data-testid="admin-delete-test-${adminBulkExam1.id}"]`);
    await page.waitForSelector('[data-testid="admin-exam-confirm-modal"]');
    await page.click('[data-testid="admin-confirm-delete-exams-btn"]');
    await page.waitForSelector('[data-testid="admin-exams-msg"]', { timeout: 10000 });
    assert.equal(await prisma.exam.findUnique({ where: { id: adminBulkExam1.id } }), null);
    await page.screenshot({ path: path.join(SS_DIR, "cleanup_admin_dashboard.png") });
    console.log("PASS 4: Admin Clear Past Logs (1,200+) & Delete Test verified");

    // 4. Admin Remove Student -> Safeguard modal -> DB absence -> Session invalidation -> Student1 untouched
    await page.goto(`${BASE}/admin/users`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(`[data-testid="remove-student-${stuUser.student.id}"]`, { timeout: 10000 });
    await page.click(`[data-testid="remove-student-${stuUser.student.id}"]`);
    await page.waitForSelector('[data-testid="delete-student-modal"]');
    const modalTxt = await page.locator('[data-testid="delete-student-modal"]').innerText();
    assert.ok(modalTxt.includes("PERMANENTLY DELETE STUDENT") && modalTxt.includes(stuEmail));
    await page.screenshot({ path: path.join(SS_DIR, "cleanup_delete_student_modal.png") });
    await page.click('[data-testid="confirm-delete-student-btn"]');
    await page.waitForSelector('[data-testid="delete-student-modal"]', { state: "detached", timeout: 10000 });

    assert.equal(await prisma.user.findUnique({ where: { id: stuUser.id } }), null, "Deleted student User must be absent from DB");
    assert.equal(await prisma.student.findUnique({ where: { id: stuUser.student.id } }), null, "Deleted Student must be absent from DB");
    const meAfter = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: stuCookie } });
    assert.equal(meAfter.status, 401, "Deleted student's existing session must be rejected immediately (401)");
    const stu1Check = await prisma.user.findUnique({ where: { email: "student1@exam.local" } });
    assert.ok(stu1Check && stu1Check.isActive, "Existing student1@exam.local must remain untouched");
    console.log("PASS 5: Permanent Student Deletion, DB verification, session invalidation (401), and neighbor preservation verified!");

    console.log("ALL CLEANUP & PERMANENT DELETION TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.auditLog.deleteMany({ where: { id: t2Log.id } }).catch(() => {});
    await prisma.exam.deleteMany({ where: { id: { in: [draftExam.id, liveExam.id, t2Exam.id, adminBulkExam1.id] } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [stuUser.id, stu2User.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
