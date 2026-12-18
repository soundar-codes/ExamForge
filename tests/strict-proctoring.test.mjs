import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");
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
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

test("Strict Proctoring Policy: 4/5 stays live, warnings don't count, 5/5 terminates atomically, blocks writes/resume, alerts teacher & audited override", async () => {
  const prisma = new PrismaClient();
  const teacherCookie = await login("teacher1@exam.local", "Teacher@123");
  const studentCookie = await login("student18@exam.local", "Student@123");

  const q = await prisma.question.findFirst({ where: { type: "CODING", deletedAt: null } });
  assert.ok(q);

  const now = new Date();
  const exRes = await fetch(`${BASE_URL}/api/teacher/exams`, {
    method: "POST",
    headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Strict 5/5 Policy Exam",
      examType: "Weekly Quiz",
      startTime: new Date(now.getTime() - 60_000).toISOString(),
      endTime: new Date(now.getTime() + 3600_000).toISOString(),
      durationMinutes: 30,
      maxViolations: 5,
      questions: [{ questionId: q.id, position: 0, marks: 10 }],
    }),
  });
  assert.equal(exRes.status, 201);
  const { exam } = await exRes.json();

  let monitorSocket;
  try {
    await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/students`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ students: [{ email: "student18@exam.local" }] }),
    });

    const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(startRes.status, 200);
    const { attempt } = await startRes.json();

    // Connect teacher monitor socket
    monitorSocket = io(RT_URL, { extraHeaders: { Cookie: teacherCookie } });
    await new Promise((res) => monitorSocket.on("connect", res));
    monitorSocket.emit("exam:join", { examId: exam.id });

    const terminatedPromise = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Teacher did not receive student:terminated")), 5000);
      monitorSocket.on("student:terminated", (data) => {
        clearTimeout(t);
        resolve(data);
      });
    });

    // Technical warnings (network_disconnect, face_not_found, low-confidence phone) must NOT increment violationCount
    for (const [evType, meta] of [
      ["network_disconnect", {}],
      ["face_not_found", {}],
      ["phone_detected", { confidence: 0.4 }],
    ]) {
      const wRes = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
        method: "POST",
        headers: { Cookie: studentCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ eventType: evType, metadata: meta }),
      });
      const wd = await wRes.json();
      assert.equal(wd.confirmedViolation, false);
      assert.equal(wd.violationCount, 0);
      assert.equal(wd.terminated, false);
    }

    // 4 distinct confirmed violations -> 4/5 (must NOT terminate)
    for (const eventType of ["tab_switch", "focus_loss", "fullscreen_exit", "copy_paste"]) {
      const vRes = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
        method: "POST",
        headers: { Cookie: studentCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ eventType }),
      });
      const vd = await vRes.json();
      assert.equal(vd.confirmedViolation, true);
      assert.equal(vd.terminated, false);
    }

    // Duplicate event within 3s cooldown must be deduplicated and stay at 4/5
    const dupRes = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ eventType: "tab_switch" }),
    });
    const dupData = await dupRes.json();
    assert.equal(dupData.deduplicated, true);
    assert.equal(dupData.violationCount, 4);
    assert.equal(dupData.terminated, false);

    // Concurrent burst at 4/5: only 1 should trigger 5/5 termination atomically
    const [b1, b2] = await Promise.all([
      fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
        method: "POST",
        headers: { Cookie: studentCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ eventType: "multiple_faces" }),
      }),
      fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
        method: "POST",
        headers: { Cookie: studentCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ eventType: "devtools_attempt" }),
      }),
    ]);
    const bd1 = await b1.json();
    const bd2 = await b2.json();
    assert.equal(bd1.violationCount, 5);
    assert.equal(bd2.violationCount, 5);
    assert.ok(bd1.terminated || bd2.terminated);

    // Teacher receives student:terminated alert
    const termAlert = await terminatedPromise;
    assert.equal(termAlert.attemptId, attempt.id);
    monitorSocket.disconnect();

    // Post-termination: autosave, run, submit-code, and refresh/resume (/start) all rejected (409)
    const saveAfter = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/autosave`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: q.id, code: "blocked" }),
    });
    assert.equal(saveAfter.status, 409);

    const runAfter = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/run`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: q.id, language: "python", code: "print(1)" }),
    });
    assert.equal(runAfter.status, 409);

    const subAfter = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/submit-code`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: q.id, language: "python", code: "print(1)" }),
    });
    assert.equal(subAfter.status, 409);

    // Final-submit must NOT overwrite TERMINATED_VIOLATION
    const finAfter = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/final-submit`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "MANUAL" }),
    });
    const finData = await finAfter.json();
    assert.equal(finData.attempt.status, "TERMINATED_VIOLATION");

    // Refresh/resume rejected with 409 TERMINATED_VIOLATION
    const resumeAfter = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(resumeAfter.status, 409);
    const resumeData = await resumeAfter.json();
    assert.equal(resumeData.status, "TERMINATED_VIOLATION");

    // Audited Override Termination by Teacher
    const ovRes = await fetch(`${BASE_URL}/api/admin/proctor/action`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "OVERRIDE_TERMINATION",
        examId: exam.id,
        attemptId: attempt.id,
        reason: "Verified hardware glitch by proctor",
        extraMinutes: 5,
      }),
    });
    assert.equal(ovRes.status, 200);

    const afterOv = await prisma.attempt.findUnique({ where: { id: attempt.id } });
    assert.equal(afterOv.isLocked, false);
    assert.equal(afterOv.status, "IN_PROGRESS");

    const auditEntry = await prisma.auditLog.findFirst({
      where: { entityId: attempt.id, action: "PROCTOR_OVERRIDE_TERMINATION" },
    });
    assert.ok(auditEntry, "Override termination audit log missing");
  } finally {
    if (typeof monitorSocket !== "undefined") monitorSocket.disconnect();
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.$disconnect();
  }
});
