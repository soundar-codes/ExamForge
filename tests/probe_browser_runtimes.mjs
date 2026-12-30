import { chromium } from "playwright";

async function probe() {
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
  const page = await browser.newPage();

  const logs = [];
  page.on("console", (m) => logs.push(`[console:${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));

  await page.goto("http://127.0.0.1:3000/login", { waitUntil: "domcontentloaded" });

  // 1. Test Python 3 Pyodide Worker
  const pyRes = await page.evaluate(async () => {
    return await new Promise((resolve) => {
      const w = new Worker("/workers/py-runner.worker.js");
      const t = setTimeout(() => { w.terminate(); resolve({ ok: false, stderr: "timeout" }); }, 25000);
      w.onmessage = (e) => { clearTimeout(t); w.terminate(); resolve(e.data); };
      w.onerror = (e) => { clearTimeout(t); w.terminate(); resolve({ ok: false, stderr: e.message }); };
      w.postMessage({
        id: "py1",
        code: "import sys\na,b = map(int, sys.stdin.read().split())\nprint(a+b)",
        stdin: "12 30",
      });
    });
  });
  console.log("PYTHON_BROWSER:", JSON.stringify(pyRes));

  // 2. Test C++17 Clang-WASM Worker
  const cppRes = await page.evaluate(async () => {
    return await new Promise((resolve) => {
      const w = new Worker("/workers/cpp-runner.worker.js", { type: "module" });
      const t = setTimeout(() => { w.terminate(); resolve({ ok: false, stderr: "timeout 30s" }); }, 30000);
      w.onmessage = (e) => { clearTimeout(t); w.terminate(); resolve(e.data); };
      w.onerror = (e) => { clearTimeout(t); w.terminate(); resolve({ ok: false, stderr: e.message || "worker error" }); };
      w.postMessage({
        id: "cpp1",
        language: "cpp",
        code: '#include <iostream>\n#include <vector>\nusing namespace std;\nint main(){ vector<long long> v={10,20}; cout << v[0]+v[1] << endl; return 0; }',
        stdin: "",
      });
    });
  });
  console.log("CPP_BROWSER:", JSON.stringify(cppRes));

  // 3. Test CheerpJ 5.0 Java in Browser
  const javaRes = await page.evaluate(async () => {
    try {
      await new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = "https://cjrtnc.leaningtech.com/5.0/loader.js";
        s.onload = res;
        s.onerror = () => rej(new Error("script load failed"));
        document.head.appendChild(s);
      });
      await window.cheerpjInit({ version: 17, status: "none" });
      window.cheerpOSAddStringFile("/str/Main.java", 'public class Main { public static void main(String[] args) { System.out.println("HELLO_JAVA_BROWSER"); } }');
      const out = [];
      const orig = console.log;
      console.log = (...a) => out.push(a.join(" "));
      const ec = await window.cheerpjRunMain("com.sun.tools.javac.Main", "", "-d", "/files/", "/str/Main.java");
      const er = ec === 0 ? await window.cheerpjRunMain("Main", "/files/") : -1;
      console.log = orig;
      return { ok: ec === 0 && er === 0, ec, er, stdout: out.join("\n") };
    } catch (err) {
      return { ok: false, stderr: err instanceof Error ? err.message : String(err) };
    }
  });
  console.log("JAVA_BROWSER:", JSON.stringify(javaRes));
  if (logs.length) console.log("PAGE_LOGS:", logs.slice(0, 10));

  await browser.close();
}

probe().catch((e) => {
  console.error("PROBE_FAILED:", e);
  process.exit(1);
});
