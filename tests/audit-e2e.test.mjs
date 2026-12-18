import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");
const { Worker } = require("../apps/worker/node_modules/bullmq");
const Redis = require("../apps/worker/node_modules/ioredis");
const { io } = require("../apps/web/node_modules/socket.io-client");
const { LocalBwrapDriver } = require("../apps/worker/dist/execution/local-bwrap.js");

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
  return {
    data: await res.json(),
    cookie: cookies.map((c) => c.split(";")[0]).join("; "),
  };
}

test("End-to-End Audit: Teacher Authoring -> Student Exam -> BullMQ Worker -> Proctoring -> IDOR/RBAC -> Expiry -> Reports", async () => {
  const prisma = new PrismaClient();
  const teacher1 = await login("teacher1@exam.local", "Teacher@123");
  const teacher2 = await login("teacher2@exam.local", "Teacher@123");

  // 1. Teacher1 creates a coding question with sample + hidden test cases
  const qRes = await fetch(`${BASE_URL}/api/teacher/questions`, {
    method: "POST",
    headers: { Cookie: teacher1.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "CODING",
      title: "Audit Sum Two Numbers",
      statement: "Read two integers and print their sum.",
      difficulty: "Easy",
      topic: "Basics",
      marks: 20,
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      checkerMode: "ignore_whitespace",
      testCases: [
        { input: "2 3", expectedOutput: "5", isSample: true, isHidden: false, weight: 1 },
        { input: "100 250", expectedOutput: "350", isSample: false, isHidden: true, weight: 3 },
        { input: "10 20", expectedOutput: "30", isSample: false, isHidden: true, weight: 1 },
        { input: "-5 5", expectedOutput: "0", isSample: false, isHidden: true, weight: 1 },
        { input: "7 8", expectedOutput: "15", isSample: false, isHidden: true, weight: 1 },
        { input: "0 0", expectedOutput: "0", isSample: false, isHidden: true, weight: 1 },
      ],
    }),
  });
  assert.equal(qRes.status, 201);
  const { question } = await qRes.json();

  // 2. Teacher1 creates an exam and enrolls student10@exam.local
  const now = new Date();
  const end = new Date(now.getTime() + 60 * 60 * 1000);
  const exRes = await fetch(`${BASE_URL}/api/teacher/exams`, {
    method: "POST",
    headers: { Cookie: teacher1.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Audit E2E Exam",
      examType: "Weekly Quiz",
      startTime: now.toISOString(),
      endTime: end.toISOString(),
      durationMinutes: 30,
      questions: [{ questionId: question.id, position: 0, marks: 20 }],
    }),
  });
  assert.equal(exRes.status, 201);
  const { exam } = await exRes.json();

  const enrollRes = await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/students`, {
    method: "POST",
    headers: { Cookie: teacher1.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ students: [{ email: "student10@exam.local" }] }),
  });
  assert.equal(enrollRes.status, 200);

  // 3. Cross-teacher authorization boundaries (teacher2 must get 403 on teacher1's exam)
  const t2Res1 = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/results`, { headers: { Cookie: teacher2.cookie } });
  assert.equal(t2Res1.status, 403);
  const t2Res2 = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/plagiarism`, {
    method: "POST",
    headers: { Cookie: teacher2.cookie, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(t2Res2.status, 403);
  const t2Res3 = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/reports?format=csv`, { headers: { Cookie: teacher2.cookie } });
  assert.equal(t2Res3.status, 403);
  const t2Res4 = await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/students`, { headers: { Cookie: teacher2.cookie } });
  assert.equal(t2Res4.status, 403);

  // 4. Teacher1 connects to realtime monitor room
  const monitorSocket = io(RT_URL, { extraHeaders: { Cookie: teacher1.cookie } });
  await new Promise((res) => monitorSocket.on("connect", res));
  monitorSocket.emit("exam:join", { examId: exam.id });

  const alertPromise = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Did not receive proctor:alert")), 4000);
    monitorSocket.on("proctor:alert", (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });

  // 5. Student10 precheck + start + refresh/resume + hidden test check
  const student10 = await login("student10@exam.local", "Student@123");
  const preRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/precheck`, {
    method: "POST",
    headers: { Cookie: student10.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      latencyMs: 12,
      downloadMbps: 50,
      wsConnected: true,
      cameraOk: true,
      browserOk: true,
      passed: true,
    }),
  });
  assert.equal(preRes.status, 200);

  const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
    method: "POST",
    headers: { Cookie: student10.cookie, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(startRes.status, 200);
  const startData = await startRes.json();
  const attemptId = startData.attempt.id;

  // Verify hidden test case "350" is NOT in startData
  assert.equal(JSON.stringify(startData).includes("350"), false, "Hidden test output leaked!");

  // Refresh/resume returns same attemptId
  const resumeRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
    method: "POST",
    headers: { Cookie: student10.cookie, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(resumeRes.status, 200);
  const resumeData = await resumeRes.json();
  assert.equal(resumeData.attempt.id, attemptId);

  // 6. Proctoring alert + realtime delivery to teacher1
  const procRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/proctor`, {
    method: "POST",
    headers: { Cookie: student10.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ eventType: "fullscreen_exit" }),
  });
  assert.equal(procRes.status, 200);
  const receivedAlert = await alertPromise;
  assert.equal(receivedAlert.eventType, "fullscreen_exit");
  monitorSocket.disconnect();

  // 7. BullMQ worker code execution (RUN + SUBMIT)
  const redisConn = new Redis("redis://localhost:6379", { maxRetriesPerRequest: null });
  const pubClient = new Redis("redis://localhost:6379");
  const execService = new LocalBwrapDriver();

  const worker = new Worker(
    "code-execution",
    async (job) => {
      const { type, userId, attemptId: aId, questionId: qId, language, code, customInput } = job.data;
      const q = await prisma.question.findUnique({ where: { id: qId }, include: { testCases: { orderBy: { position: "asc" } } } });
      if (!q) return { error: "Question not found" };
      const cases =
        type === "RUN"
          ? customInput !== undefined
            ? [{ id: "custom", input: customInput, isHidden: false }]
            : q.testCases.filter((tc) => !tc.isHidden)
          : q.testCases;
      const execRes = await execService.execute({
        language,
        code,
        cases,
        timeLimitMs: q.timeLimitMs,
        memoryLimitMb: q.memoryLimitMb,
        checkerMode: q.checkerMode,
      });
      if (type === "SUBMIT") {
        const passed = execRes.results.filter((r) => r.verdict === "Accepted").length;
        const score = passed === cases.length ? 20 : 0;
        await prisma.answer.update({
          where: { attemptId_questionId: { attemptId: aId, questionId: qId } },
          data: { code, language, answered: true, score, isCorrect: passed === cases.length },
        });
        await prisma.attempt.update({ where: { id: aId }, data: { totalScore: score } });
      }
      const payload = {
        jobId: job.id,
        userId,
        type,
        verdict: execRes.results.every((r) => r.verdict === "Accepted") ? "Accepted" : "Wrong Answer",
        results: execRes.results.map((r, idx) => ({
          verdict: r.verdict,
          ...(cases[idx]?.isHidden ? {} : { actualOutput: r.actualOutput }),
        })),
      };
      await pubClient.set(`job:result:${job.id}`, JSON.stringify(payload), "EX", 300);
      return payload;
    },
    { connection: redisConn }
  );

  try {
    const subRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/submit-code`, {
      method: "POST",
      headers: { Cookie: student10.cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: question.id,
        language: "python",
        code: "def solve():\n    a, b = map(int, input().split())\n    print(a + b)",
      }),
    });
    assert.equal(subRes.status, 200);
    const { jobId } = await subRes.json();

    // Poll job result as student10
    let jobResult = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const jr = await fetch(`${BASE_URL}/api/student/jobs/${jobId}`, { headers: { Cookie: student10.cookie } });
      const jd = await jr.json();
      if (jd.status === "completed") {
        jobResult = jd.result;
        break;
      }
    }
    assert.ok(jobResult, "Worker did not complete job");
    assert.equal(jobResult.verdict, "Accepted");
    assert.equal(JSON.stringify(jobResult).includes("350"), false, "Hidden output leaked in job result!");

    // 8. IDOR check: student11 must NOT be able to read student10's jobId
    const student11 = await login("student11@exam.local", "Student@123");
    const idorRes = await fetch(`${BASE_URL}/api/student/jobs/${jobId}`, { headers: { Cookie: student11.cookie } });
    assert.equal(idorRes.status, 403, "IDOR: student11 accessed student10 job result!");
  } finally {
    await worker.close();
    await redisConn.quit();
    await pubClient.quit();
  }

  // 9. Exam expiry enforcement on autosave
  await prisma.attempt.update({
    where: { id: attemptId },
    data: { expiresAt: new Date(Date.now() - 60_000) },
  });
  const expiredSave = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/autosave`, {
    method: "POST",
    headers: { Cookie: student10.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ questionId: question.id, code: "late" }),
  });
  assert.equal(expiredSave.status, 409);

  // 10. Final submit & cleanup
  const finRes = await fetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
    method: "POST",
    headers: { Cookie: student10.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "TIMEOUT" }),
  });
  assert.equal(finRes.status, 200);
  const finData = await finRes.json();
  assert.equal(finData.attempt.status, "AUTO_SUBMITTED_TIMEOUT");
  assert.equal(finData.attempt.totalScore, 20);

  await prisma.exam.delete({ where: { id: exam.id } });
  await prisma.question.delete({ where: { id: question.id } });
  await prisma.$disconnect();
});
