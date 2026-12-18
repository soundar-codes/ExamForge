import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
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
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
    return res.result?.value;
  }
  async goto(url) {
    await this.send("Page.navigate", { url });
    for (let i = 0; i < 40; i++) {
      if ((await this.eval("document.readyState")) === "complete") break;
      await new Promise((r) => setTimeout(r, 150));
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  async waitFor(fnExpr, timeoutMs = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await this.eval(`Boolean(${fnExpr})`)) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timeout waiting for: ${fnExpr}`);
  }
  close() {
    this.ws?.close();
  }
}

async function login(cdp, email, password) {
  await cdp.goto(`${BASE_URL}/login`);
  await cdp.waitFor(`document.querySelector('#email')`);
  await cdp.eval(`(() => {
    const setVal = (el, val) => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, val);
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
  const res = await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT" });
  const target = await res.json();
  const cdp = new CDPClient(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("DOM.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  const tmpDocx = path.join(os.tmpdir(), "p52-12-questions.docx");
  let createdExamId = null;

  try {
    console.log("1. Teacher logs in, opens Question Bank, uploads 12-question DOCX in real Chrome...");
    await login(cdp, "teacher1@exam.local", "Teacher@123");
    const docxBase64 = await cdp.eval(`fetch('/api/teacher/questions/template?format=example12').then(r=>r.arrayBuffer()).then(b=>btoa(String.fromCharCode(...new Uint8Array(b))))`);
    await fs.writeFile(tmpDocx, Buffer.from(docxBase64, "base64"));

    await cdp.goto(`${BASE_URL}/teacher/questions`);
    await cdp.waitFor(`document.body.innerText.includes('Import Questions from File')`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Import Questions from File')).click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="question-import-file"]')`);

    const doc = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: '[data-testid="question-import-file"]' });
    await cdp.send("DOM.setFileInputFiles", { nodeId, files: [tmpDocx] });

    await cdp.waitFor(`document.body.innerText.includes('Total questions detected: 12')`, 15000);
    // Edit #1 title
    await cdp.eval(`(() => {
      const inp = document.querySelector('input[value*="Coding Problem 1"]');
      if (inp) {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(inp, 'Edited Chrome Import Q1');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);

    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Approve All Valid')).click()`);
    await cdp.eval(`document.querySelector('[data-testid="import-approved-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="import-summary"]')?.innerText.includes('Created: 12')`, 15000);

    // Refresh Question Bank & confirm all 12 remain
    await cdp.send("Page.reload");
    await cdp.waitFor(`document.body.innerText.includes('Edited Chrome Import Q1')`, 15000);
    console.log("   PASS: 12-question DOCX uploaded, edited, created, and persisted across refresh!");

    console.log("2. Testing Student exam with imported Coding + SQL questions & Black-Screen Refresh Persistence...");
    const codingQ = await prisma.question.findFirst({ where: { title: "Edited Chrome Import Q1", deletedAt: null } });
    const sqlQ = await prisma.question.findFirst({ where: { title: { startsWith: "SQL Query 5" }, deletedAt: null } });
    assert.ok(codingQ && sqlQ);

    const exRes = await cdp.eval(`fetch('/api/teacher/exams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'P52 Chrome Coding+SQL Exam',
        examType: 'Weekly Quiz',
        startTime: ${JSON.stringify(new Date(Date.now() - 60_000).toISOString())},
        endTime: ${JSON.stringify(new Date(Date.now() + 3600_000).toISOString())},
        durationMinutes: 30,
        questions: [
          { questionId: ${JSON.stringify(codingQ.id)}, position: 0, marks: 10 },
          { questionId: ${JSON.stringify(sqlQ.id)}, position: 1, marks: 5 }
        ]
      })
    }).then(r => r.json())`);
    createdExamId = exRes.exam.id;

    await cdp.eval(`fetch('/api/teacher/exams/${createdExamId}/students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: [{ email: 'student20@exam.local' }] })
    })`);

    await login(cdp, "student20@exam.local", "Student@123");
    await cdp.goto(`${BASE_URL}/student/exam/${createdExamId}/take`);
    await cdp.waitFor(`window.monaco && window.monaco.editor.getModels().length > 0`, 30000);

    // Submit Coding Q
    await cdp.eval(`window.monaco.editor.getModels()[0].setValue("def solve():\\n    a,b=map(int,input().split())\\n    print(a+b)")`);
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Submit Code')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Accepted')`, 20000);

    // Switch to SQL Q2 and submit SQL
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText === '2').click()`);
    await cdp.waitFor(`document.body.innerText.toLowerCase().includes('schema (postgresql)')`);
    await cdp.eval(`window.monaco.editor.getModels()[0].setValue("SELECT name FROM students WHERE marks > 75;")`);
    await new Promise((r) => setTimeout(r, 5200));
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Submit Code')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Passed: 1/1')`, 20000);

    // Simulate CAMERA_INVALID (black screen) on server, refresh page, confirm Camera Validation Required persists!
    const att = await prisma.attempt.findFirst({ where: { examId: createdExamId } });
    await cdp.eval(`fetch('/api/student/attempts/${att.id}/camera-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cameraState: 'CAMERA_INVALID', reason: 'Camera screen appears black.' })
    })`);
    await cdp.send("Page.reload");
    await cdp.waitFor(`document.body.innerText.includes('Camera Validation Required')`, 15000);
    await cdp.waitFor(`window.monaco && window.monaco.editor && window.monaco.editor.getEditors().length > 0`, 15000);
    const isReadOnly = await cdp.eval(`window.monaco.editor.getEditors()[0].getRawOptions().readOnly`);
    assert.equal(isReadOnly, true, "Editor must remain locked after refresh when camera is CAMERA_INVALID");
    console.log("   PASS: Coding + SQL submission and Black-Screen Refresh Persistence verified in Chrome!");
  } finally {
    cdp.close();
    await fetch(`${CDP_URL}/json/close/${target.id}`).catch(() => {});
    await fs.unlink(tmpDocx).catch(() => {});
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    await prisma.question.deleteMany({
      where: {
        OR: [
          { title: "Edited Chrome Import Q1" },
          { title: { startsWith: "Coding Problem " } },
          { title: { startsWith: "SQL Query " } },
          { title: { startsWith: "Python Basics MCQ " } },
        ],
      },
    }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("PHASE 5.2 CHROME FAILED:", e);
  process.exit(1);
});
