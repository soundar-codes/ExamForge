import os from "node:os";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");
const Redis = require("../apps/web/node_modules/ioredis");

const BASE_URL = "http://localhost:3000";

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function runSingleStudentSession(studentEmail, pass, examId, questionId, correctOptId, idx) {
  const latencies = [];
  const errors = [];
  const xff = `10.0.1.${(idx % 250) + 1}`;

  async function timedFetch(url, opts) {
    const t0 = performance.now();
    try {
      const res = await fetch(url, opts);
      latencies.push(performance.now() - t0);
      return res;
    } catch (err) {
      latencies.push(performance.now() - t0);
      errors.push({ url, error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }

  const loginRes = await timedFetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": xff },
    body: JSON.stringify({ email: studentEmail, password: pass }),
  });
  if (!loginRes || !loginRes.ok) {
    errors.push({ stage: "login", status: loginRes?.status ?? 0 });
    return { ok: false, latencies, errors };
  }
  const cookie = loginRes.headers.get("set-cookie") || "";
  const headers = { "Content-Type": "application/json", cookie };

  const preRes = await timedFetch(`${BASE_URL}/api/student/exams/${examId}/precheck`, {
    method: "POST",
    headers,
    body: JSON.stringify({ latencyMs: 10, downloadMbps: 50, wsConnected: true, cameraOk: true, browserOk: true, passed: true }),
  });
  if (!preRes || !preRes.ok) {
    errors.push({ stage: "precheck", status: preRes?.status ?? 0 });
    return { ok: false, latencies, errors };
  }

  const startRes = await timedFetch(`${BASE_URL}/api/student/exams/${examId}/start`, {
    method: "POST",
    headers,
    body: JSON.stringify({}),
  });
  if (!startRes || !startRes.ok) {
    errors.push({ stage: "start", status: startRes?.status ?? 0 });
    return { ok: false, latencies, errors };
  }
  const startData = await startRes.json();
  const attemptId = startData.attempt.id;

  // 3 realistic autosaves (question view, answer select, revisit)
  for (let s = 0; s < 3; s++) {
    const saveRes = await timedFetch(`${BASE_URL}/api/student/attempts/${attemptId}/autosave`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        questionId,
        selectedOptionIds: s >= 1 ? [correctOptId] : [],
        visited: true,
        answered: s >= 1,
      }),
    });
    if (!saveRes || !saveRes.ok) {
      errors.push({ stage: `autosave-${s}`, status: saveRes?.status ?? 0 });
    }
  }

  const finRes = await timedFetch(`${BASE_URL}/api/student/attempts/${attemptId}/final-submit`, {
    method: "POST",
    headers,
    body: JSON.stringify({ reason: "MANUAL" }),
  });
  if (!finRes || !finRes.ok) {
    errors.push({ stage: "final-submit", status: finRes?.status ?? 0 });
    return { ok: false, latencies, errors };
  }
  const finData = await finRes.json();
  return {
    ok: errors.length === 0 && finData.attempt?.totalScore === 10,
    score: finData.attempt?.totalScore ?? null,
    latencies,
    errors,
  };
}

