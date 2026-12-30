import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const argSec = process.argv.find((a) => a.startsWith("--duration-seconds="));
const argMin = process.argv.find((a) => a.startsWith("--duration-minutes="));
const DURATION_MS = argMin
  ? Number(argMin.split("=")[1]) * 60_000
  : argSec
  ? Number(argSec.split("=")[1]) * 1000
  : 20_000;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

async function runSustainedStudent(u, pass, examId, questionId, idx, endAtMs) {
  const latencies = [];
  const errors = [];
  const xff = `10.30.${Math.floor(idx / 250)}.${(idx % 250) + 1}`;

  async function hit(url, opts) {
    const t0 = performance.now();
    try {
      const r = await fetch(url, opts);
      latencies.push(performance.now() - t0);
      return r;
    } catch (e) {
      latencies.push(performance.now() - t0);
      errors.push(`${url}:${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  const loginRes = await hit(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": xff },
    body: JSON.stringify({ email: u.email, password: pass }),
  });
  if (!loginRes?.ok) { errors.push("login"); return { latencies, errors, submitted: false }; }
  const headers = { "Content-Type": "application/json", cookie: loginRes.headers.get("set-cookie") || "", "x-forwarded-for": xff };

  await hit(`${BASE_URL}/api/student/exams/${examId}/precheck`, {
    method: "POST",
    headers,
    body: JSON.stringify({ latencyMs: 10, downloadMbps: 50, wsConnected: true, cameraOk: true, browserOk: true, passed: true }),
  });
  const startRes = await hit(`${BASE_URL}/api/student/exams/${examId}/start`, { method: "POST", headers });
  if (!startRes?.ok) { errors.push("start"); return { latencies, errors, submitted: false }; }
  const attemptId = (await startRes.json()).attempt.id;

  // Sustained autosave + hint + proctoring loop until endAtMs
  let cycle = 0;
  while (Date.now() < endAtMs) {
    cycle++;
    const aRes = await hit(`${BASE_URL}/api/student/attempts/${attemptId}/autosave`, {
      method: "POST",
      headers,
      body: JSON.stringify({ questionId, language: "python", code: `def solve(): return ${cycle}` }),
    });
    if (!aRes?.ok) errors.push(`autosave:${aRes?.status ?? 0}`);

    if (cycle === 1) {
      const hRes = await hit(`${BASE_URL}/api/student/attempts/${attemptId}/hint-usage`, {
        method: "POST",
        headers,
        body: JSON.stringify({ questionId, hintLevel: 2 }),
      });
      if (!hRes?.ok) errors.push(`hint:${hRes?.status ?? 0}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  const idemKey = `endure-${examId}-${idx}`;
  const subRes = await hit(`${BASE_URL}/api/student/attempts/${attemptId}/submit-code`, {
    method: "POST",
    headers,
    body: JSON.stringify({ questionId, language: "python", code: "class Solution:\n    def solve(self): return 42", idempotencyKey: idemKey }),
  });
  const submitted = Boolean(subRes?.ok);
  if (!submitted) errors.push(`submit:${subRes?.status ?? 0}`);

  // Duplicate retry check
  const dupRes = await hit(`${BASE_URL}/api/student/attempts/${attemptId}/submit-code`, {
    method: "POST",
    headers,
    body: JSON.stringify({ questionId, language: "python", code: "class Solution:\n    def solve(self): return 42", idempotencyKey: idemKey }),
  });
  if (!dupRes?.ok) errors.push(`dup:${dupRes?.status ?? 0}`);

  return { latencies, errors, submitted };
}

async function main() {
  const STUDENTS = 75;
  const tag = `ef3-endure-${Date.now()}`;
  const pass = "Endure#2026";
  const hash = await bcrypt.hash(pass, 6);
  let teacher, question, exam;
  const users = [];

  try {
    teacher = await prisma.user.create({
      data: {
        email: `${tag}-t@kit.edu`,
        passwordHash: hash,
        fullName: "Endurance Teacher",
        role: Role.TEACHER,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    for (let i = 0; i < STUDENTS; i++) {
      users.push(
        await prisma.user.create({
          data: {
            email: `${tag}-s${i}@kit.edu`,
            passwordHash: hash,
            fullName: `Endure Student ${i + 1}`,
            role: Role.STUDENT,
            isActive: true,
            student: {
              create: {
                rollNumber: `${tag}-R${i + 1}`,
                department: "CSE",
                yearOfStudy: 3,
                section: i < 38 ? "A" : "B",
                rulesAcceptances: { create: { rulesVersion: "1.0" } },
              },
            },
          },
          include: { student: true },
        })
      );
    }
    question = await prisma.question.create({
      data: {
        title: `${tag} Endurance Q`,
        type: "CODING",
        difficulty: "Easy",
        subject: "DSA",
        topic: "Arrays",
        statement: "Solve problem.",
        marks: 10,
        createdBy: { connect: { id: teacher.teacher.id } },
        testCases: { create: [{ input: "1", expectedOutput: "1", isSample: true, isHidden: false, position: 0 }] },
      },
    });
    const now = new Date();
    exam = await prisma.exam.create({
      data: {
        title: `${tag} Endurance Exam`,
        examType: "CODING_ONLY",
        durationMinutes: 120,
        totalMarks: 10,
        status: "LIVE",
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 7_200_000),
        createdBy: { connect: { id: teacher.teacher.id } },
        examQuestions: { create: [{ questionId: question.id, position: 0, marks: 10 }] },
        examStudents: { create: users.map((u, idx) => ({ studentId: u.student.id, accessCode: `${tag}-AC-${idx}` })) },
      },
    });

    const t0 = performance.now();
    const endAt = Date.now() + DURATION_MS;
    const out = await Promise.all(users.map((u, idx) => runSustainedStudent(u, pass, exam.id, question.id, idx, endAt)));
    const elapsedSec = Math.round(((performance.now() - t0) / 1000) * 100) / 100;

    const allLat = out.flatMap((o) => o.latencies).sort((a, b) => a - b);
    const totalErrors = out.reduce((s, o) => s + o.errors.length, 0);
    const dbSubs = await prisma.codeSubmission.count({ where: { questionId: question.id } });

    const report = {
      students: STUDENTS,
      configuredDurationMs: DURATION_MS,
      elapsedSec,
      totalRequests: allLat.length,
      throughputRps: Math.round((allLat.length / Math.max(0.01, elapsedSec)) * 100) / 100,
      medianMs: percentile(allLat, 50),
      p95Ms: percentile(allLat, 95),
      p99Ms: percentile(allLat, 99),
      errorCount: totalErrors,
      dbSubmissions: dbSubs,
      lostSubmissions: STUDENTS - dbSubs,
    };
    console.log("ENDURANCE_REPORT:", JSON.stringify(report, null, 2));
    assert.equal(report.lostSubmissions, 0);
    assert.equal(report.errorCount, 0);
  } finally {
    if (exam) await prisma.exam.deleteMany({ where: { id: exam.id } }).catch(() => {});
    if (question) await prisma.question.deleteMany({ where: { id: question.id } }).catch(() => {});
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } }).catch(() => {});
    if (teacher) await prisma.user.deleteMany({ where: { id: teacher.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("ENDURANCE_FAILED:", e);
  process.exit(1);
});
