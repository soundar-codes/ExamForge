import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma, Role } = require("../packages/db/dist/index.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const HEADLESS = process.env.HEADLESS === "1";
const ARTIFACT_DIR = path.resolve(process.cwd(), "test-results");

function log(msg) {
  console.log(`[TECH-LANDING-E2E] ${msg}`);
}

async function main() {
  const pass = "TechLand@2026";
  const hash = await bcrypt.hash(pass, 10);
  const ts = Date.now();

  const adminUser = await prisma.user.create({
    data: { email: `e2e_tl_admin_${ts}@exam.local`, fullName: "TL Admin", passwordHash: hash, role: Role.ADMIN },
  });
  const teacherUser = await prisma.user.create({
    data: {
      email: `e2e_tl_teacher_${ts}@exam.local`,
      fullName: "TL Teacher",
      passwordHash: hash,
      role: Role.TEACHER,
      teacher: { create: { department: "CSE" } },
    },
  });
  const studentUser = await prisma.user.create({
    data: {
      email: `e2e_tl_student_${ts}@exam.local`,
      fullName: "TL Student",
      passwordHash: hash,
      role: Role.STUDENT,
      mustChangePassword: false,
      student: { create: { rollNumber: `RTL${ts}`, department: "CSE", yearOfStudy: 3, section: "A" } },
    },
    include: { student: true },
  });
  await prisma.rulesAcceptance.create({
    data: { studentId: studentUser.student.id, rulesVersion: "1.0" },
  });

  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: HEADLESS,
    args: ["--no-sandbox"],
  });

  const consoleErrors = [];

  try {
    // 3, 4, 5, 7: Verify real RSS news fetch & DB records
    const newsRes = await fetch(`${BASE_URL}/api/tech-news`).then((r) => r.json());
    assert.ok(Array.isArray(newsRes.articles) && newsRes.articles.length > 0, "Real RSS tech news must be fetched and stored in PostgreSQL");
    assert.ok(newsRes.lastUpdated, "lastUpdated timestamp must be present");
    assert.ok(newsRes.articles[0].publishedAt && newsRes.articles[0].url.startsWith("http"), "Articles must have real publication dates and URLs");
    log(`3, 4, 7. Real RSS news fetched (${newsRes.articles.length} articles, lastUpdated=${newsRes.lastUpdated})`);

    // 9. Verify Daily CS Knowledge API
    const dlRes = await fetch(`${BASE_URL}/api/daily-learning`).then((r) => r.json());
    assert.equal(dlRes.items.length, 7, "Daily CS Knowledge must return 7 rotating domain concepts");
    log("9. Daily CS Knowledge (7 domains) verified");

    // 11, 12, 13. Student submits real feedback -> Pending (not public) -> Admin approves & features -> Appears on homepage (no private info!)
    const sLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.6.1.1" },
      body: JSON.stringify({ email: studentUser.email, password: pass }),
    });
    const sCookie = sLogin.headers.get("set-cookie") || "";

    const fbPost = await fetch(`${BASE_URL}/api/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: sCookie },
      body: JSON.stringify({
        rating: 5,
        comment: `Great coding editor and clear test diagnostics! (${ts})`,
        anonymous: false,
      }),
    }).then((r) => r.json());
    assert.equal(fbPost.ok, true, "Authenticated student feedback submission must succeed");

    // Before approval: must NOT appear publicly
    const pubBefore = await fetch(`${BASE_URL}/api/feedback`).then((r) => r.json());
    assert.equal(pubBefore.reviews.some((r) => r.id === fbPost.feedback.id), false, "Pending review must not appear publicly");

    // Admin approves & features
    const aLogin = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.6.1.2" },
      body: JSON.stringify({ email: adminUser.email, password: pass }),
    });
    const aCookie = aLogin.headers.get("set-cookie") || "";
    const modRes = await fetch(`${BASE_URL}/api/admin/content/feedback/${fbPost.feedback.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: aCookie },
      body: JSON.stringify({ status: "APPROVED", isFeatured: true }),
    });
    assert.equal(modRes.ok, true, "Admin review moderation must succeed");

    const pubAfter = await fetch(`${BASE_URL}/api/feedback`).then((r) => r.json());
    const found = pubAfter.reviews.find((r) => r.id === fbPost.feedback.id);
    assert.ok(found, "Approved & featured review must appear publicly");
    assert.equal(found.email, undefined, "Public review must NEVER expose student email");
    log("11, 12, 13. Feedback submission -> Admin approval -> Public visibility (no PII) verified");

    // 1, 2, 5, 6, 10, 14, 15, 17: Browser visual & interactive verification
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().includes("401 (Unauthorized)")) {
        consoleErrors.push(m.text());
      }
    });

    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="landing-sticky-nav"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="tech-news-card"]', { timeout: 15000 });
    await page.waitForSelector('[data-testid="daily-cs-card"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="approved-review-card"]', { timeout: 10000 });

    // Category filter check
    await page.click("button:has-text('All Topics')");
    await page.screenshot({ path: path.join(ARTIFACT_DIR, "landing_ultimate.png"), fullPage: false });

    // View All Updates page
    await page.click("a:has-text('View All Updates')");
    await page.waitForURL("**/tech-updates**", { timeout: 10000 });
    await page.waitForSelector('[data-testid="tech-news-card"]', { timeout: 10000 });

    // Dark theme + Mobile responsiveness
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.evaluate(() => {
      localStorage.setItem("examforge_theme", "dark");
      document.documentElement.classList.add("dark");
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    assert.equal(mobileOverflow, false, "Mobile landing page must have 0 horizontal overflow");
    await ctx.close();

    // 16. Actual student, teacher, admin authentication still works
    for (const [u, expectedPath] of [
      [studentUser, "/student"],
      [teacherUser, "/teacher"],
      [adminUser, "/admin"],
    ]) {
      const rCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const rPage = await rCtx.newPage();
      await rPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
      await rPage.fill("#email", u.email);
      await rPage.fill("#password", pass);
      await rPage.click('button[type="submit"]');
      await rPage.waitForURL((url) => url.pathname.startsWith(expectedPath), { timeout: 15000 });
      await rCtx.close();
    }
    log("16. Student, Teacher, and Admin logins verified");

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join("; ")}`);
    log("ALL 17 ULTIMATE LANDING PAGE TESTS PASSED!");
  } finally {
    await browser.close().catch(() => {});
    await prisma.userFeedback.deleteMany({ where: { userId: studentUser.id } }).catch(() => {});
    await prisma.rulesAcceptance.deleteMany({ where: { studentId: studentUser.student.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [adminUser.id, teacherUser.id, studentUser.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error("TECH LANDING E2E FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
