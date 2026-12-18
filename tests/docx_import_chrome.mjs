import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { prisma } from "../packages/db/dist/index.js";

const require = createRequire(import.meta.url);
const { Document, Packer, Paragraph, TextRun } = require("../apps/web/node_modules/docx");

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
  const uniqueTitle = `Single DOCX Coding ${Date.now()}`;
  const docText = `Title: ${uniqueTitle}
Type: CODING
Subject: Algorithms
Topic: Math
Difficulty: Easy
Marks: 10

Description:
Read two integers and print their product.

Sample Test Cases:
Input:
2 3
Expected Output:
6

Hidden Test Cases:
Input:
10 20
Expected Output:
200
Input:
-5 4
Expected Output:
-20
Input:
0 9
Expected Output:
0
Input:
7 8
Expected Output:
56
Input:
11 12
Expected Output:
132`;

  const doc = new Document({
    sections: [{ children: docText.split("\n").map((l) => new Paragraph({ children: [new TextRun(l)] })) }],
  });
  const buf = await Packer.toBuffer(doc);
  const tmpDocx = path.join("/tmp", `single-coding-${Date.now()}.docx`);
  await fs.writeFile(tmpDocx, buf);

  const target = await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
  const cdp = new CDPClient(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("DOM.enable");

  let createdQId = null;
  try {
    // 1. Login Teacher and open Question Bank -> Import Questions (?action=import)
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

    await cdp.goto(`${BASE_URL}/teacher/questions?action=import`);
    await cdp.waitFor(`document.querySelector('[data-testid="question-import-file"]')`);

    // 2. Select DOCX file
    const rootDoc = await cdp.send("DOM.getDocument", { depth: -1 });
    const fileInp = await cdp.send("DOM.querySelector", {
      nodeId: rootDoc.root.nodeId,
      selector: '[data-testid="question-import-file"]',
    });
    await cdp.send("DOM.setFileInputFiles", { nodeId: fileInp.nodeId, files: [tmpDocx] });

    // 3. Verify filename/size/type & Process File button appear, click Process File
    await cdp.waitFor(`document.querySelector('[data-testid="selected-file-info"]')`);
    await cdp.waitFor(`document.querySelector('[data-testid="process-file-btn"]')`);
    await cdp.waitFor(`document.body.innerText.includes('Total questions detected: 1')`, 15000);
    await cdp.eval(`document.querySelector('[data-testid="process-file-btn"]').click()`);
    await cdp.waitFor(`document.body.innerText.includes('Total questions detected: 1')`, 15000);

    // 4. Verify sample & hidden test count shown separately in preview
    const pageText = await cdp.eval(`document.body.innerText`);
    assert.ok(pageText.includes("Samples: 1"), "Sample count missing");
    assert.ok(pageText.includes("Hidden (teacher-only): 5"), "Hidden count missing");

    // 5. Click Import Approved Questions (once processing finishes)
    await cdp.waitFor(`!document.querySelector('[data-testid="import-approved-btn"]').disabled`, 15000);
    await cdp.eval(`document.querySelector('[data-testid="import-approved-btn"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="import-summary"]')`, 15000);
    const sumText = await cdp.eval(`document.querySelector('[data-testid="import-summary"]').innerText`);
    assert.ok(sumText.includes("Created: 1"), `Expected Created: 1, got: ${sumText}`);

    // 6. Refresh and verify exactly 1 question in Question Bank (no duplicate)
    await cdp.send("Page.reload");
    await cdp.waitFor(`document.body.innerText.includes(${JSON.stringify(uniqueTitle)})`, 15000);

    const dbQs = await prisma.question.findMany({
      where: { title: uniqueTitle },
      include: { testCases: true },
    });
    assert.equal(dbQs.length, 1, "Expected exactly 1 question in DB (no duplicates)");
    createdQId = dbQs[0].id;
    assert.equal(dbQs[0].testCases.filter((t) => t.isSample).length, 1);
    assert.equal(dbQs[0].testCases.filter((t) => t.isHidden).length, 5);

    console.log("PASS: Single coding DOCX import -> Process File -> Preview (1 sample, 5 hidden) -> Import Approved Questions -> Persisted without duplicates!");
  } finally {
    cdp.close();
    await fetch(`${CDP_URL}/json/close/${target.id}`).catch(() => {});
    await fs.unlink(tmpDocx).catch(() => {});
    if (createdQId) await prisma.question.delete({ where: { id: createdQId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("DOCX IMPORT CHROME FAILED:", err);
  process.exit(1);
});
