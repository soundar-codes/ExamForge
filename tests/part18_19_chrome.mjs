import assert from "node:assert/strict";
import { prisma } from "../packages/db/dist/index.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";
const CDP_URL = process.env.CDP_URL || "http://127.0.0.1:9222";

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
    return res.result?.value;
  }
  async goto(url) {
    await this.send("Page.navigate", { url });
    await this.waitFor(`document.readyState === 'complete'`, 15000);
    await new Promise((r) => setTimeout(r, 400));
  }
  async waitFor(predicateJs, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const ok = await this.eval(`Boolean(${predicateJs})`);
        if (ok) return true;
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timeout waiting for: ${predicateJs}`);
  }
  close() {
    this.ws.close();
  }
}

async function loginUi(cdp, email, password, destPart) {
  await cdp.goto(`${BASE_URL}/login`);
  await cdp.waitFor(`document.querySelector('input[type="email"]')`);
  await cdp.eval(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const e = document.querySelector('input[type="email"]');
    const p = document.querySelector('input[type="password"]');
    set.call(e, ${JSON.stringify(email)});
    e.dispatchEvent(new Event('input', { bubbles: true }));
    set.call(p, ${JSON.stringify(password)});
    p.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form button[type="submit"]').click();
  })()`);
  await cdp.waitFor(`location.pathname.includes(${JSON.stringify(destPart)})`, 15000);
}

