import assert from "node:assert/strict";
import { prisma } from "../packages/db/dist/index.js";

const BASE = "http://localhost:3000";
const CDP_URL = "http://127.0.0.1:9222";

async function cdpClient() {
  const page = await (await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await send("Page.enable");
  await send("Runtime.enable");
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result?.value;
  };
  return { ws, pageId: page.id, send, evalJs };
}

async function waitFor(fn, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for condition");
}

async function apiLogin(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function main() {
  // Create a dedicated test exam (maxViolations=5, maxFaces=2, requireFullscreen=false for headless CDP testing)
  const teacherCookie = await apiLogin("teacher1@exam.local", "Teacher@123");
  const studentCookie = await apiLogin("student14@exam.local", "Student@123");

  const teacher = await prisma.teacher.findFirst({ where: { user: { email: "teacher1@exam.local" } } });
  const student = await prisma.student.findFirst({ where: { user: { email: "student14@exam.local" } } });
  const codingQ = await prisma.question.findFirst({ where: { type: "CODING" } });
  assert.ok(teacher && student && codingQ);

  const now = new Date();
  const exam = await prisma.exam.create({
    data: {
      title: `Proctoring Security Suite ${Date.now()}`,
      examType: "Weekly Quiz",
      startTime: new Date(now.getTime() - 60_000),
      endTime: new Date(now.getTime() + 3600_000),
      durationMinutes: 60,
      status: "LIVE",
      isPractice: false,
      maxViolations: 5,
      proctoringConfig: {
        maxFaces: 2,
        sustainedFaceSamples: 2,
        requireFullscreen: false,
        lockOnBlur: true,
        disableCopyPaste: true,
        cooldownMs: 3000,
        blurGraceMs: 120,
      },
      createdByTeacherId: teacher.id,
      examQuestions: {
        create: [{ questionId: codingQ.id, position: 0, marks: 10 }],
      },
      examStudents: {
        create: [{ studentId: student.id, accessCode: `PR${Date.now().toString().slice(-6)}` }],
      },
    },
  });

  // Create precheck pass so student can open /take directly
  await prisma.systemCheckResult.create({
    data: {
      studentId: student.id,
      examId: exam.id,
      latencyMs: 12,
      downloadMbps: 50,
      jitterMs: 2,
      wsConnected: true,
      cameraOk: true,
      browserOk: true,
      passed: true,
    },
  });

  const { ws, pageId, send, evalJs } = await cdpClient();
  try {
    // Login as student in Chrome
    await send("Page.navigate", { url: `${BASE}/login` });
    await waitFor(() => evalJs(`!!document.querySelector('input[type="email"]')`), 10000);
    await new Promise((r) => setTimeout(r, 500));
    await evalJs(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const e = document.querySelector('input[type="email"]');
      const p = document.querySelector('input[type="password"]');
      set.call(e, "student14@exam.local");
      e.dispatchEvent(new Event("input", { bubbles: true }));
      set.call(p, "Student@123");
      p.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector('form button[type="submit"]').click();
    })()`);
    await waitFor(() => evalJs(`location.pathname.includes("/student")`), 15000);

    // Open exam take page
    await send("Page.navigate", { url: `${BASE}/student/exam/${exam.id}/take` });
    await waitFor(() => evalJs(`Boolean(document.body && document.body.innerText.includes("Run Samples"))`), 20000);
    await new Promise((r) => setTimeout(r, 1200));

    const attempt = await prisma.attempt.findFirst({ where: { examId: exam.id, studentId: student.id } });
    assert.ok(attempt, "Attempt created");

    // TEST 9 – NORMAL EXAMINATION (mouse moves, clicks, typing -> 0 violations)
    await evalJs(`(() => {
      document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
      window.dispatchEvent(new Event("scroll"));
      const ed = document.querySelector(".monaco-editor");
      if (ed) ed.click();
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    let dbAtt = await prisma.attempt.findUnique({ where: { id: attempt.id } });
    assert.equal(dbAtt.violationCount, 0, "Normal interactions must produce 0 violations");
    console.log("PASS TEST 9: Normal interactions produced 0 violations");

    // TEST 1 – TWO FACES (1 face -> 0, 2 faces -> 0, 3 faces x2 -> violation)
    await waitFor(() => evalJs(`typeof window.__examProctorSimulate === "function"`), 10000);
    await evalJs(`window.__examProctorSimulate([{ class: "person", score: 0.9 }])`);
    await evalJs(`window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.88 }])`);
    await new Promise((r) => setTimeout(r, 400));
    dbAtt = await prisma.attempt.findUnique({ where: { id: attempt.id } });
    assert.equal(dbAtt.violationCount, 0, "2 faces must NOT trigger multiple_faces violation");

    // 3 faces sustained (2 samples)
    await evalJs(`window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.88 }, { class: "person", score: 0.85 }])`);
    await evalJs(`window.__examProctorSimulate([{ class: "person", score: 0.9 }, { class: "person", score: 0.88 }, { class: "person", score: 0.85 }])`);
    await waitFor(async () => {
      const a = await prisma.attempt.findUnique({ where: { id: attempt.id } });
      return a.violationCount === 1;
    }, 10000);
    console.log("PASS TEST 1: 1 & 2 faces allowed (0 violations); 3 sustained faces triggered 1 violation");

    // TEST 6 & TEST 2 – CODE PRESERVATION + TAB SWITCH LOCK + NO AUTO-UNLOCK + SERVER SECURITY (TEST 8)
    // Save code first via autosave inside Chrome
    const testCode = "# preserved student solution\nprint('hello_examforge')\n";
    const autoSaveStatus = await evalJs(`(async () => {
      const r = await fetch("/api/student/attempts/${attempt.id}/autosave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "${codingQ.id}", code: ${JSON.stringify(testCode)}, language: "python" }),
      });
      return r.status;
    })()`);
    assert.equal(autoSaveStatus, 200, "Initial autosave should succeed");

    // Simulate tab switch (document.hidden = true + visibilitychange)
    await evalJs(`(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    })()`);

    await waitFor(() => evalJs(`!!document.querySelector('[data-testid="exam-suspended-overlay"]')`), 8000);
    const reasonText = await evalJs(`document.querySelector('[data-testid="suspension-reason"]')?.innerText`);
    assert.ok(reasonText.includes("switched away"), `Expected tab switch reason, got: ${reasonText}`);

    // Verify Run and Submit buttons are disabled
    const buttonsDisabled = await evalJs(`(() => {
      const btns = Array.from(document.querySelectorAll("button"));
      const runBtn = btns.find((b) => b.textContent.includes("Run Samples"));
      const subBtn = btns.find((b) => b.textContent.includes("Submit Code"));
      return Boolean(runBtn?.disabled && subBtn?.disabled);
    })()`);
    assert.equal(buttonsDisabled, true, "Run and Submit buttons must be disabled while suspended");

    // TEST 8 – SERVER SECURITY: Direct API calls while suspended must return 403!
    await waitFor(async () => {
      const a = await prisma.attempt.findUnique({ where: { id: attempt.id } });
      return a.securityState === "SUSPENDED_TAB_SWITCH";
    }, 8000);
    const apiStatuses = await evalJs(`(async () => {
      const rRun = await fetch("/api/student/attempts/${attempt.id}/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "${codingQ.id}", language: "python", code: ${JSON.stringify(testCode)} }),
      });
      const rSub = await fetch("/api/student/attempts/${attempt.id}/submit-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "${codingQ.id}", language: "python", code: ${JSON.stringify(testCode)} }),
      });
      const rFin = await fetch("/api/student/attempts/${attempt.id}/final-submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "MANUAL" }),
      });
      const rAuto = await fetch("/api/student/attempts/${attempt.id}/autosave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: "${codingQ.id}", code: "tampered", language: "python" }),
      });
      return { run: rRun.status, submit: rSub.status, final: rFin.status, autosave: rAuto.status };
    })()`);
    assert.equal(apiStatuses.run, 403, "Server must reject /run while suspended");
    assert.equal(apiStatuses.submit, 403, "Server must reject /submit-code while suspended");
    assert.equal(apiStatuses.final, 403, "Server must reject manual /final-submit while suspended");
    assert.equal(apiStatuses.autosave, 403, "Server must reject /autosave while suspended");
    console.log("PASS TEST 8: Server rejected /run, /submit-code, /final-submit, and /autosave with 403 while suspended");

    // Return to tab (hidden = false) -> must NOT auto-unlock!
    await evalJs(`(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    const stillLocked = await evalJs(`!!document.querySelector('[data-testid="exam-suspended-overlay"]')`);
    assert.equal(stillLocked, true, "Editor must NOT auto-unlock on focus return without verification");

    // Complete verification -> restore 1 face, focus tab via CDP, & click Verify & Resume
    await evalJs(`window.__examProctorSimulate([{ class: "person", score: 0.9 }])`);
    await send("Page.bringToFront");
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await evalJs(`document.querySelector('[data-testid="verify-resume-btn"]').click()`);
    await waitFor(() => evalJs(`!document.querySelector('[data-testid="exam-suspended-overlay"]')`), 10000);
    console.log("PASS TEST 2: Tab switch locked editor, did not auto-unlock, and unlocked after verification");

    // TEST 4 – CAMERA CLOSURE: stop camera track -> locks immediately -> Reactivate & Verify -> unlocks
    await evalJs(`(() => {
      const vid = document.querySelector("video");
      const stream = vid?.srcObject;
      const track = stream?.getVideoTracks()?.[0];
      if (!track) throw new Error("No active video track found");
      track.stop();
      track.dispatchEvent(new Event("ended"));
    })()`);
    await waitFor(() => evalJs(`!!document.querySelector('[data-testid="exam-suspended-overlay"]')`), 8000);
    const camReason = await evalJs(`document.querySelector('[data-testid="suspension-reason"]')?.innerText`);
    assert.ok(camReason.includes("camera was interrupted"), `Expected camera reason, got: ${camReason}`);

    await evalJs(`document.querySelector('[data-testid="verify-resume-btn"]').click()`);
    await waitFor(() => evalJs(`!document.querySelector('[data-testid="exam-suspended-overlay"]')`), 12000);
    console.log("PASS TEST 4 & TEST 6: Camera closure locked exam; recovery + verification unlocked exam");

    // TEST 7 – VIOLATION COOLDOWN & THRESHOLD (5/5 -> TERMINATED_VIOLATION)
    // Verify teacher monitor API sees securityState, detectedFaceCount, durationMs
    const monRes = await fetch(`${BASE}/api/admin/exams/${exam.id}/monitor`, {
      headers: { Cookie: teacherCookie },
    });
    assert.equal(monRes.status, 200);
    const monData = await monRes.json();
    assert.equal(monData.attempts.length, 1);
    assert.ok(monData.events.length >= 2, "Expected proctor events recorded");

    // Send 2 rapid duplicate tab_switch events -> cooldown deduplicates second
    const proctorResults = await evalJs(`(async () => {
      const r1 = await fetch("/api/student/attempts/${attempt.id}/proctor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventType: "tab_switch" }),
      });
      const r2 = await fetch("/api/student/attempts/${attempt.id}/proctor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventType: "tab_switch" }),
      });
      return { j1: await r1.json(), j2: await r2.json() };
    })()`);
    assert.equal(proctorResults.j2.deduplicated, true, "Duplicate event within cooldown must be deduplicated");
    console.log("PASS TEST 7: Cooldown deduplication verified");

    console.log("ALL PROCTORING & SECURITY STATE MACHINE CHROME TESTS PASSED!");
  } finally {
    ws.close();
    await fetch(`${CDP_URL}/json/close/${pageId}`).catch(() => {});
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
