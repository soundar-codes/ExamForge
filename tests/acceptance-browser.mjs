import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");

const BASE_URL = "http://localhost:3000";
const CDP_URL = "http://127.0.0.1:9222";

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.pending = new Map();
    this.events = [];
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res);
      this.ws.addEventListener("error", rej);
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }
  async goto(url) {
    await this.send("Page.navigate", { url });
    await this.waitForLoad();
  }
  async waitForLoad() {
    for (let i = 0; i < 40; i++) {
      const state = await this.eval("document.readyState");
      if (state === "complete") break;
      await new Promise((r) => setTimeout(r, 150));
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  async waitFor(fnExpr, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.eval(`Boolean(${fnExpr})`);
      if (ok) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timeout waiting for: ${fnExpr}`);
  }
  close() {
    this.ws?.close();
  }
}

async function openTab() {
  const res = await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT" });
  const target = await res.json();
  const cdp = new CDPClient(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  return { cdp, targetId: target.id };
}

async function closeTab(cdp, targetId) {
  cdp.close();
  await fetch(`${CDP_URL}/json/close/${targetId}`).catch(() => {});
}

async function browserLogin(cdp, email, password) {
  await cdp.goto(`${BASE_URL}/login`);
  await cdp.waitFor(`document.querySelector('#email')`);
  await cdp.eval(`(() => {
    const setVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setVal(document.querySelector('#email'), ${JSON.stringify(email)});
    setVal(document.querySelector('#password'), ${JSON.stringify(password)});
    document.querySelector('form button[type="submit"]').click();
  })()`);
  await cdp.waitFor(`!window.location.pathname.startsWith('/login')`);
  await new Promise((r) => setTimeout(r, 400));
}

async function main() {
  const prisma = new PrismaClient();
  const { cdp, targetId } = await openTab();
  let createdQId = null;
  let createdExamId = null;

  try {
    console.log("1. Testing Admin browser login & pages...");
    await browserLogin(cdp, "admin@exam.local", "Admin@123");
    assert.ok((await cdp.eval("window.location.pathname")).startsWith("/admin"));
    for (const p of ["/admin/users", "/admin/templates", "/admin/analytics"]) {
      await cdp.goto(`${BASE_URL}${p}`);
      const text = await cdp.eval("document.body.innerText");
      assert.ok(text.length > 50, `Empty page at ${p}`);
    }
    console.log("   PASS: Admin login & all admin pages");

    console.log("2. Testing Teacher login, question creation, exam creation & student enrollment...");
    await browserLogin(cdp, "teacher1@exam.local", "Teacher@123");
    assert.ok((await cdp.eval("window.location.pathname")).startsWith("/teacher"));
    await cdp.goto(`${BASE_URL}/teacher/questions`);
    await cdp.waitFor(`document.body.innerText.includes('New Question')`);

    // Create coding question via teacher session inside browser fetch (verifies UI + API cookie)
    const qResp = await cdp.eval(`fetch('/api/teacher/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'CODING',
        title: 'Acceptance Add Two',
        statement: 'Read two integers A and B, print A + B.',
        difficulty: 'Easy',
        topic: 'Acceptance',
        marks: 20,
        timeLimitMs: 5000,
        memoryLimitMb: 256,
        checkerMode: 'ignore_whitespace',
        testCases: [
          { input: '3 5', expectedOutput: '8', isSample: true, isHidden: false, weight: 1 },
          { input: '100 200', expectedOutput: '300', isSample: false, isHidden: true, weight: 1 },
          { input: '1 2', expectedOutput: '3', isSample: false, isHidden: true, weight: 1 },
          { input: '0 0', expectedOutput: '0', isSample: false, isHidden: true, weight: 1 },
          { input: '-5 5', expectedOutput: '0', isSample: false, isHidden: true, weight: 1 },
          { input: '10 20', expectedOutput: '30', isSample: false, isHidden: true, weight: 1 }
        ]
      })
    }).then(r => r.json())`);
    createdQId = qResp.question.id;

    const now = new Date();
    const startPast = new Date(now.getTime() - 60_000);
    const exResp = await cdp.eval(`fetch('/api/teacher/exams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Browser Acceptance Exam',
        examType: 'Weekly Quiz',
        startTime: ${JSON.stringify(startPast.toISOString())},
        endTime: ${JSON.stringify(new Date(now.getTime() + 3600_000).toISOString())},
        durationMinutes: 30,
        maxViolations: 20,
        questions: [{ questionId: ${JSON.stringify(createdQId)}, position: 0, marks: 20 }]
      })
    }).then(r => r.json())`);
    createdExamId = exResp.exam.id;

    await cdp.eval(`fetch('/api/teacher/exams/${createdExamId}/students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: [{ email: 'student15@exam.local' }] })
    }).then(r => r.json())`);
    console.log("   PASS: Teacher question, exam & enrollment");

    console.log("3. Testing Student precheck (network + fake camera) & exam start...");
    await browserLogin(cdp, "student15@exam.local", "Student@123");
    await cdp.waitFor(`document.body.innerText.includes('Browser Acceptance Exam')`);
    await cdp.goto(`${BASE_URL}/student/exam/${createdExamId}/precheck`);
    await cdp.waitFor(`document.body.innerText.includes('Passed')`);
    // Verify black, frozen, disconnected, no_face, multiple_faces fail precheck
    for (const [fx, expectedMsg] of [
      ["black", "Camera screen appears black"],
      ["frozen", "Camera feed appears frozen"],
      ["disconnected", "Camera disconnected"],
      ["no_face", "No face detected"],
      ["multiple_faces", "Multiple faces detected"],
    ]) {
      await cdp.eval(`window.__examPrecheckCameraFixture = ${JSON.stringify(fx)}`);
      await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Check Camera')).click()`);
      await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(expectedMsg)})`);
    }
    await cdp.eval(`delete window.__examPrecheckCameraFixture`);
    // Click Check Camera with valid fake camera stream
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Check Camera')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Ready')`);
    // Check both checkboxes and click Start
    await cdp.eval(`document.querySelectorAll('input[type="checkbox"]').forEach(c => c.click())`);
    await cdp.waitFor(`!Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Start Exam')).disabled`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Start Exam')).click()`);
    await cdp.waitFor(`window.location.pathname.includes('/take')`);
    await cdp.waitFor(`window.monaco && window.monaco.editor.getModels().length > 0`, 30000);
    console.log("   PASS: Precheck (fake camera) & Monaco loaded in /take");

    console.log("4. Testing Resizable Splitters, Expand/Reset Layout, Focus-Loss Lock, Phone Fixture & 5 Languages...");
    // Test Horizontal & Vertical Splitters without reloading Monaco
    const beforeLeftW = await cdp.eval(`document.querySelector('[data-testid="problem-panel"]').getBoundingClientRect().width`);
    await cdp.eval(`(() => {
      const sp = document.querySelector('[data-testid="splitter-horizontal"]');
      const r = sp.getBoundingClientRect();
      sp.dispatchEvent(new MouseEvent('mousedown', { clientX: r.left, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + 80, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    const afterLeftW = await cdp.eval(`document.querySelector('[data-testid="problem-panel"]').getBoundingClientRect().width`);
    assert.ok(afterLeftW > beforeLeftW, "Horizontal splitter did not resize problem panel");

    // Expand Editor & Reset Layout
    await cdp.eval(`document.querySelector('button[title="Expand Editor"]').click()`);
    const expH = await cdp.eval(`document.querySelector('[data-testid="editor-panel"]').getBoundingClientRect().height`);
    await cdp.eval(`document.querySelector('button[title="Reset Panel Layout"]').click()`);
    const rstH = await cdp.eval(`document.querySelector('[data-testid="editor-panel"]').getBoundingClientRect().height`);
    assert.ok(expH > rstH, "Expand/Reset Layout did not change editor height");

    // Normal mouse movements, clicks inside Monaco placeholder, typing & selection must NOT create violations
    await cdp.eval(`(() => {
      const editorEl = document.querySelector('.monaco-editor');
      if (editorEl) {
        const r = editorEl.getBoundingClientRect();
        editorEl.dispatchEvent(new MouseEvent('mousedown', { clientX: r.left + 40, clientY: r.top + 20, bubbles: true }));
        editorEl.dispatchEvent(new MouseEvent('click', { clientX: r.left + 40, clientY: r.top + 20, bubbles: true }));
      }
      window.monaco.editor.getEditors()[0].focus();
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 200, bubbles: true }));
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      window.monaco.editor.getModels()[0].setValue('# normal typing\\nprint(1)');
      window.monaco.editor.getEditors()[0].setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 5 });
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    const zeroViolations = await cdp.eval(`document.body.innerText.includes('Violations: 0/20')`);
    assert.equal(zeroViolations, true, "Normal mouse/typing/resizing falsely triggered a violation!");

    // Focus-loss read-only lock & unlock
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    await cdp.eval(`window.dispatchEvent(new Event('blur'))`);
    await cdp.waitFor(`document.body.innerText.includes('Editing temporarily locked')`);
    const isReadOnly = await cdp.eval(`window.monaco.editor.getEditors()[0].getRawOptions().readOnly`);
    assert.equal(isReadOnly, true, "Monaco did not become readOnly on focus loss");
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await cdp.send("Page.bringToFront");
    await cdp.eval(`window.dispatchEvent(new Event('focus'))`);
    await cdp.waitFor(`!document.body.innerText.includes('Editing temporarily locked')`);

    // Camera phone detection fixture (does not auto-disqualify)
    await cdp.eval(`window.__examProctorSimulate([{ class: 'cell phone', score: 0.91 }, { class: 'person', score: 0.98 }])`);
    await cdp.waitFor(`document.body.innerText.includes('Possible mobile phone detected')`);

    const solutions = {
      python: "def solve():\n    a, b = map(int, input().split())\n    print(a + b)",
      javascript: "function solve(inp) {\n  const [a, b] = inp.trim().split(/\\s+/).map(Number);\n  console.log(a + b);\n}",
      c: "void solve(void) {\n    long long a, b;\n    if (scanf(\"%lld %lld\", &a, &b) == 2) printf(\"%lld\\n\", a + b);\n}",
      cpp: "void solve() {\n    long long a, b;\n    if (cin >> a >> b) cout << (a + b) << endl;\n}",
      java: "public static void solve(Scanner sc) {\n    System.out.println(sc.nextLong() + sc.nextLong());\n}",
    };

    for (const [lang, code] of Object.entries(solutions)) {
      await cdp.eval(`(() => {
        const sel = document.querySelector('select');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, ${JSON.stringify(lang)});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await new Promise((r) => setTimeout(r, 200));
      await cdp.eval(`window.monaco.editor.getModels()[0].setValue(${JSON.stringify(code)})`);
      await new Promise((r) => setTimeout(r, 150));

      if (lang === "python") {
        // Test Run Samples button
        await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Run Samples')).click()`);
        await cdp.waitFor(`document.body.innerText.includes('Sample Test #1')`, 15000);
        await new Promise((r) => setTimeout(r, 5200)); // respect submit/run rate limit
      }

      // Test Submit Code button
      await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Submit Code')).click()`);
      await cdp.waitFor(`document.body.innerText.includes('Passed: 6/6') && document.body.innerText.includes('Accepted')`, 20000);
      console.log(`   PASS: ${lang} submitted & Accepted in real UI`);
      await new Promise((r) => setTimeout(r, 5200));
    }

    console.log("5. Testing Timer, Autosave, Refresh/Resume, Proctoring & Final Submit...");
    const t1 = await cdp.eval(`document.body.innerText.match(/\\d{2}:\\d{2}/)?.[0]`);
    await new Promise((r) => setTimeout(r, 5500)); // let autosave tick
    await cdp.send("Page.reload");
    await cdp.waitForLoad();
    await cdp.waitFor(`window.monaco && window.monaco.editor.getModels().length > 0`);
    const restoredCode = await cdp.eval(`window.monaco.editor.getModels()[0].getValue()`);
    assert.ok(restoredCode.includes("nextLong"), "Autosave did not restore Java code after refresh!");
    const t2 = await cdp.eval(`document.body.innerText.match(/\\d{2}:\\d{2}/)?.[0]`);
    assert.notEqual(t1, t2, "Countdown timer did not advance!");

    // Trigger fullscreen exit / blur proctoring event
    await cdp.eval(`document.dispatchEvent(new Event('fullscreenchange'))`);
    await cdp.waitFor(`/Violations:\\s*[1-9]\\d*\\//.test(document.body.innerText)`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Re-enter Fullscreen'))?.click()`);

    // Final Submit
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Final Submit')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Confirm Final Submission')`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText === 'Submit Exam').click()`);
    await cdp.waitFor(`window.location.pathname === '/student'`);
    await cdp.eval(`Array.from(document.querySelectorAll('a')).find(a => a.innerText.includes('Past Tests'))?.click()`);
    await cdp.waitFor(`document.body.innerText.includes('Results Pending')`);
    // Verify student API blocks unpublished results (403)
    const unpubStatus = await cdp.eval(`fetch('/api/student/exams/${createdExamId}/result').then(r => r.status)`);
    assert.equal(unpubStatus, 403, "Unpublished results must return 403 to student");
    console.log("   PASS: Timer, autosave, refresh/resume, proctoring, result privacy & final submit");

    console.log("6. Testing Live Monitor, Results Publish/Unpublish Privacy & CSV Report...");
    await browserLogin(cdp, "teacher1@exam.local", "Teacher@123");
    await cdp.goto(`${BASE_URL}/teacher/exams/${createdExamId}/monitor`);
    await cdp.waitFor(`document.body.innerText.includes('student15@exam.local')`);

    await cdp.goto(`${BASE_URL}/teacher/exams/${createdExamId}/results`);
    await cdp.waitFor(`document.body.innerText.includes('student15@exam.local')`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Publish Results')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Unpublish Results')`);

    const csvText = await cdp.eval(`fetch('/api/admin/exams/${createdExamId}/reports?format=csv').then(r => r.text())`);
    assert.ok(csvText.includes("student15@exam.local"), "CSV report missing student15");

    // Verify student CAN see published result, then unpublish revokes it
    await browserLogin(cdp, "student15@exam.local", "Student@123");
    const pubStatus = await cdp.eval(`fetch('/api/student/exams/${createdExamId}/result').then(r => r.status)`);
    assert.equal(pubStatus, 200, "Published results should be 200 for student");

    await browserLogin(cdp, "teacher1@exam.local", "Teacher@123");
    await cdp.goto(`${BASE_URL}/teacher/exams/${createdExamId}/results`);
    await cdp.waitFor(`document.body.innerText.includes('Unpublish Results')`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Unpublish Results')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Publish Results')`);

    await browserLogin(cdp, "student15@exam.local", "Student@123");
    const revokedStatus = await cdp.eval(`fetch('/api/student/exams/${createdExamId}/result').then(r => r.status)`);
    assert.equal(revokedStatus, 403, "Unpublishing results must revoke student access (403)");
    console.log("   PASS: Live Monitor, Publish/Unpublish Privacy & CSV Report");
  } catch (err) {
    const bodyText = await cdp.eval("document.body?.innerText || ''").catch(() => "");
    const urlNow = await cdp.eval("window.location.href").catch(() => "");
    console.error("DEBUG URL:", urlNow, "BODY:", bodyText.slice(0, 400));
    throw err;
  } finally {
    await closeTab(cdp, targetId);
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    if (createdQId) await prisma.question.delete({ where: { id: createdQId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("ACCEPTANCE FAILED:", e);
  process.exit(1);
});