async function main() {
  const target = await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
  const cdp = new CDPClient(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  let createdQId = null;
  let createdExamId = null;

  try {
    // Setup: Teacher creates 1 MCQ question + 1 live exam, enrolls student17
    await loginUi(cdp, "teacher1@exam.local", "Teacher@123", "/teacher");
    const qRes = await cdp.eval(`fetch('/api/teacher/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'MCQ_SINGLE',
        title: 'Part 18-19 Chrome MCQ',
        statement: '2 + 2 = ?',
        difficulty: 'Easy',
        subject: 'Math',
        topic: 'Basics',
        marks: 10,
        mcqOptions: [{ label: '3', isCorrect: false }, { label: '4', isCorrect: true }]
      })
    }).then(r => r.json())`);
    createdQId = qRes.question.id;

    const now = Date.now();
    const exRes = await cdp.eval(`fetch('/api/teacher/exams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Part 18-19 Chrome Exam',
        examType: 'Weekly Quiz',
        startTime: ${JSON.stringify(new Date(now - 60_000).toISOString())},
        endTime: ${JSON.stringify(new Date(now + 3600_000).toISOString())},
        durationMinutes: 30,
        status: 'LIVE',
        questions: [{ questionId: ${JSON.stringify(createdQId)}, position: 0, marks: 10 }]
      })
    }).then(r => r.json())`);
    createdExamId = exRes.exam.id;

    await cdp.eval(`fetch('/api/teacher/exams/${createdExamId}/students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: [{ email: 'student17@exam.local' }] })
    })`);

    // Teacher logout must still work
    await cdp.waitFor(`document.querySelector('[data-testid="logout-btn"]')`);
    await cdp.eval(`document.querySelector('[data-testid="logout-btn"]').click()`);
    await cdp.waitFor(`location.pathname.includes('/login')`);

    // Ensure test student17 has no stale active attempt from prior suites
    const stu17 = await prisma.student.findFirst({ where: { user: { email: "student17@exam.local" } }, select: { id: true } });
    if (stu17) {
      await prisma.attempt.updateMany({
        where: { studentId: stu17.id, isLocked: false },
        data: { isLocked: true, status: "SUBMITTED" },
      });
    }

    // 1. Student logs in -> sees Logout & sees "Start Exam"
    await loginUi(cdp, "student17@exam.local", "Student@123", "/student");
    await cdp.waitFor(`document.querySelector('[data-testid="logout-btn"]')`);
    await cdp.goto(`${BASE_URL}/student?tab=live`);
    await cdp.waitFor(`document.querySelector('[data-testid="start-exam-${createdExamId}"]')?.innerText.includes('Start Exam')`);

    // 2. Student starts exam -> Logout hidden on /take, server blocks POST /api/auth/logout (403)
    await cdp.goto(`${BASE_URL}/student/exam/${createdExamId}/take`);
    await cdp.waitFor(`document.body.innerText.includes('Part 18-19 Chrome MCQ')`, 20000);
    assert.equal(await cdp.eval(`Boolean(document.querySelector('[data-testid="logout-btn"]'))`), false, "Logout must be hidden on /take");
    const logoutStatus = await cdp.eval(`fetch('/api/auth/logout', { method: 'POST' }).then(r => r.status)`);
    assert.equal(logoutStatus, 403, "Server must block logout during active exam");

    // 3. Student navigates to /student during active attempt -> Logout STILL hidden & button says "Continue Exam"
    await cdp.goto(`${BASE_URL}/student?tab=live`);
    await cdp.waitFor(`document.querySelector('[data-testid="start-exam-${createdExamId}"]')?.innerText.includes('Continue Exam')`);
    assert.equal(await cdp.eval(`Boolean(document.querySelector('[data-testid="logout-btn"]'))`), false, "Logout must stay hidden in Student Portal while attempt is active");

    // Refresh during active exam -> still "Continue Exam" & Logout hidden
    await cdp.send("Page.reload");
    await cdp.waitFor(`document.querySelector('[data-testid="start-exam-${createdExamId}"]')?.innerText.includes('Continue Exam')`);
    assert.equal(await cdp.eval(`Boolean(document.querySelector('[data-testid="logout-btn"]'))`), false, "Logout must stay hidden after refresh during active exam");

    // 4. Return to /take and submit exam
    await cdp.goto(`${BASE_URL}/student/exam/${createdExamId}/take`);
    await cdp.waitFor(`document.body.innerText.includes('Final Submit')`, 20000);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Final Submit')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Confirm Final Submission')`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText === 'Submit Exam').click()`);
    await cdp.waitFor(`location.pathname === '/student'`, 15000);

    // 5. After completion -> Logout restored, Live Exams no longer shows Start Exam, Past Tests shows Completed (disabled) & Results Pending
    await cdp.waitFor(`document.querySelector('[data-testid="logout-btn"]')`, 10000);
    await cdp.goto(`${BASE_URL}/student?tab=past`);
    await cdp.waitFor(`document.body.innerText.includes('Part 18-19 Chrome Exam')`);
    assert.ok(await cdp.eval(`document.body.innerText.includes('Completed')`), "Completed status missing");
    assert.ok(await cdp.eval(`document.body.innerText.includes('Results Pending')`), "Results Pending missing");

    // Refresh & confirm Completed remains & cannot start another attempt
    await cdp.send("Page.reload");
    await cdp.waitFor(`document.body.innerText.includes('Part 18-19 Chrome Exam')`);
    const retryStart = await cdp.eval(`fetch('/api/student/exams/${createdExamId}/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.status)`);
    assert.equal(retryStart, 403, "Completed attempt must not allow starting again");

    // 6. Teacher reassigns exam -> Student sees original Completed in Past Tests AND new Reassigned with Start Exam in Live Exams!
    await cdp.eval(`document.querySelector('[data-testid="logout-btn"]').click()`);
    await cdp.waitFor(`location.pathname.includes('/login')`);
    await loginUi(cdp, "teacher1@exam.local", "Teacher@123", "/teacher");
    const reRes = await cdp.eval(`fetch('/api/teacher/exams/${createdExamId}/reassign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetType: 'ALL', reason: 'Chrome Part 19 retake' })
    }).then(r => r.status)`);
    assert.equal(reRes, 200);

    await cdp.eval(`document.querySelector('[data-testid="logout-btn"]').click()`);
    await cdp.waitFor(`location.pathname.includes('/login')`);
    await loginUi(cdp, "student17@exam.local", "Student@123", "/student");

    await cdp.goto(`${BASE_URL}/student?tab=live`);
    await cdp.waitFor(`document.querySelector('[data-testid="start-exam-${createdExamId}"]')?.innerText.includes('Start Exam')`);
    assert.ok(await cdp.eval(`document.body.innerText.includes('Reassigned')`), "Reassigned badge missing");

    await cdp.goto(`${BASE_URL}/student?tab=past`);
    await cdp.waitFor(`document.body.innerText.includes('Part 18-19 Chrome Exam') && document.body.innerText.includes('Completed')`);

    console.log("PASS: Part 18 (Logout hidden during active exam) & Part 19 (Start -> Continue -> Completed -> Reassigned separation) verified in Chrome!");
  } finally {
    cdp.close();
    await fetch(`${CDP_URL}/json/close/${target.id}`).catch(() => {});
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    if (createdQId) await prisma.question.delete({ where: { id: createdQId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("PART 18-19 CHROME FAILED:", err);
  process.exit(1);
});
