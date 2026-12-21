import assert from "node:assert/strict";
import bcrypt from "../packages/db/node_modules/bcryptjs/index.js";
import { chromium } from "playwright";
import { PrismaClient, Role } from "../packages/db/node_modules/@prisma/client/index.js";

const prisma = new PrismaClient();
const BASE_URL = "http://localhost:3000";
const HEADLESS = process.env.HEADLESS !== "0";

function log(msg) {
  console.log(`[ASSIGN-AUDIT] ${msg}`);
}

async function loginApi(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Login failed for ${email}: ${JSON.stringify(data)}`);
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  return { cookie: cookieHeader, user: data.user };
}

async function apiJson(path, cookie, method = "GET", body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function main() {
  const ts = Date.now();
  const pass = "AuditTest#2026!";
  const passHash = await bcrypt.hash(pass, 10);

  // Create isolated temporary teacher + check existing 63+ active students
  const teacherUser = await prisma.user.create({
    data: {
      email: `audit.teacher.${ts}@exam.local`,
      passwordHash: passHash,
      fullName: "Audit Teacher",
      role: Role.TEACHER,
      mustChangePassword: false,
      teacher: { create: { department: "CSE" } },
    },
    include: { teacher: true },
  });

  const activeStudents = await prisma.student.findMany({
    where: { user: { deletedAt: null, isActive: true, role: Role.STUDENT } },
    include: { user: { select: { id: true, email: true, fullName: true } } },
    orderBy: { id: "asc" },
  });
  assert.ok(activeStudents.length >= 63, `Expected >= 63 active students, got ${activeStudents.length}`);
  const batch63 = activeStudents.slice(0, 63);
  const batch63Ids = batch63.map((s) => s.id);

  // Create two dedicated temporary students with known passwords for visibility & isolation checks
  const visStudentUser = await prisma.user.create({
    data: {
      email: `audit.vis.student.${ts}@exam.local`,
      passwordHash: passHash,
      fullName: "Audit Visible Student",
      role: Role.STUDENT,
      mustChangePassword: false,
      student: {
        create: {
          department: `AUDIT_DEPT_${ts}`,
          yearOfStudy: 3,
          section: "Z",
          rollNumber: `AUD${ts}1`,
        },
      },
    },
    include: { student: true },
  });

  const otherStudentUser = await prisma.user.create({
    data: {
      email: `audit.other.student.${ts}@exam.local`,
      passwordHash: passHash,
      fullName: "Audit Other Student",
      role: Role.STUDENT,
      mustChangePassword: false,
      student: {
        create: {
          department: `OTHER_DEPT_${ts}`,
          yearOfStudy: 2,
          section: "X",
          rollNumber: `AUD${ts}2`,
        },
      },
    },
    include: { student: true },
  });

  const createdExamIds = [];
  const createdQuestionIds = [];
  let newStudentUser = null;

  try {
    const teacherAuth = await loginApi(teacherUser.email, pass);
    const visAuth = await loginApi(visStudentUser.email, pass);
    const otherAuth = await loginApi(otherStudentUser.email, pass);

    // Fetch existing questions
    const qListRes = await apiJson("/api/teacher/questions", teacherAuth.cookie);
    assert.equal(qListRes.status, 200);
    const existingQs = qListRes.data.questions || [];
    assert.ok(existingQs.length >= 2, "Need at least 2 existing questions in bank");
    const existingQ1 = existingQs[0];
    const existingQ2 = existingQs[1];

    // Create 2 new questions via Teacher API
    const newQ1Res = await apiJson("/api/teacher/questions", teacherAuth.cookie, "POST", {
      type: "MCQ_SINGLE",
      title: `Audit New MCQ ${ts}`,
      statement: "What is 2 + 2?",
      difficulty: "Easy",
      topic: "Math",
      marks: 5,
      mcqOptions: [
        { label: "3", isCorrect: false },
        { label: "4", isCorrect: true },
      ],
    });
    assert.equal(newQ1Res.status, 201, `Create newQ1 failed: ${JSON.stringify(newQ1Res.data)}`);
    const newQ1 = newQ1Res.data.question;
    createdQuestionIds.push(newQ1.id);

    const newQ2Res = await apiJson("/api/teacher/questions", teacherAuth.cookie, "POST", {
      type: "MCQ_SINGLE",
      title: `Audit New MCQ2 ${ts}`,
      statement: "What is 3 + 5?",
      difficulty: "Easy",
      topic: "Math",
      marks: 5,
      mcqOptions: [
        { label: "8", isCorrect: true },
        { label: "9", isCorrect: false },
      ],
    });
    assert.equal(newQ2Res.status, 201);
    const newQ2 = newQ2Res.data.question;
    createdQuestionIds.push(newQ2.id);

    const now = Date.now();
    const schedStart = new Date(now + 10 * 60_000).toISOString();
    const schedEnd = new Date(now + 120 * 60_000).toISOString();
    const liveStart = new Date(now - 5 * 60_000).toISOString();
    const liveEnd = new Date(now + 60 * 60_000).toISOString();

    // 1. Existing questions + 63 students
    const ex1Res = await apiJson("/api/teacher/exams", teacherAuth.cookie, "POST", {
      title: `Audit Existing Qs 63 ${ts}`,
      examType: "Weekly Quiz",
      examMode: "MIXED",
      startTime: schedStart,
      endTime: schedEnd,
      durationMinutes: 60,
      status: "SCHEDULED",
      studentIds: batch63Ids,
      questions: [
        { questionId: existingQ1.id, position: 0, marks: existingQ1.marks || 10 },
        { questionId: existingQ2.id, position: 1, marks: existingQ2.marks || 10 },
      ],
    });
    assert.equal(ex1Res.status, 201, `Scenario 1 failed: ${JSON.stringify(ex1Res.data)}`);
    assert.equal(ex1Res.data.assignedCount, 63);
    assert.equal(ex1Res.data.exam._count.examStudents, 63);
    assert.equal(ex1Res.data.exam._count.examQuestions, 2);
    createdExamIds.push(ex1Res.data.exam.id);
    log("1. Existing questions + 63 students assigned in transaction");

    // 2. New questions + 63 students
    const ex2Res = await apiJson("/api/teacher/exams", teacherAuth.cookie, "POST", {
      title: `Audit New Qs 63 ${ts}`,
      examType: "Weekly Quiz",
      examMode: "MCQ_ONLY",
      startTime: schedStart,
      endTime: schedEnd,
      durationMinutes: 45,
      status: "SCHEDULED",
      studentIds: batch63Ids,
      questions: [
        { questionId: newQ1.id, position: 0, marks: 5 },
        { questionId: newQ2.id, position: 1, marks: 5 },
      ],
    });
    assert.equal(ex2Res.status, 201, `Scenario 2 failed: ${JSON.stringify(ex2Res.data)}`);
    assert.equal(ex2Res.data.assignedCount, 63);
    assert.equal(ex2Res.data.exam._count.examStudents, 63);
    createdExamIds.push(ex2Res.data.exam.id);
    log("2. New questions + 63 students assigned in transaction");

    // 3. Mixed questions (existing + new) + 63 students
    const ex3Res = await apiJson("/api/teacher/exams", teacherAuth.cookie, "POST", {
      title: `Audit Mixed Qs 63 ${ts}`,
      examType: "Mid-term",
      examMode: "MIXED",
      startTime: liveStart,
      endTime: liveEnd,
      durationMinutes: 60,
      status: "LIVE",
      studentIds: batch63Ids,
      questions: [
        { questionId: existingQ1.id, position: 0, marks: existingQ1.marks || 10 },
        { questionId: newQ1.id, position: 1, marks: 5 },
      ],
    });
    assert.equal(ex3Res.status, 201, `Scenario 3 failed: ${JSON.stringify(ex3Res.data)}`);
    assert.equal(ex3Res.data.assignedCount, 63);
    createdExamIds.push(ex3Res.data.exam.id);
    log("3. Mixed questions (existing + new) + 63 students assigned");

    // 4 & 8 & 9 & 12: Draft exam -> assign individual student -> verify invisible while DRAFT -> publish/schedule -> prevent duplicate
    const draftExamRes = await apiJson("/api/teacher/exams", teacherAuth.cookie, "POST", {
      title: `Audit Draft Individual ${ts}`,
      examType: "Weekly Quiz",
      examMode: "MCQ_ONLY",
      startTime: schedStart,
      endTime: schedEnd,
      durationMinutes: 30,
      status: "DRAFT",
      studentIds: [visStudentUser.student.id],
      questions: [{ questionId: newQ1.id, position: 0, marks: 5 }],
    });
    assert.equal(draftExamRes.status, 201);
    const draftExamId = draftExamRes.data.exam.id;
    createdExamIds.push(draftExamId);
    assert.equal(draftExamRes.data.assignedCount, 1);

    // While DRAFT, student must NOT see it on dashboard
    const visDuringDraft = await apiJson("/api/student/exams", visAuth.cookie);
    assert.ok(
      !visDuringDraft.data.enrollments.some((e) => e.exam.id === draftExamId),
      "DRAFT exam must NOT appear on student dashboard"
    );

    // Duplicate assignment prevention
    const dupAssignRes = await apiJson(`/api/teacher/exams/${draftExamId}/assign`, teacherAuth.cookie, "POST", {
      studentIds: [visStudentUser.student.id],
    });
    assert.equal(dupAssignRes.status, 200);
    assert.equal(dupAssignRes.data.assignedCount, 0);
    assert.equal(dupAssignRes.data.skippedDuplicates, 1);
    log("4, 9. Individual assignment + duplicate prevention verified");

    // Publish / Schedule the draft exam
    const pubRes = await apiJson(`/api/teacher/exams/${draftExamId}/schedule`, teacherAuth.cookie, "PATCH", {
      status: "SCHEDULED",
      startTime: schedStart,
      endTime: schedEnd,
      durationMinutes: 30,
    });
    assert.equal(pubRes.status, 200);

    // Now visStudent sees it as UPCOMING, otherStudent does NOT see it
    const visAfterPub = await apiJson("/api/student/exams", visAuth.cookie);
    const foundSched = visAfterPub.data.enrollments.find((e) => e.exam.id === draftExamId);
    assert.ok(foundSched, "Published scheduled exam must appear in assigned student dashboard");
    assert.equal(foundSched.bucket, "UPCOMING");

    const otherList = await apiJson("/api/student/exams", otherAuth.cookie);
    assert.ok(
      !otherList.data.enrollments.some((e) => e.exam.id === draftExamId),
      "Unassigned student must NOT see exam assigned to another student"
    );
    log("7, 8, 12. Draft isolation, scheduling/publishing, and student isolation verified");

    // 5 & 6: Class-based assignment + newly enrolled student auto-sync
    const classExamRes = await apiJson("/api/teacher/exams", teacherAuth.cookie, "POST", {
      title: `Audit Class Targeted ${ts}`,
      examType: "Placement Drill",
      examMode: "MCQ_ONLY",
      startTime: schedStart,
      endTime: schedEnd,
      durationMinutes: 45,
      status: "SCHEDULED",
      targetDepartment: `AUDIT_DEPT_${ts}`,
      targetYear: 3,
      targetSection: "Z",
      questions: [{ questionId: newQ2.id, position: 0, marks: 5 }],
    });
    assert.equal(classExamRes.status, 201);
    const classExamId = classExamRes.data.exam.id;
    createdExamIds.push(classExamId);
    assert.equal(classExamRes.data.assignedCount, 1);

    // Enroll a brand-new student into that same class after the exam was scheduled
    newStudentUser = await prisma.user.create({
      data: {
        email: `audit.new.student.${ts}@exam.local`,
        passwordHash: passHash,
        fullName: "Audit Newly Enrolled",
        role: Role.STUDENT,
        mustChangePassword: false,
        student: {
          create: {
            department: `AUDIT_DEPT_${ts}`,
            yearOfStudy: 3,
            section: "Z",
            rollNumber: `AUD${ts}3`,
          },
        },
      },
      include: { student: true },
    });
    const newStudentAuth = await loginApi(newStudentUser.email, pass);
    const newStudentExams = await apiJson("/api/student/exams", newStudentAuth.cookie);
    assert.ok(
      newStudentExams.data.enrollments.some((e) => e.exam.id === classExamId),
      "Newly enrolled student in matching class must automatically receive scheduled exam"
    );
    log("5, 6. Class assignment and newly enrolled student auto-sync verified");

    // 11. Failed transaction rollback (invalid studentId) must leave 0 orphan Exam / ExamQuestion / ExamStudent
    const failTitle = `Audit Rollback Fail ${ts}`;
    const failRes = await apiJson("/api/teacher/exams", teacherAuth.cookie, "POST", {
      title: failTitle,
      examType: "Weekly Quiz",
      examMode: "MCQ_ONLY",
      startTime: schedStart,
      endTime: schedEnd,
      durationMinutes: 30,
      status: "SCHEDULED",
      studentIds: [visStudentUser.student.id, "nonexistent_student_id_12345"],
      questions: [{ questionId: newQ1.id, position: 0, marks: 5 }],
    });
    assert.equal(failRes.status, 400);
    const orphanExam = await prisma.exam.findFirst({ where: { title: failTitle } });
    assert.equal(orphanExam, null, "Rolled-back transaction must leave 0 Exam rows");
    log("11. Failed assignment transaction rollback verified (0 orphan records)");

    // 10. Playwright browser verification: student sees exam, refreshes, logs out and logs back in
    const browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: HEADLESS,
      args: ["--no-sandbox"],
    });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      await page.fill("#email", visStudentUser.email);
      await page.fill("#password", pass);
      await page.click('button[type="submit"]');
      await page.waitForURL("**/student**", { timeout: 15000 });
      await page.waitForSelector(`text=Audit Draft Individual ${ts}`, { timeout: 15000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(`text=Audit Draft Individual ${ts}`, { timeout: 15000 });
      await page.click('[data-testid="logout-btn"]');
      await page.waitForURL("**/login**", { timeout: 15000 });
      await page.fill("#email", visStudentUser.email);
      await page.fill("#password", pass);
      await page.click('button[type="submit"]');
      await page.waitForURL("**/student**", { timeout: 15000 });
      await page.waitForSelector(`text=Audit Draft Individual ${ts}`, { timeout: 15000 });
      log("10. Browser visibility persisted across refresh and logout/login");
    } finally {
      await browser.close();
    }

    log("ALL 12 EXAM ASSIGNMENT AUDIT SCENARIOS PASSED!");
  } finally {
    // Clean up ONLY temporary test records created by this script
    if (createdExamIds.length > 0) {
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } }).catch(() => {});
    }
    if (createdQuestionIds.length > 0) {
      await prisma.question.deleteMany({ where: { id: { in: createdQuestionIds } } }).catch(() => {});
    }
    const tempUserIds = [visStudentUser.id, otherStudentUser.id, teacherUser.id];
    if (newStudentUser) tempUserIds.push(newStudentUser.id);
    await prisma.user.deleteMany({ where: { id: { in: tempUserIds } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("ASSIGN AUDIT FAILED:", err);
  process.exit(1);
});
