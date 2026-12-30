import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

async function runStudentFlow(student, pass, examId, questionId, idx) {
  const latencies = [];
  const errors = [];
  const xff = `10.20.${Math.floor(idx / 250)}.${(idx % 250) + 1}`;
  let submittedOk = false;

  async function timedFetch(url, opts) {
    const t0 = performance.now();
    try {
      const res = await fetch(url, opts);
      latencies.push(performance.now() - t0);
      return res;
    } catch (err) {
      latencies.push(performance.now() - t0);
      errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  const loginRes = await timedFetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": xff },
    body: JSON.stringify({ email: student.email, password: pass }),
  });
  if (!loginRes || !loginRes.ok) {
    errors.push(`login:${loginRes?.status ?? 0}`);
    return { ok: false, submittedOk, latencies, errors };
  }
  const cookie = loginRes.headers.get("set-cookie") || "";
  const headers = { "Content-Type": "application/json", cookie, "x-forwarded-for": xff };

  const preRes = await timedFetch(`${BASE_URL}/api/student/exams/${examId}/precheck`, {
    method: "POST",
    headers,
    body: JSON.stringify({ latencyMs: 10, downloadMbps: 50, wsConnected: true, cameraOk: true, browserOk: true, passed: true }),
  });
  if (!preRes || !preRes.ok) {
    errors.push(`precheck:${preRes?.status ?? 0}`);
    return { ok: false, submittedOk, latencies, errors };
  }

  const startRes = await timedFetch(`${BASE_URL}/api/student/exams/${examId}/start`, {
    method: "POST",
    headers,
  });
  if (!startRes || !startRes.ok) {
    errors.push(`start:${startRes?.status ?? 0}`);
    return { ok: false, submittedOk, latencies, errors };
  }
  const startJson = await startRes.json();
  const attemptId = startJson.attempt.id;

  const autoRes = await timedFetch(`${BASE_URL}/api/student/attempts/${attemptId}/autosave`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      questionId,
      language: "python",
      code: `print(${idx} + 1)`,
    }),
  });
  if (!autoRes || !autoRes.ok) {
    errors.push(`autosave:${autoRes?.status ?? 0}`);
  }

  const hintRes = await timedFetch(`${BASE_URL}/api/student/attempts/${attemptId}/hint-usage`, {
    method: "POST",
    headers,
    body: JSON.stringify({ questionId, hintLevel: 2 }),
  });
  if (!hintRes || !hintRes.ok) {
    errors.push(`hint:${hintRes?.status ?? 0}`);
  }

  const idemKey = `load-${examId}-${idx}`;
  const subRes = await timedFetch(`${BASE_URL}/api/student/attempts/${attemptId}/submit-code`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      questionId,
      language: "python",
      code: `a, b = map(int, input().split())\nprint(a + b)\n# student ${idx}`,
      idempotencyKey: idemKey,
    }),
  });
  if (subRes && subRes.ok) {
    submittedOk = true;
    // Also test duplicate idempotency submission
    const dupRes = await timedFetch(`${BASE_URL}/api/student/attempts/${attemptId}/submit-code`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        questionId,
        language: "python",
        code: `a, b = map(int, input().split())\nprint(a + b)\n# student ${idx}`,
        idempotencyKey: idemKey,
      }),
    });
    if (!dupRes || !dupRes.ok) {
      errors.push(`dup-submit:${dupRes?.status ?? 0}`);
    }
  } else {
    const errText = subRes ? await subRes.text().catch(() => "") : "";
    errors.push(`submit:${subRes?.status ?? 0}:${errText}`);
  }

  return { ok: errors.length === 0 && submittedOk, submittedOk, latencies, errors };
}

