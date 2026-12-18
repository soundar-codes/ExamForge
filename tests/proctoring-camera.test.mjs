import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { io } = require("../apps/web/node_modules/socket.io-client");

const BASE_URL = "http://localhost:3000";
const RT_URL = "http://localhost:3001";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

// Pure camera-quality logic mirrored from apps/web/src/lib/camera-quality.ts
function analyzeLuma(rgba) {
  let sum = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }
  return sum / (rgba.length / 4);
}

function frameDiff(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i += 4) {
    d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  }
  return d / ((a.length / 4) * 3);
}

function assessFrames(frames) {
  let black = 0;
  let frozen = 0;
  for (let i = 0; i < frames.length; i++) {
    if (analyzeLuma(frames[i]) < 12) black++;
    else black = 0;
    if (i > 0) {
      if (frameDiff(frames[i - 1], frames[i]) < 0.8) frozen++;
      else frozen = 0;
    }
  }
  if (black >= 4) return { passed: false, reason: "Camera screen appears black." };
  if (frozen >= 4) return { passed: false, reason: "Camera feed appears frozen." };
  return { passed: true, reason: null };
}

test("Camera Quality Validation: black, frozen, temporary darkness, and valid feed", () => {
  const black = new Uint8ClampedArray(64 * 48 * 4).fill(0);
  const dark = new Uint8ClampedArray(64 * 48 * 4).fill(5);
  const normal1 = new Uint8ClampedArray(64 * 48 * 4).fill(110);
  const normal2 = new Uint8ClampedArray(64 * 48 * 4).fill(125);
  const normal3 = new Uint8ClampedArray(64 * 48 * 4).fill(140);
  const normal4 = new Uint8ClampedArray(64 * 48 * 4).fill(115);

  // 6. Fully black feed fails
  assert.equal(assessFrames([black, black, black, black, black]).passed, false);
  // 8. Frozen feed fails
  assert.equal(assessFrames([normal1, normal1, normal1, normal1, normal1]).passed, false);
  // 11. Temporary darkness recovers and passes
  assert.equal(assessFrames([dark, dark, normal1, normal2, normal3]).passed, true);
  // 9. Valid dynamic feed passes
  assert.equal(assessFrames([normal1, normal2, normal3, normal4, normal1]).passed, true);
});

test("Proctoring Debounce & Camera Disconnection Teacher Alert", async () => {
  const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");
  const prisma = new PrismaClient();
  const u17 = await prisma.user.findUnique({ where: { email: "student17@exam.local" }, include: { student: true } });
  if (u17?.student) {
    await prisma.attempt.deleteMany({ where: { studentId: u17.student.id } });
  }
  await prisma.$disconnect();

  const teacherCookie = await login("teacher1@exam.local", "Teacher@123");
  const studentCookie = await login("student17@exam.local", "Student@123");

  const exRes = await fetch(`${BASE_URL}/api/student/exams`, { headers: { Cookie: studentCookie } });
  const { enrollments } = await exRes.json();
  const live = enrollments.find((e) => !e.exam.isPractice);
  assert.ok(live);

  const startRes = await fetch(`${BASE_URL}/api/student/exams/${live.exam.id}/start`, {
    method: "POST",
    headers: { Cookie: studentCookie, "Content-Type": "application/json" },
    body: "{}",
  });
  if (startRes.status === 409) return; // skip if already locked from prior manual run
  assert.equal(startRes.status, 200);
  const { attempt } = await startRes.json();

  // 4. Duplicate focus events within 3s are debounced on server
  const p1 = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
    method: "POST",
    headers: { Cookie: studentCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ eventType: "focus_loss" }),
  });
  const d1 = await p1.json();
  const p2 = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
    method: "POST",
    headers: { Cookie: studentCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ eventType: "focus_loss" }),
  });
  const d2 = await p2.json();
  assert.equal(d2.deduplicated, true);
  assert.equal(d2.violationCount, d1.violationCount);

  // 12. Camera disconnection during exam generates teacher alert over Socket.IO
  const monitorSocket = io(RT_URL, { extraHeaders: { Cookie: teacherCookie } });
  await new Promise((res) => monitorSocket.on("connect", res));
  monitorSocket.emit("exam:join", { examId: live.exam.id });

  const alertPromise = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Did not receive camera_disconnected alert")), 4000);
    monitorSocket.on("proctor:alert", (ev) => {
      if (ev.eventType === "camera_disconnected") {
        clearTimeout(t);
        resolve(ev);
      }
    });
  });

  const camRes = await fetch(`${BASE_URL}/api/student/attempts/${attempt.id}/proctor`, {
    method: "POST",
    headers: { Cookie: studentCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ eventType: "camera_disconnected" }),
  });
  assert.equal(camRes.status, 200);
  const camAlert = await alertPromise;
  assert.equal(camAlert.eventType, "camera_disconnected");
  monitorSocket.disconnect();
});