async function main() {
  const ts = Date.now();
  const pass = "TestPass#1234";
  const createdUserIds = [];
  const createdExamIds = [];
  const createdQuestionIds = [];
  const redis = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379");

  try {
    const hash = await bcrypt.hash(pass, 10);
    const teacherUser = await prisma.user.create({
      data: {
        email: `e2e_load_teacher_${ts}@kitcbe.com`,
        fullName: "Load Audit Teacher",
        passwordHash: hash,
        role: Role.TEACHER,
        mustChangePassword: false,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    createdUserIds.push(teacherUser.id);

    const students = [];
    for (let i = 0; i < 100; i++) {
      const su = await prisma.user.create({
        data: {
          email: `e2e_load_s${i}_${ts}@kitcbe.com`,
          fullName: `Load Student ${i}`,
          passwordHash: hash,
          role: Role.STUDENT,
          mustChangePassword: false,
          isActive: true,
          student: {
            create: {
              rollNumber: `LOAD${i}_${ts}`,
              department: "CSE",
              yearOfStudy: 3,
              rulesAcceptances: { create: { rulesVersion: "1.0" } },
            },
          },
        },
        include: { student: true },
      });
      createdUserIds.push(su.id);
      students.push(su);
    }

    const mcqQ = await prisma.question.create({
      data: {
        title: `Load Audit MCQ ${ts}`,
        statement: "5 + 5?",
        type: "MCQ_SINGLE",
        marks: 10,
        subject: "Math",
        createdBy: { connect: { id: teacherUser.teacher.id } },
        mcqOptions: {
          create: [
            { label: "10", isCorrect: true, position: 0 },
            { label: "11", isCorrect: false, position: 1 },
          ],
        },
      },
      include: { mcqOptions: true },
    });
    createdQuestionIds.push(mcqQ.id);
    const correctOptId = mcqQ.mcqOptions.find((o) => o.isCorrect).id;

    const tiers = [19, 50, 75, 100];
    const report = [];

    for (const count of tiers) {
      // Clear login rate-limit keys between tiers only to measure pure server throughput vs rate-limiter separately
      const now = Date.now();
      const exam = await prisma.exam.create({
        data: {
          title: `Load Tier ${count} Exam ${ts}`,
          examType: "MCQ",
          examMode: "MCQ_ONLY",
          status: "LIVE",
          startTime: new Date(now - 60_000),
          endTime: new Date(now + 600_000),
          durationMinutes: 10,
          proctoringConfig: { requireCamera: false, requireFullscreen: false, blockTabSwitch: false, lockOnBlur: false, maxFaces: 1 },
          isPractice: false,
          createdBy: { connect: { id: teacherUser.teacher.id } },
          examQuestions: { create: [{ questionId: mcqQ.id, position: 0, marks: 10 }] },
          examStudents: {
            create: students.slice(0, count).map((su, idx) => ({
              studentId: su.student.id,
              accessCode: `L${count}_${idx}_${ts}`,
            })),
          },
        },
      });
      createdExamIds.push(exam.id);

      const t0 = Date.now();
      const results = await Promise.all(
        students.slice(0, count).map((su, idx) =>
          runSingleStudentSession(su.email, pass, exam.id, mcqQ.id, correctOptId, idx)
        )
      );
      const wallMs = Date.now() - t0;

      const allLat = results.flatMap((r) => r.latencies).sort((a, b) => a - b);
      const avgMs = allLat.length ? Math.round(allLat.reduce((a, b) => a + b, 0) / allLat.length) : 0;
      const p95Ms = Math.round(percentile(allLat, 95));
      const p99Ms = Math.round(percentile(allLat, 99));
      const passedSessions = results.filter((r) => r.ok).length;
      const failedRequests = results.reduce((acc, r) => acc + r.errors.length, 0);
      const status429 = results.reduce(
        (acc, r) => acc + r.errors.filter((e) => e.status === 429).length,
        0
      );
      const status5xx = results.reduce(
        (acc, r) => acc + r.errors.filter((e) => e.status >= 500).length,
        0
      );

      const pgConnRows = await prisma.$queryRaw`
        SELECT count(*)::int AS cnt FROM pg_stat_activity WHERE datname = current_database()
      `;
      const pgConnections = pgConnRows?.[0]?.cnt ?? 0;
      const redisInfo = await redis.info("memory");
      const usedMemMatch = redisInfo.match(/used_memory_human:([^\r\n]+)/);
      const redisClientsInfo = await redis.info("clients");
      const clientsMatch = redisClientsInfo.match(/connected_clients:([^\r\n]+)/);

      const submittedCorrect = await prisma.attempt.count({
        where: { examId: exam.id, isLocked: true, totalScore: 10 },
      });

      const row = {
        concurrentStudents: count,
        wallMs,
        totalRequests: allLat.length,
        passedSessions,
        submittedCorrectInDb: submittedCorrect,
        failedRequests,
        http429Count: status429,
        http5xxCount: status5xx,
        avgMs,
        p95Ms,
        p99Ms,
        cpuLoad1m: Number(os.loadavg()[0].toFixed(2)),
        freeMemMb: Math.round(os.freemem() / 1024 / 1024),
        pgConnections,
        redisUsedMem: usedMemMatch ? usedMemMatch[1].trim() : "unknown",
        redisClients: clientsMatch ? Number(clientsMatch[1].trim()) : 0,
      };
      report.push(row);
      console.log(`[LOAD-TIER-${count}]`, JSON.stringify(row));
    }

    console.log("[LOAD-AUDIT-SUMMARY]", JSON.stringify(report, null, 2));
  } finally {
    await redis.quit().catch(() => {});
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
  console.error("LOAD AUDIT FAILED:", err);
  process.exit(1);
});