async function main() {
  const MAX_STUDENTS = 75;
  const STAGES = [1, 10, 30, 60, 75];
  const tag = `ef3-load-${Date.now()}`;
  const pass = "LoadTest#2026";
  const hash = await bcrypt.hash(pass, 6);

  let teacher, question, exam;
  const createdUsers = [];

  try {
    teacher = await prisma.user.create({
      data: {
        email: `${tag}-teacher@kit.edu`,
        passwordHash: hash,
        fullName: "EF3 Load Teacher",
        role: Role.TEACHER,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });

    for (let i = 0; i < MAX_STUDENTS; i++) {
      const u = await prisma.user.create({
        data: {
          email: `${tag}-s${i}@kit.edu`,
          passwordHash: hash,
          fullName: `Load Student ${i + 1}`,
          role: Role.STUDENT,
          isActive: true,
          student: {
            create: {
              rollNumber: `${tag}-REG-${i + 1}`,
              department: "CSE",
              yearOfStudy: 3,
              section: i < 38 ? "A" : "B",
              rulesAcceptances: { create: { rulesVersion: "1.0" } },
            },
          },
        },
        include: { student: true },
      });
      createdUsers.push(u);
    }

    question = await prisma.question.create({
      data: {
        title: `${tag} Load Coding Question`,
        type: "CODING",
        difficulty: "Easy",
        subject: "DSA",
        topic: "Arrays",
        statement: "Print sum of two numbers.",
        marks: 10,
        createdBy: { connect: { id: teacher.teacher.id } },
        testCases: {
          create: [{ input: "1 2", expectedOutput: "3", isSample: true, isHidden: false, weight: 1, position: 0 }],
        },
      },
    });

    const now = new Date();
    exam = await prisma.exam.create({
      data: {
        title: `${tag} 60-Student Load Exam`,
        examType: "CODING_ONLY",
        durationMinutes: 60,
        totalMarks: 10,
        passPercentage: 40,
        status: "LIVE",
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 3_600_000),
        createdBy: { connect: { id: teacher.teacher.id } },
        examQuestions: { create: [{ questionId: question.id, position: 0, marks: 10 }] },
        examStudents: { create: createdUsers.map((u, idx) => ({ studentId: u.student.id, accessCode: `${tag}-AC-${idx}` })) },
      },
    });

    const results = [];
    for (const count of STAGES) {
      // Clear attempts between stages for clean per-stage isolation
      await prisma.attempt.deleteMany({ where: { examId: exam.id } });
      const batch = createdUsers.slice(0, count);
      const t0 = performance.now();
      const stageOut = await Promise.all(
        batch.map((u, idx) => runStudentFlow(u, pass, exam.id, question.id, idx))
      );
      const elapsedSec = (performance.now() - t0) / 1000;

      const allLat = stageOut.flatMap((s) => s.latencies).sort((a, b) => a - b);
      const totalReqs = allLat.length;
      const errCount = stageOut.reduce((acc, s) => acc + s.errors.length, 0);
      const submittedCount = stageOut.filter((s) => s.submittedOk).length;
      const dbSubmissions = await prisma.codeSubmission.count({ where: { questionId: question.id } });
      const lostSubmissions = count - dbSubmissions;

      const summary = {
        concurrency: count,
        elapsedSec: Math.round(elapsedSec * 100) / 100,
        totalRequests: totalReqs,
        throughputRps: Math.round((totalReqs / Math.max(0.01, elapsedSec)) * 100) / 100,
        medianMs: percentile(allLat, 50),
        p95Ms: percentile(allLat, 95),
        p99Ms: percentile(allLat, 99),
        errorCount: errCount,
        errorRatePct: Math.round((errCount / Math.max(1, totalReqs)) * 10000) / 100,
        submittedCount,
        dbSubmissions,
        lostSubmissions,
      };
      results.push(summary);
      console.log(JSON.stringify(summary));
      if (errCount > 0) {
        console.error("Stage errors:", stageOut.flatMap((s) => s.errors).slice(0, 5));
      }
      assert.equal(lostSubmissions, 0, `Stage ${count}: lostSubmissions must be 0`);
      assert.equal(errCount, 0, `Stage ${count}: unexpected errors: ${JSON.stringify(stageOut.flatMap((s) => s.errors))}`);
    }

    console.log("LOAD_TEST_COMPLETE:", JSON.stringify(results, null, 2));
  } finally {
    if (exam) await prisma.exam.deleteMany({ where: { id: exam.id } }).catch(() => {});
    if (question) await prisma.question.deleteMany({ where: { id: question.id } }).catch(() => {});
    if (createdUsers.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUsers.map((u) => u.id) } } }).catch(() => {});
    }
    if (teacher) await prisma.user.deleteMany({ where: { id: teacher.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("LOAD TEST FAILED:", err);
  process.exit(1);
});
