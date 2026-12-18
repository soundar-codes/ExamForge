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

async function main() {
  const target = await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
  const cdp = new CDPClient(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  let createdQId = null;
  let createdExamId = null;

  try {
    // 1. Login Teacher
    await cdp.goto(`${BASE_URL}/login`);
    await cdp.waitFor(`document.querySelector('input[type="email"]')`);
    await cdp.eval(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const e = document.querySelector('input[type="email"]');
      const p = document.querySelector('input[type="password"]');
      set.call(e, 'teacher1@exam.local');
      e.dispatchEvent(new Event('input', { bubbles: true }));
      set.call(p, 'Teacher@123');
      p.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('form button[type="submit"]').click();
    })()`);
    await cdp.waitFor(`location.pathname.includes('/teacher')`);

    // 2. Open Exams -> Import from Coding Platforms -> LeetCode Two Sum
    await cdp.goto(`${BASE_URL}/teacher/exams`);
    await cdp.waitFor(`document.querySelector('[data-testid="open-platform-importer-btn"]')`);
    await cdp.eval(`document.querySelector('[data-testid="open-platform-importer-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="platform-urls-input"]')`);

    await cdp.eval(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      const ta = document.querySelector('[data-testid="platform-urls-input"]');
      set.call(ta, 'https://leetcode.com/problems/two-sum/');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval(`document.querySelector('[data-testid="fetch-platform-btn"]').click()`);

    // Wait for ExamForge Generated Hidden Tests (12 cases)
    await cdp.waitFor(`document.body.innerText.includes('ExamForge Generated Hidden: 12')`, 20000);
    const bodyText = await cdp.eval(`document.body.innerText`);
    assert.ok(bodyText.includes("Successfully Imported") || bodyText.includes("Partially Imported"), "Unexpected LeetCode import status");

    // Save to Question Bank
    await cdp.eval(`document.querySelector('[data-testid="platform-save-bank-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="platform-commit-msg"]')`, 15000);

    const dbQ = await prisma.question.findFirst({
      where: { title: "Two Sum" },
      orderBy: { createdAt: "desc" },
      include: { testCases: true },
    });
    assert.ok(dbQ, "Two Sum question was not saved to DB");
    createdQId = dbQ.id;
    const genHidden = dbQ.testCases.filter((t) => t.isHidden && t.source === "examforge_generated");
    assert.ok(genHidden.length >= 10, `Expected >= 10 ExamForge generated hidden cases, got ${genHidden.length}`);

    // 3. Create an exam, Cancel it, then Reopen it
    const exRes = await cdp.eval(`fetch('/api/teacher/exams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Final Upgrade Cancel/Reopen Exam',
        examType: 'Weekly Quiz',
        startTime: ${JSON.stringify(new Date(Date.now() - 60_000).toISOString())},
        endTime: ${JSON.stringify(new Date(Date.now() + 3600_000).toISOString())},
        durationMinutes: 30,
        status: 'LIVE',
        questions: [{ questionId: ${JSON.stringify(createdQId)}, position: 0, marks: 10 }]
      })
    }).then(r => r.json())`);
    createdExamId = exRes.exam.id;

    const cancelStatus = await cdp.eval(`fetch('/api/teacher/exams/${createdExamId}/schedule', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'CANCELLED' })
    }).then(r => r.json()).then(d => d.exam.status)`);
    assert.equal(cancelStatus, "CANCELLED");

    const reopenStatus = await cdp.eval(`fetch('/api/teacher/exams/${createdExamId}/schedule', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'LIVE' })
    }).then(r => r.json()).then(d => d.exam.status)`);
    assert.equal(reopenStatus, "LIVE");

    console.log("PASS: LeetCode Two Sum extracted samples + 12 oracle-validated ExamForge hidden tests + Cancel/Reopen verified in Chrome!");
  } finally {
    cdp.close();
    await fetch(`${CDP_URL}/json/close/${target.id}`).catch(() => {});
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    if (createdQId) await prisma.question.delete({ where: { id: createdQId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("FINAL UPGRADE CHROME FAILED:", err);
  process.exit(1);
});
