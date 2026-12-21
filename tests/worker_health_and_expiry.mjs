import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import bcrypt from "../packages/db/node_modules/bcryptjs/index.js";
import { PrismaClient, Role } from "../packages/db/node_modules/@prisma/client/index.js";

const prisma = new PrismaClient();
const redisCmd = (...args) => execFileSync("redis-cli", args, { encoding: "utf8" }).trim();
const BASE_URL = "http://localhost:3000";

function log(msg) {
  console.log(`[PARITY-EDGE-TEST] ${msg}`);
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
  const ts = Date.now();
  const pass = "EdgeTest#2026!";
  const passHash = await bcrypt.hash(pass, 10);

  const teacherUser = await prisma.user.create({
    data: {
      email: `edge.teacher.${ts}@exam.local`,
      passwordHash: passHash,
      fullName: "Edge Teacher",
      role: Role.TEACHER,
      mustChangePassword: false,
      teacher: { create: { department: "CSE" } },
    },
    include: { teacher: true },
  });

  const studentUser = await prisma.user.create({
    data: {
      email: `edge.student.${ts}@exam.local`,
      passwordHash: passHash,
      fullName: "Edge Student",
      role: Role.STUDENT,
      mustChangePassword: false,
      student: { create: { department: "CSE", yearOfStudy: 3, rollNumber: `EDG${ts}` } },
    },
    include: { student: true },
  });

  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  const question = await prisma.question.create({
    data: {
      type: "CODING",
      title: `Edge Q ${ts}`,
      statement: "Print 42.",
      difficulty: "Easy",
      topic: "Basics",
      marks: 10,
      referenceLanguage: "python",
      referenceSolution: "print(42)",
      createdByTeacherId: teacherUser.teacher.id,
      testCases: {
        create: [
          { input: "", expectedOutput: "42", isSample: true, isHidden: false, position: 0 },
        ],
      },
    },
  });

  const now = Date.now();
  const exam = await prisma.exam.create({
    data: {
      title: `Edge Exam ${ts}`,
      examType: "Weekly Quiz",
      examMode: "CODING_ONLY",
      startTime: new Date(now - 60_000),
      endTime: new Date(now + 120 * 60_000),
      durationMinutes: 60,
      status: "LIVE",
      isPractice: true,
      totalMarks: 10,
      createdByTeacherId: teacherUser.teacher.id,
      examQuestions: { create: [{ questionId: question.id, position: 0, marks: 10 }] },
      examStudents: { create: [{ studentId: studentUser.student.id, accessCode: `EDG${ts}` }] },
    },
  });

  const savedDriverStatus = redisCmd("get", "worker:driver:status");

  try {
    const teacherCookie = await loginApi(teacherUser.email, pass);
    const studentCookie = await loginApi(studentUser.email, pass);

    // 1. Malformed worker heartbeat in Redis must NOT crash /api/execution/health or /validate
    redisCmd("set", "worker:driver:status", "{bad-json-here", "EX", "60");
    const malHealth = await fetch(`${BASE_URL}/api/execution/health`);
    assert.ok(malHealth.status === 200 || malHealth.status === 503, `Expected 200 or 503 on malformed JSON, got ${malHealth.status}`);
    const malVal = await fetch(`${BASE_URL}/api/teacher/questions/${question.id}/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: teacherCookie },
      body: JSON.stringify({ language: "python", code: "print(42)" }),
    });
    assert.notEqual(malVal.status, 500, "Malformed Redis heartbeat must NOT cause HTTP 500");
    log("1. Malformed worker heartbeat handled safely without 500");

    // 2. When worker is offline, test unavailable & stale heartbeat -> 503 (only if no live BullMQ worker is currently connected)
    const healthNow = await fetch(`${BASE_URL}/api/execution/health`).then((r) => r.json());
    if (healthNow.workerCount === 0) {
      redisCmd("del", "worker:driver:status");
      const unavailRes = await fetch(`${BASE_URL}/api/teacher/questions/${question.id}/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: teacherCookie },
        body: JSON.stringify({ language: "python", code: "print(42)" }),
      });
      assert.equal(unavailRes.status, 503, "Unavailable worker must return 503");

      redisCmd(
        "set",
        "worker:driver:status",
        JSON.stringify({ driver: "local", status: { python: true }, updatedAt: Date.now() - 200_000 }),
        "EX",
        "60"
      );
      const staleRes = await fetch(`${BASE_URL}/api/teacher/questions/${question.id}/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: teacherCookie },
        body: JSON.stringify({ language: "python", code: "print(42)" }),
      });
      assert.equal(staleRes.status, 503, "Stale heartbeat (>180s) must return 503");
      log("2. Unavailable worker and stale heartbeat (>180s) returned 503 without enqueueing");
    } else {
      log("2. Live worker active (workerCount=" + healthNow.workerCount + "); skipping offline-only 503 check in live mode");
    }

    // 3. Scheduled expiry before 50% unlock -> TIMEOUT auto-submits
    const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: studentCookie },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 200);
    const startData = await startRes.json();
    const attemptId = startData.attempt.id;

    // Only 5 mins elapsed (< 30m 50% unlock), but expiresAt has passed -> TIMEOUT must succeed!
    await prisma.attempt.update({
      where: { id: attemptId },
      data: {
        startedAt: new Date(Date.now() - 5 * 60_000),
        expiresAt: new Date(Date.now() - 2000),
      },
    });
    const expRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: studentCookie },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(expRes.status, 200);
    const expData = await expRes.json();
    assert.equal(expData.attempt.status, "AUTO_SUBMITTED_TIMEOUT");
    log("3. Expiry before 50% unlock auto-submitted as AUTO_SUBMITTED_TIMEOUT");

    // 4. Normal 50% unlock: reset attempt to unlocked, verify 403 at 29m elapsed and 200 at 31m elapsed
    await prisma.attempt.update({
      where: { id: attemptId },
      data: {
        isLocked: false,
        status: "IN_PROGRESS",
        submittedAt: null,
        startedAt: new Date(Date.now() - 29 * 60_000),
        expiresAt: new Date(Date.now() + 31 * 60_000),
      },
    });
    const before50 = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: studentCookie },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(before50.status, 403, "29m / 60m must be rejected with 403");

    await prisma.attempt.update({
      where: { id: attemptId },
      data: { startedAt: new Date(Date.now() - 31 * 60_000) },
    });
    const after50 = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: studentCookie },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    assert.equal(after50.status, 200);
    const afterData = await after50.json();
    assert.equal(afterData.attempt.status, "SUBMITTED");
    log("4. Normal 50% unlock enforced (403 at 29m, 200 SUBMITTED at 31m)");

    log("ALL PARITY EDGE TESTS PASSED!");
  } finally {
    if (savedDriverStatus) {
      try {
        redisCmd("set", "worker:driver:status", savedDriverStatus, "EX", "180");
      } catch {}
    } else {
      try {
        redisCmd("del", "worker:driver:status");
      } catch {}
    }
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.question.delete({ where: { id: question.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("PARITY EDGE TEST FAILED:", err);
  process.exit(1);
});
