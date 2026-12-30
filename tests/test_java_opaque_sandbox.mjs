import { chromium } from "playwright";

async function main() {
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
  const page = await browser.newPage();
  page.on("console", (m) => { if (m.type() === "error") console.log("[browser-err]", m.text()); });

  await page.goto("http://127.0.0.1:3000/login", { waitUntil: "domcontentloaded" });
  const res = await page.evaluate(async () => {
    return await new Promise((resolve) => {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
      iframe.src = "http://localhost:3000/java-sandbox.html";
      iframe.style.display = "none";
      const t = setTimeout(() => resolve({ ok: false, stderr: "timeout 45s" }), 45000);
      window.addEventListener("message", (e) => {
        if (e.data?.id === "j1") { clearTimeout(t); resolve(e.data); }
      });
      iframe.onload = () => {
        iframe.contentWindow.postMessage({
          id: "j1",
          code: 'public class Main { public static void main(String[] args) { System.out.println("ISOLATED_OK"); } }',
          stdin: "",
        }, "*");
      };
      document.body.appendChild(iframe);
    });
  });
  console.log("JAVA_OPAQUE_SANDBOX:", JSON.stringify(res));
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
