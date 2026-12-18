import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { LocalBwrapDriver } = require("../apps/worker/dist/execution/local-bwrap.js");
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");
const { Worker } = require("../apps/worker/node_modules/bullmq");
const Redis = require("../apps/worker/node_modules/ioredis");

const BASE_URL = "http://localhost:3000";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  const cookies = res.headers.getSetCookie();
  return cookies.map((c) => c.split(";")[0]).join("; ");
}

test("Java Sandbox: Hello World, stdin/stdout, compilation error, timeout, and temp cleanup", async () => {
  const driver = new LocalBwrapDriver();
  const beforeTmp = (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith("exam-run-"));

  // 1. Hello World
  const hello = await driver.execute({
    language: "java",
    code: 'public class Main { public static void main(String[] args) { System.out.println("hello java 25"); } }',
    cases: [{ id: "hello", input: "", expectedOutput: "hello java 25" }],
    timeLimitMs: 5000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(hello.results[0].verdict, "Accepted");

  // 2. Stdin & Stdout
  const ioRes = await driver.execute({
    language: "java",
    code: `import java.util.*;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    int a = sc.nextInt();
    int b = sc.nextInt();
    System.out.println(a + b);
  }
}`,
    cases: [
      { id: "c1", input: "12 30", expectedOutput: "42" },
      { id: "c2", input: "-5 15", expectedOutput: "10" },
    ],
    timeLimitMs: 5000,
    memoryLimitMb: 256,
    checkerMode: "ignore_whitespace",
  });
  assert.equal(ioRes.results[0].verdict, "Accepted");
  assert.equal(ioRes.results[1].verdict, "Accepted");

  // 3. Compilation Error
  const compErr = await driver.execute({
    language: "java",
    code: "public class Main { public static void main(String[] args) { broken_syntax } }",
    cases: [{ id: "ce", input: "", expectedOutput: "" }],
    timeLimitMs: 5000,
    memoryLimitMb: 256,
    checkerMode: "exact",
  });
  assert.equal(compErr.results[0].verdict, "Compilation Error");
  assert.ok(compErr.compileError && compErr.compileError.length > 0);

  // 4. Timeout Enforcement
  const tle = await driver.execute({
    language: "java",
    code: "public class Main { public static void main(String[] args) { while (true) {} } }",
    cases: [{ id: "tle", input: "", expectedOutput: "" }],
    timeLimitMs: 500,
    memoryLimitMb: 256,
    checkerMode: "exact",
  });
  assert.equal(tle.results[0].verdict, "Time Limit Exceeded");

  // 5. Temp directory cleanup
  const afterTmp = (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith("exam-run-"));
  assert.equal(afterTmp.length, beforeTmp.length, "Temporary exam-run-* directories were not cleaned up!");
});

test("Java BullMQ Submission Flow: end-to-end compile, execute, grade, and store", async () => {
  const prisma = new PrismaClient();
  const teacherCookie = await login("teacher1@exam.local", "Teacher@123");

  const qRes = await fetch(`${BASE_URL}/api/teacher/questions`, {
    method: "POST",
    headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "CODING",
      title: "Java BullMQ Multiply",
      statement: "Multiply two integers.",
      difficulty: "Easy",
      topic: "Basics",
      marks: 20,
      timeLimitMs: 5000,
      memoryLimitMb: 256,
      allowedLanguages: ["java"],
      checkerMode: "ignore_whitespace",
      testCases: [
        { input: "3 4", expectedOutput: "12", isSample: true, isHidden: false, weight: 1 },
        { input: "7 8", expectedOutput: "56", isSample: false, isHidden: true, weight: 1 },
        { input: "2 5", expectedOutput: "10", isSample: false, isHidden: true, weight: 1 },
        { input: "0 9", expectedOutput: "0", isSample: false, isHidden: true, weight: 1 },
        { input: "-3 4", expectedOutput: "-12", isSample: false, isHidden: true, weight: 1 },
        { input: "11 11", expectedOutput: "121", isSample: false, isHidden: true, weight: 1 },
      ],
    }),
  });
  assert.equal(qRes.status, 201);
  const { question } = await qRes.json();

  const now = new Date();
  const exRes = await fetch(`${BASE_URL}/api/teacher/exams`, {
    method: "POST",
    headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Java Sandbox Audit Exam",
      examType: "Weekly Quiz",
      startTime: now.toISOString(),
      endTime: new Date(now.getTime() + 3600_000).toISOString(),
      durationMinutes: 30,
      allowedLanguages: ["java"],
      questions: [{ questionId: question.id, position: 0, marks: 20 }],
    }),
  });
  assert.equal(exRes.status, 201);
  const { exam } = await exRes.json();

  await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/students`, {
    method: "POST",
    headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ students: [{ email: "student12@exam.local" }] }),
  });

  const studentCookie = await login("student12@exam.local", "Student@123");
  const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
    method: "POST",
    headers: { Cookie: studentCookie, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(startRes.status, 200);
  const { attempt } = await startRes.json();

  const redisConn = new Redis("redis://localhost:6379", { maxRetriesPerRequest: null });
  const pubClient = new Redis("redis://localhost:6379");
  const execService = new LocalBwrapDriver();

  const worker = new Worker(
    "code-execution",
    async (job) => {
      const { userId, attemptId, questionId, language, code } = job.data;
      const q = await prisma.question.findUnique({ where: { id: questionId }, include: { testCases: { orderBy: { position: "asc" } } } });
      const execRes = await execService.execute({
        language,
        code,
        cases: q.testCases,
        timeLimitMs: q.timeLimitMs,
        memoryLimitMb: q.memoryLimitMb,
        checkerMode: q.checkerMode,
      });
      const passed = execRes.results.filter((r) => r.verdict === "Accepted").length;
      const score = passed === q.testCases.length ? 20 : 0;
      await prisma.answer.update({
        where: { attemptId_questionId: { attemptId, questionId } },
        data: { code, language, answered: true, score, isCorrect: passed === q.testCases.length },
      });
      await prisma.attempt.update({ where: { id: attemptId }, data: { totalScore: score } });
      const payload = {
        jobId: job.id,
        userId,
        type: "SUBMIT",
        verdict: passed === q.testCases.length ? "Accepted" : "Wrong Answer",
        passedTests: passed,
        totalTests: q.testCases.length,
        score,
      };
      await pubClient.set(`job:result:${job.id}`, JSON.stringify(payload), "EX", 300);
      return payload;
    },
    { connection: redisConn }
  );

  try {
    const subRes = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/submit-code`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: question.id,
        language: "java",
        code: `public static void solve(Scanner sc) {
    System.out.println(sc.nextInt() * sc.nextInt());
}`,
      }),
    });
    assert.equal(subRes.status, 200);
    const { jobId } = await subRes.json();

    let result = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const jr = await fetch(`${BASE_URL}/api/student/jobs/${jobId}`, { headers: { Cookie: studentCookie } });
      const jd = await jr.json();
      if (jd.status === "completed") {
        result = jd.result;
        break;
      }
    }
    assert.ok(result, "Java BullMQ job did not complete");
    assert.equal(result.verdict, "Accepted");
    assert.equal(result.passedTests, 6);
    assert.equal(result.score, 20);
  } finally {
    await worker.close();
    await redisConn.quit();
    await pubClient.quit();
    await prisma.exam.delete({ where: { id: exam.id } });
    await prisma.question.delete({ where: { id: question.id } });
    await prisma.$disconnect();
  }
});
