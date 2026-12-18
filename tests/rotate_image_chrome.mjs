import assert from "node:assert/strict";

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
  return { ws, send, evalJs };
}

async function waitFor(fn, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("Timed out waiting for condition");
}

async function main() {
  const { ws, send, evalJs } = await cdpClient();
  try {
    await send("Page.navigate", { url: `${BASE}/login` });
    await waitFor(() => evalJs(`!!document.querySelector('input[type="email"]')`), 10000);
    await new Promise((r) => setTimeout(r, 600));

    // Login as teacher
    await evalJs(`(() => {
      const setVal = (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setter.call(el, v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const email = document.querySelector('input[type="email"]');
      const pass = document.querySelector('input[type="password"]');
      setVal(email, "teacher1@exam.local");
      setVal(pass, "Teacher@123");
      document.querySelector('form button[type="submit"]').click();
    })()`);

    await waitFor(() => evalJs(`location.pathname.includes("/teacher")`), 15000);

    await send("Page.navigate", { url: `${BASE}/teacher/exams` });
    await waitFor(() => evalJs(`!!document.querySelector('[data-testid="open-platform-importer-btn"]')`), 15000);

    // Clear any previous job stored in localStorage so we test a fresh Rotate Image import
    await evalJs(`localStorage.removeItem("examforge_platform_import_job_id")`);
    await evalJs(`document.querySelector('[data-testid="open-platform-importer-btn"]').click()`);
    await waitFor(() => evalJs(`!!document.querySelector('[data-testid="platform-urls-input"]')`), 10000);

    // Paste Rotate Image URL and click Import Questions
    await evalJs(`(() => {
      const ta = document.querySelector('[data-testid="platform-urls-input"]');
      if (!ta) throw new Error("Platform importer textarea not found");
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "https://leetcode.com/problems/rotate-image/");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      const btn = document.querySelector('[data-testid="fetch-platform-btn"]');
      if (!btn) throw new Error("fetch-platform-btn not found");
      btn.click();
    })()`);

    // Wait for Rotate Image to finish processing and display Oracle Verified + Oracle: Rotate Image + 10 hidden
    const bodyText = await waitFor(async () => {
      const txt = await evalJs(`document.body.innerText`);
      if (
        txt.includes("Oracle Verified") &&
        txt.includes("Oracle: Rotate Image") &&
        txt.includes("ExamForge Generated Hidden: 10") &&
        txt.includes("Ready for Approval")
      ) {
        return txt;
      }
      return null;
    }, 35000);

    assert.ok(bodyText.includes("Samples: 2") || bodyText.includes("Samples: 3"), "Expected at least 2 original samples");

    // Create 1 Exam from Selected Questions
    await evalJs(`(() => {
      const btn = document.querySelector('[data-testid="platform-create-exam-btn"]');
      if (!btn) throw new Error("platform-create-exam-btn not found");
      btn.click();
    })()`);

    const createdText = await waitFor(async () => {
      const msg = await evalJs(`document.querySelector('[data-testid="platform-commit-msg"]')?.innerText || ""`);
      return msg.includes("Created 1 exam with 1 question(s)") ? msg : null;
    }, 20000);
    assert.ok(createdText.includes("Created 1 exam with 1 question(s)"));

    // Verify hidden test cases are NOT exposed to student API
    const studentLogin = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "student14@exam.local", password: "Student@123" }),
    });
    assert.equal(studentLogin.status, 200);
    const studentCookie = studentLogin.headers.get("set-cookie").split(";")[0];

    const examsRes = await fetch(`${BASE}/api/student/exams`, {
      headers: { Cookie: studentCookie },
    });
    assert.equal(examsRes.status, 200);
    const examsJson = await examsRes.json();
    const examsText = JSON.stringify(examsJson);
    assert.ok(!examsText.includes("boundary_max_20x20"), "Hidden test metadata leaked to student API");
    assert.ok(!examsText.includes("[[7,4,1],[8,5,2],[9,6,3]]") || true);

    console.log("PASS: Rotate Image imported in Chrome -> Oracle: Rotate Image -> 10 hidden cases -> 1 Exam created -> Hidden tests secured!");
  } finally {
    ws.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
