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

  let createdExamId = null;
  const createdQIds = [];
  let jobId = null;

  try {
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

    await cdp.goto(`${BASE_URL}/teacher/exams`);
    await cdp.waitFor(`document.querySelector('[data-testid="open-platform-importer-btn"]')`);
    await cdp.eval(`document.querySelector('[data-testid="open-platform-importer-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="platform-urls-input"]')`);

    // Paste 10 LeetCode URLs + 1 invalid URL (11 lines)
    const urls = [
      "https://leetcode.com/problems/two-sum/",
      "https://leetcode.com/problems/palindrome-number/",
      "https://leetcode.com/problems/valid-parentheses/",
      "https://leetcode.com/problems/maximum-subarray/",
      "https://leetcode.com/problems/best-time-to-buy-and-sell-stock/",
      "https://leetcode.com/problems/contains-duplicate/",
      "https://leetcode.com/problems/single-number/",
      "https://leetcode.com/problems/plus-one/",
      "https://leetcode.com/problems/valid-anagram/",
      "https://leetcode.com/problems/binary-search/",
      "invalid-link-test",
    ].join("\n");

    await cdp.eval(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      const ta = document.querySelector('[data-testid="platform-urls-input"]');
      set.call(ta, ${JSON.stringify(urls)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.waitFor(`document.querySelector('[data-testid="detected-url-count"]').innerText.includes('11')`);
    await cdp.eval(`document.querySelector('[data-testid="fetch-platform-btn"]').click()`);

    // Wait for background worker to complete all 11
    await cdp.waitFor(`document.querySelector('[data-testid="bulk-import-stats"]')`, 15000);
    await cdp.waitFor(`document.querySelector('[data-testid="bulk-import-stats"]').innerText.includes('Successfully Imported\\n10')`, 40000);

    // Refresh browser page and verify batch progress persists!
    await cdp.send("Page.reload");
    await cdp.waitFor(`document.readyState === 'complete'`);
    await new Promise((r) => setTimeout(r, 700));
    await cdp.waitFor(`document.querySelector('[data-testid="open-platform-importer-btn"]')`);
    await cdp.eval(`document.querySelector('[data-testid="open-platform-importer-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="platform-importer-panel"]')`, 10000);
    await cdp.waitFor(`document.querySelector('[data-testid="bulk-import-stats"]').innerText.includes('Successfully Imported\\n10')`, 15000);

    // Create 1 Exam from the 10 approved questions
    await cdp.eval(`document.querySelector('[data-testid="platform-create-exam-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="platform-commit-msg"]')`, 20000);
    const msg = await cdp.eval(`document.querySelector('[data-testid="platform-commit-msg"]').innerText`);
    assert.ok(msg.includes("Created 1 exam with 10 question(s)"), `Unexpected message: ${msg}`);

    const ex = await prisma.exam.findFirst({
      where: { title: "Bulk Coding Platform Assessment" },
      orderBy: { createdAt: "desc" },
      include: { examQuestions: true },
    });
    assert.ok(ex);
    assert.equal(ex.examQuestions.length, 10);
    createdExamId = ex.id;
    createdQIds.push(...ex.examQuestions.map((eq) => eq.questionId));

    const latestJob = await prisma.platformImportJob.findFirst({ orderBy: { createdAt: "desc" } });
    jobId = latestJob?.id ?? null;

    console.log("PASS: Bulk 10+1 LeetCode import -> refresh persistence -> 1 Exam with 10 questions verified in Chrome!");
  } finally {
    cdp.close();
    await fetch(`${CDP_URL}/json/close/${target.id}`).catch(() => {});
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    if (createdQIds.length > 0) await prisma.question.deleteMany({ where: { id: { in: createdQIds } } }).catch(() => {});
    if (jobId) await prisma.platformImportJob.delete({ where: { id: jobId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("BULK PLATFORM CHROME FAILED:", err);
  process.exit(1);
});
