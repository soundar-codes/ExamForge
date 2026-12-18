import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { LocalBwrapDriver } = require("../apps/worker/dist/execution/local-bwrap.js");
const { io } = require("../apps/web/node_modules/socket.io-client");

const BASE_URL = "http://localhost:3000";
const RT_URL = "http://localhost:3001";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const cookies = res.headers.getSetCookie();
  const cookieHeader = cookies.map((c) => c.split(";")[0]).join("; ");
  return { data: await res.json(), cookieHeader };
}

test("1. ExecutionService bwrap sandbox: all languages + infinite loop + network block + output cap", async () => {
  const driver = new LocalBwrapDriver();
  const startup = await driver.verifyStartup();
  assert.equal(startup.python, true);
  assert.equal(startup.javascript, true);
  assert.equal(startup.c, true);
  assert.equal(startup.cpp, true);
  assert.equal(startup.java, true);

  // Infinite loop -> TLE
  const tle = await driver.execute({
    language: "python",
    code: "while True:\n    pass",
    cases: [{ id: "1", input: "", expectedOutput: "" }],
    timeLimitMs: 500,
    memoryLimitMb: 128,
    checkerMode: "exact",
  });
  assert.equal(tle.results[0].verdict, "Time Limit Exceeded");

  // Network access -> blocked by --unshare-net
  const net = await driver.execute({
    language: "python",
    code: "import urllib.request\nurllib.request.urlopen('http://1.1.1.1', timeout=2)",
    cases: [{ id: "1", input: "", expectedOutput: "" }],
    timeLimitMs: 2000,
    memoryLimitMb: 128,
    checkerMode: "exact",
  });
  assert.notEqual(net.results[0].verdict, "Accepted");

  // Output cap -> <= 64KB
  const bomb = await driver.execute({
    language: "python",
    code: "print('A' * 200000)",
    cases: [{ id: "1", input: "" }],
    timeLimitMs: 2000,
    memoryLimitMb: 128,
    checkerMode: "exact",
  });
  assert.ok((bomb.results[0].actualOutput?.length ?? 0) <= 65536);
});

test("2. RBAC & Unauthorized access enforcement", async () => {
  const unauth = await fetch(`${BASE_URL}/api/student/exams`);
  assert.equal(unauth.status, 401);

  const student = await login("student1@exam.local", "Student@123");
  const adminRes = await fetch(`${BASE_URL}/api/admin/users`, {
    headers: { Cookie: student.cookieHeader },
  });
  assert.equal(adminRes.status, 403);

  const teacherRes = await fetch(`${BASE_URL}/api/teacher/questions`, {
    headers: { Cookie: student.cookieHeader },
  });
  assert.equal(teacherRes.status, 403);
});

test("3. Exam start, hidden test protection, autosave, proctoring, and duplicate submit lock", async () => {
  const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");
  const prisma = new PrismaClient();
  const u = await prisma.user.findUnique({ where: { email: "student7@exam.local" }, include: { student: true } });
  if (u?.student) {
    await prisma.attempt.deleteMany({ where: { studentId: u.student.id } });
  }
  await prisma.$disconnect();

  const student = await login("student7@exam.local", "Student@123");
  const examsRes = await fetch(`${BASE_URL}/api/student/exams`, {
    headers: { Cookie: student.cookieHeader },
  });
  assert.equal(examsRes.status, 200);
  const { enrollments } = await examsRes.json();
  const liveExam = enrollments.find((e) => !e.exam.isPractice);
  assert.ok(liveExam, "Expected live exam enrollment");

  const startRes = await fetch(`${BASE_URL}/api/student/exams/${liveExam.exam.id}/start`, {
    method: "POST",
    headers: { Cookie: student.cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ deviceFingerprint: "test-fp" }),
  });
  assert.equal(startRes.status, 200);
  const startData = await startRes.json();
  assert.ok(startData.attempt.id);
  assert.ok(startData.serverTime > 0);
  assert.ok(new Date(startData.attempt.expiresAt).getTime() > startData.serverTime);

  // Verify NO hidden test cases or MCQ isCorrect leaked
  const rawJson = JSON.stringify(startData.questions);
  assert.equal(rawJson.includes("isCorrect"), false, "MCQ isCorrect leaked!");
  assert.equal(rawJson.includes("referenceSolution"), false, "referenceSolution leaked!");

  const attemptId = startData.attempt.id;
  const firstQ = startData.questions[0];

  // Autosave
  const saveRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/autosave`, {
    method: "POST",
    headers: { Cookie: student.cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ questionId: firstQ.id, code: "print(1)", language: "python", visited: true }),
  });
  assert.equal(saveRes.status, 200);

  // Proctoring event
  const procRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/proctor`, {
    method: "POST",
    headers: { Cookie: student.cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ eventType: "fullscreen_exit" }),
  });
  assert.equal(procRes.status, 200);
  const procData = await procRes.json();
  assert.ok(procData.violationCount >= 1);

  // Simultaneous final-submit race test
  const [sub1, sub2] = await Promise.all([
    fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { Cookie: student.cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "MANUAL" }),
    }),
    fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
      method: "POST",
      headers: { Cookie: student.cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "MANUAL" }),
    }),
  ]);
  assert.equal(sub1.status, 200);
  assert.equal(sub2.status, 200);
  const d1 = await sub1.json();
  const d2 = await sub2.json();
  assert.equal(d1.attempt.isLocked, true);
  assert.equal(d2.attempt.isLocked, true);
  assert.notEqual(d1.alreadySubmitted, d2.alreadySubmitted, "Exactly one submit should win the lock");
});

test("4. Realtime Socket.IO authenticated connection", async () => {
  const student = await login("student3@exam.local", "Student@123");
  await new Promise((resolve, reject) => {
    const s = io(RT_URL, {
      extraHeaders: { Cookie: student.cookieHeader },
      timeout: 3000,
    });
    const timer = setTimeout(() => {
      s.disconnect();
      reject(new Error("Socket.IO connection timeout"));
    }, 3000);
    s.on("connect", () => {
      clearTimeout(timer);
      s.disconnect();
      resolve();
    });
    s.on("connect_error", (err) => {
      clearTimeout(timer);
      s.disconnect();
      reject(err);
    });
  });
});

test("5. Multiple simultaneous students start exam", async () => {
  const logins = await Promise.all([
    login("student4@exam.local", "Student@123"),
    login("student5@exam.local", "Student@123"),
    login("student6@exam.local", "Student@123"),
  ]);
  const results = await Promise.all(
    logins.map(async (s) => {
      const ex = await fetch(`${BASE_URL}/api/student/exams`, { headers: { Cookie: s.cookieHeader } });
      const { enrollments } = await ex.json();
      const live = enrollments.find((e) => !e.exam.isPractice);
      const st = await fetch(`${BASE_URL}/api/student/exams/${live.exam.id}/start`, {
        method: "POST",
        headers: { Cookie: s.cookieHeader, "Content-Type": "application/json" },
        body: "{}",
      });
      return st.status;
    })
  );
  assert.deepEqual(results, [200, 200, 200]);
});
