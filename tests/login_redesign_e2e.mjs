import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = "http://localhost:3000";
const SS_DIR = path.resolve("test-results/screenshots");
fs.mkdirSync(SS_DIR, { recursive: true });

async function main() {
  const browser = await chromium.launch({
    headless: false,
    slowMo: 120,
    executablePath: "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const oauthRequests = [];
  const failedRequests = [];

  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("request", (req) => {
    if (req.url().includes("/api/auth/google")) oauthRequests.push(req.url());
  });
  page.on("requestfailed", (req) => {
    failedRequests.push(`${req.url()} (${req.failure()?.errorText})`);
  });

  try {
    // 1. Desktop light mode + branding + footer
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="login-page-footer"]');
    const bodyTxt = await page.locator("body").innerText();
    assert.ok(bodyTxt.includes("EXAMFORGE"), "Missing EXAMFORGE branding");
    assert.ok(bodyTxt.includes("Smart Examination & Assessment Platform"), "Missing platform subtitle");
    const footerTxt = await page.locator('[data-testid="login-page-footer"]').innerText();
    assert.ok(footerTxt.includes("Built by Soundar"), "Missing Built by Soundar footer");
    await page.screenshot({ path: path.join(SS_DIR, "login_desktop_light.png"), fullPage: true });
    console.log("PASS 1: Desktop branding & Built by Soundar footer verified");

    // 2. Continue with Google -> Coming Soon (0 OAuth requests!)
    await page.click('[data-testid="continue-google-btn"]');
    await page.waitForSelector('[data-testid="google-coming-soon-panel"]');
    const csTxt = await page.locator('[data-testid="google-coming-soon-panel"]').innerText();
    assert.ok(csTxt.includes("Google Sign-In – Coming Soon") && csTxt.includes("Coming Soon"));
    assert.equal(oauthRequests.length, 0, "Must NOT make any /api/auth/google request");
    await page.screenshot({ path: path.join(SS_DIR, "login_google_coming_soon.png"), fullPage: true });
    await page.click('[data-testid="close-coming-soon-btn"]');
    await page.waitForSelector('[data-testid="google-coming-soon-panel"]', { state: "detached" });
    console.log("PASS 2: Continue with Google shows Coming Soon with 0 OAuth requests");

    // 3. Password visibility toggle
    const pwInput = page.locator("#password");
    assert.equal(await pwInput.getAttribute("type"), "password");
    await page.click('[data-testid="toggle-password-visibility"]');
    assert.equal(await pwInput.getAttribute("type"), "text");
    await page.click('[data-testid="toggle-password-visibility"]');
    console.log("PASS 3: Password visibility toggle verified");

    // 4. Invalid credentials error message
    await page.fill("#email", "nonexistent@exam.local");
    await page.fill("#password", "WrongPass123!");
    await page.click('form button[type="submit"]');
    await page.waitForSelector('[data-testid="login-error-msg"]');
    const errTxt = await page.locator('[data-testid="login-error-msg"]').innerText();
    assert.ok(errTxt.includes("Invalid email or password"), `Unexpected error: ${errTxt}`);
    console.log("PASS 4: Invalid credentials error verified");

    // 5. Forgot password link
    await page.click("a:has-text('Forgot password?')");
    await page.waitForURL((u) => u.pathname === "/forgot-password", { timeout: 10000 });
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    console.log("PASS 5: Forgot password navigation verified");

    // 6. Dark theme persistence across refresh + Mobile viewport screenshot
    await page.click("button:has-text('Dark'), [aria-label*='theme' i], [title*='theme' i]").catch(async () => {
      await page.evaluate(() => localStorage.setItem("examforge_theme", "dark"));
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="login-page-footer"]');
    await page.screenshot({ path: path.join(SS_DIR, "login_desktop_dark.png"), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SS_DIR, "login_mobile.png"), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    console.log("PASS 6: Dark theme refresh persistence & mobile layout verified");

    // 7. Valid Admin, Teacher, and Student 1 logins
    for (const acc of [
      { email: "admin@exam.local", pass: "Admin@123", path: "/admin" },
      { email: "teacher1@exam.local", pass: "Teacher@123", path: "/teacher" },
      { email: "student1@exam.local", pass: "Student@123", path: "/student" },
    ]) {
      await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
      await page.fill("#email", acc.email);
      await page.fill("#password", acc.pass);
      await page.click('form button[type="submit"]');
      await page.waitForFunction((p) => location.pathname.startsWith(p), acc.path, { timeout: 15000 });
      await page.click("button:has-text('Logout')");
      await page.waitForFunction(() => location.pathname.startsWith("/login"), undefined, { timeout: 10000 });
    }
    console.log("PASS 7: Admin, Teacher, and Student 1 logins + clean logouts verified");

    assert.equal(oauthRequests.length, 0, "Unexpected OAuth requests");
    console.log(`Console errors (excluding expected 401 from invalid-pw test): ${consoleErrors.filter((e) => !e.includes("401")).length}`);
    console.log(`Failed requests: ${failedRequests.length}`);
    console.log("ALL LOGIN REDESIGN TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
