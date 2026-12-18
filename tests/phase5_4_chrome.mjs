import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const JSZip = require("../apps/web/node_modules/jszip");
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

async function openTab() {
  const target = await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
  const cdp = new CDPClient(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");
  return { target, cdp };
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

async function create20QuestionZipFile(filePath) {
  const zip = new JSZip();
  const qManifest = [];
  for (let i = 1; i <= 20; i++) {
    const qId = `Q${String(i).padStart(3, "0")}`;
    qManifest.push({ id: qId, file: `questions/${qId}.json`, order: i });
    zip.file(
      `questions/${qId}.json`,
      JSON.stringify({
        title: `P54 Chrome ZIP Q${i}`,
        type: "CODING",
        subject: "CS",
        topic: "Basics",
        difficulty: "Easy",
        marks: 10,
        statement: `Print sum of two numbers (Q${i}).`,
        testCases: [
          { input: "2 3", expectedOutput: "5", isSample: true, isHidden: false },
          { input: "10 20", expectedOutput: "30", isSample: false, isHidden: true },
          { input: "1 1", expectedOutput: "2", isSample: false, isHidden: true },
          { input: "4 5", expectedOutput: "9", isSample: false, isHidden: true },
          { input: "0 0", expectedOutput: "0", isSample: false, isHidden: true },
          { input: "9 1", expectedOutput: "10", isSample: false, isHidden: true },
        ],
      })
    );
  }
  zip.file(
    "manifest.json",
    JSON.stringify({
      exam: { title: "P54 Chrome 20-Q ZIP Exam", subject: "CS", durationMinutes: 60 },
      questions: qManifest,
    })
  );
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  await fs.writeFile(filePath, buf);
}

async function main() {
  const tmpZip = path.join("/tmp", `p54-exam-20-${Date.now()}.zip`);
  await create20QuestionZipFile(tmpZip);

  const createdExamIds = [];
  const createdQIds = [];
  let { target, cdp } = await openTab();

  try {
    // TEST A: Theme Persistence (Dark -> Refresh -> Navigate -> Logout/Login -> Close & Reopen Tab -> Light)
    console.log("Test A: Verifying Dark & Light theme persistence in Chrome...");
    await loginUi(cdp, "student19@exam.local", "Student@123", "/student");
    await cdp.waitFor(`document.querySelector('[data-testid="theme-dark"]')`);
    await cdp.eval(`document.querySelector('[data-testid="theme-dark"]').click()`);
    await cdp.waitFor(`document.documentElement.classList.contains('dark') === true`);

    await cdp.send("Page.reload");
    await cdp.waitFor(`document.readyState === 'complete'`);
    assert.equal(await cdp.eval(`document.documentElement.classList.contains('dark')`), true, "Dark mode lost after refresh");

    await cdp.goto(`${BASE_URL}/student?tab=live`);
    assert.equal(await cdp.eval(`document.documentElement.classList.contains('dark')`), true, "Dark mode lost after navigation");

    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Logout')).click()`);
    await cdp.waitFor(`location.pathname.includes('/login')`);
    await loginUi(cdp, "student19@exam.local", "Student@123", "/student");
    assert.equal(await cdp.eval(`document.documentElement.classList.contains('dark')`), true, "Dark mode lost after logout/login");

    // Close tab and open a brand new tab (simulates closing & reopening browser window)
    cdp.close();
    await fetch(`${CDP_URL}/json/close/${target.id}`).catch(() => {});
    ({ target, cdp } = await openTab());
    await cdp.goto(`${BASE_URL}/student`);
    assert.equal(await cdp.eval(`document.documentElement.classList.contains('dark')`), true, "Dark mode lost after reopening tab");

    // Switch back to Light and verify
    await cdp.eval(`document.querySelector('[data-testid="theme-light"]').click()`);
    await cdp.waitFor(`document.documentElement.classList.contains('dark') === false`);
    await cdp.send("Page.reload");
    await cdp.waitFor(`document.readyState === 'complete'`);
    assert.equal(await cdp.eval(`document.documentElement.classList.contains('dark')`), false, "Light mode lost after refresh");
    console.log("   PASS: Dark & Light theme persisted across refresh, navigation, logout/login, and new tab!");

    // TEST F (Student check): Verify AI Assistant is NOT visible to students
    const stuHasAssistant = await cdp.eval(`Boolean(document.querySelector('[data-testid="assistant-fab"]'))`);
    assert.equal(stuHasAssistant, false, "Student must not see Exam Platform Assistant");

    // Logout student, Login Teacher
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Logout')).click()`);
    await cdp.waitFor(`location.pathname.includes('/login')`);
    await loginUi(cdp, "teacher1@exam.local", "Teacher@123", "/teacher");

    // TEST F (Teacher check): Open Exam Platform Assistant & ask about ZIP
    console.log("Test F: Verifying Exam Platform Assistant for Teacher...");
    await cdp.waitFor(`document.querySelector('[data-testid="assistant-fab"]')`);
    await cdp.eval(`document.querySelector('[data-testid="assistant-fab"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="assistant-drawer"]')`);
    await cdp.eval(`Array.from(document.querySelectorAll('[data-testid="assistant-drawer"] button')).find(b => b.innerText.includes('ZIP')).click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="assistant-drawer"]').innerText.includes('Upload Test ZIP')`, 10000);
    console.log("   PASS: Exam Platform Assistant visible to Teacher, hidden from Student!");

    // TEST D: 20-Question ZIP Upload -> 1 Exam
    console.log("Test D: Verifying 20-Question ZIP upload creates 1 exam in Chrome...");
    await cdp.goto(`${BASE_URL}/teacher/exams`);
    await cdp.waitFor(`document.querySelector('[data-testid="open-zip-importer-btn"]')`);
    await cdp.eval(`document.querySelector('[data-testid="open-zip-importer-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="zip-file-input"]')`);

    const doc = await cdp.send("DOM.getDocument", { depth: -1 });
    const inp = await cdp.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: '[data-testid="zip-file-input"]' });
    await cdp.send("DOM.setFileInputFiles", { nodeId: inp.nodeId, files: [tmpZip] });

    await cdp.waitFor(`document.body.innerText.includes('Detected 20 questions')`, 15000);
    await cdp.eval(`document.querySelector('[data-testid="zip-create-test-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="zip-commit-summary"]')`, 20000);
    const sumText = await cdp.eval(`document.querySelector('[data-testid="zip-commit-summary"]').innerText`);
    assert.ok(sumText.includes("20") && sumText.includes("Exams created: 1"), `Unexpected ZIP summary: ${sumText}`);

    await cdp.send("Page.reload");
    await cdp.waitFor(`document.body.innerText.includes('P54 Chrome 20-Q ZIP Exam')`, 15000);
    assert.ok(await cdp.eval(`document.body.innerText.includes('20 Qs')`), "20 Qs badge missing after refresh");

    const zipExam = await prisma.exam.findFirst({ where: { title: "P54 Chrome 20-Q ZIP Exam" }, orderBy: { createdAt: "desc" } });
    if (zipExam) {
      createdExamIds.push(zipExam.id);
      const eqs = await prisma.examQuestion.findMany({ where: { examId: zipExam.id }, select: { questionId: true } });
      createdQIds.push(...eqs.map((x) => x.questionId));
    }
    console.log("   PASS: 20-Question ZIP created 1 exam with 20 questions and persisted across refresh!");

    // TEST G: Automatic Scheduled Exam Activation WITHOUT Page Refresh
    console.log("Test G: Verifying Automatic Scheduled Exam Activation without refresh...");
    const startAt = new Date(Date.now() + 7000);
    const endAt = new Date(Date.now() + 3600_000);
    const schedExRes = await cdp.eval(`fetch('/api/teacher/exams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'P54 Auto-Activate Exam',
        examType: 'Weekly Quiz',
        startTime: ${JSON.stringify(startAt.toISOString())},
        endTime: ${JSON.stringify(endAt.toISOString())},
        durationMinutes: 30,
        status: 'SCHEDULED',
        questions: [{ questionId: ${JSON.stringify(createdQIds[0])}, position: 0, marks: 10 }]
      })
    }).then(r => r.json())`);
    const autoExamId = schedExRes.exam.id;
    createdExamIds.push(autoExamId);

    await cdp.eval(`fetch('/api/teacher/exams/${autoExamId}/students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: [{ email: 'student19@exam.local' }] })
    })`);

    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Logout')).click()`);
    await cdp.waitFor(`location.pathname.includes('/login')`);
    await loginUi(cdp, "student19@exam.local", "Student@123", "/student");

    await cdp.goto(`${BASE_URL}/student?tab=upcoming`);
    await cdp.waitFor(`document.body.innerText.includes('P54 Auto-Activate Exam')`, 10000);

    // Wait for automatic activation WITHOUT refreshing page!
    await cdp.waitFor(`document.querySelector('[data-testid="exam-available-banner"]')`, 18000);
    await cdp.eval(`Array.from(document.querySelectorAll('a')).find(a => a.innerText.includes('Live Exams')).click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="start-exam-${autoExamId}"]')`, 10000);
    console.log("   PASS: Scheduled exam automatically moved to Live Exams & enabled Start Exam without refresh!");
  } finally {
    cdp.close();
    await fetch(`${CDP_URL}/json/close/${target.id}`).catch(() => {});
    await fs.unlink(tmpZip).catch(() => {});
    if (createdExamIds.length > 0) {
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } }).catch(() => {});
    }
    if (createdQIds.length > 0) {
      await prisma.question.deleteMany({ where: { id: { in: createdQIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("PHASE 5.4 CHROME FAILED:", err);
  process.exit(1);
});
