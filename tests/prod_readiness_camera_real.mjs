import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { prisma } from "../packages/db/dist/index.js";

const BASE = "http://localhost:3000";
const OUT_DIR = path.resolve("test-results");
const SS_DIR = path.join(OUT_DIR, "screenshots");
fs.mkdirSync(SS_DIR, { recursive: true });

function writeAllReports(cameraRecords) {
  const part1 = fs.existsSync(path.join(OUT_DIR, "part1_results.json"))
    ? JSON.parse(fs.readFileSync(path.join(OUT_DIR, "part1_results.json"), "utf8"))
    : [];
  const e2eSummary = fs.existsSync(path.join(OUT_DIR, "test-summary.json"))
    ? JSON.parse(fs.readFileSync(path.join(OUT_DIR, "test-summary.json"), "utf8"))
    : { results: [] };

  const e2eNormalized = (e2eSummary.results || []).map((r) => ({
    category: "E2E_UI",
    feature: r.feature,
    testCase: r.testCase,
    status: r.status,
    expected: r.expected,
    actual: r.actual,
    rootCause: r.rootCause || "—",
    evidence: r.evidence || "test-results/screenshots/",
    fixApplied: r.fixApplied || "—",
    retest: r.retest || "—",
  }));

  const all = [...e2eNormalized, ...part1, ...cameraRecords];
  const total = all.length;
  const passed = all.filter((r) => r.status === "PASS").length;
  const failed = all.filter((r) => r.status === "FAIL").length;
  const blocked = all.filter((r) => r.status === "BLOCKED").length;
  const notImpl = all.filter((r) => r.status === "NOT IMPLEMENTED").length;
  const pct = total ? ((passed / total) * 100).toFixed(1) : "0.0";

  const renderTable = (rows) =>
    [
      "| Feature | Test case | Status | Expected result | Actual result | Root cause | Evidence | Fix applied | Retest result |",
      "|---|---|---|---|---|---|---|---|---|",
      ...rows.map(
        (r) =>
          `| ${r.feature} | ${r.testCase} | ${r.status} | ${r.expected} | ${String(r.actual).replace(/\|/g, "\\|").replace(/\n/g, " ")} | ${String(r.rootCause).replace(/\|/g, "\\|")} | ${r.evidence} | ${r.fixApplied} | ${r.retest} |`
      ),
    ].join("\n");

  const fullMd = `# ExamForge Production-Readiness Full Test Report

**Generated:** ${new Date().toISOString()}
**Total:** ${total} | **Passed:** ${passed} | **Failed:** ${failed} | **Blocked:** ${blocked} | **Not Implemented:** ${notImpl} | **Pass Rate:** ${pct}%

${renderTable(all)}
`;
  fs.writeFileSync(path.join(OUT_DIR, "EXAMFORGE_FULL_TEST_REPORT.md"), fullMd);

  const edgeRows = all.filter((r) => r.category === "EDGE_CASE" || r.category === "E2E_UI");
  fs.writeFileSync(
    path.join(OUT_DIR, "EXAMFORGE_EDGE_CASE_REPORT.md"),
    `# ExamForge Edge-Case Report\n\n${renderTable(edgeRows)}\n`
  );

  const bulkRows = all.filter((r) => r.category === "BULK_IMPORT" || r.feature.includes("Import"));
  fs.writeFileSync(
    path.join(OUT_DIR, "EXAMFORGE_BULK_IMPORT_REPORT.md"),
    `# ExamForge Bulk Import Report\n\n${renderTable(bulkRows)}\n`
  );

  const secRows = all.filter((r) => r.category === "SECURITY" || r.feature.includes("Proctoring") || r.feature.includes("RBAC"));
  fs.writeFileSync(
    path.join(OUT_DIR, "EXAMFORGE_SECURITY_REPORT.md"),
    `# ExamForge Security Report\n\n${renderTable(secRows)}\n`
  );

  fs.writeFileSync(
    path.join(OUT_DIR, "EXAMFORGE_CAMERA_TEST_REPORT.md"),
    `# ExamForge Real-Webcam Camera Test Report\n\nNote: Real-webcam tests are explicitly separated from simulated camera interruption tests.\n\n${renderTable(cameraRecords)}\n`
  );
}

async function main() {
  const teacher = await prisma.teacher.findFirst({ where: { user: { email: "teacher1@exam.local" } } });
  const student = await prisma.student.findFirst({ where: { user: { email: "student14@exam.local" } } });
  const codingQ = await prisma.question.findFirst({ where: { type: "CODING" } });

  const now = new Date();
  const exam = await prisma.exam.create({
    data: {
      title: `Real Webcam Precheck & Proctoring Test ${Date.now()}`,
      startTime: new Date(now.getTime() - 60_000),
      endTime: new Date(now.getTime() + 3600_000),
      durationMinutes: 45,
      status: "LIVE",
      isPractice: false,
      maxViolations: 5,
      proctoringConfig: { maxFaces: 2, sustainedFaceSamples: 2, requireFullscreen: false, lockOnBlur: true },
      createdByTeacherId: teacher.id,
      examQuestions: { create: [{ questionId: codingQ.id, position: 0, marks: 10 }] },
      examStudents: { create: [{ studentId: student.id, accessCode: `CAM${Date.now().toString().slice(-5)}` }] },
    },
  });

  // Launch visible Chrome WITHOUT fake media flags so real physical webcam is used!
  const browser = await chromium.launch({
    headless: false,
    slowMo: 100,
    executablePath: "/usr/bin/google-chrome",
    args: ["--start-maximized", "--no-sandbox"],
  });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();

  const cameraRecords = [];
  try {
    await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('input[type="email"]');
    await page.fill('input[type="email"]', "student14@exam.local");
    await page.fill('input[type="password"]', "Student@123");
    await page.click('form button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 });

    await page.goto(`${BASE}/student/exam/${exam.id}/precheck`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      const hud = document.createElement("div");
      hud.id = "__real_cam_hud";
      hud.style.cssText =
        "position:fixed;top:12px;right:12px;z-index:2147483647;background:#0f172a;color:#f8fafc;padding:12px 16px;border-radius:8px;border:2px solid #22c55e;font:600 13px/1.4 system-ui,sans-serif;max-width:380px;box-shadow:0 8px 24px rgba(0,0,0,0.4);";
      hud.textContent = "REAL WEBCAM TEST: Please allow camera access in Chrome, position yourself, and click 'Test Camera' / 'Check Camera'. Waiting up to 3 minutes...";
      document.documentElement.appendChild(hud);
    });

    console.log("WAITING_FOR_REAL_WEBCAM_PRECHECK");
    // Wait up to 180s for the user to enable the real webcam and pass precheck (videoWidth > 0 & Start Exam enabled)
    await page.waitForFunction(
      () => {
        const vid = document.querySelector("video");
        const startBtn = Array.from(document.querySelectorAll("button")).find((b) =>
          b.textContent?.includes("Start Exam")
        );
        return Boolean(vid && vid.videoWidth > 0 && startBtn && !startBtn.disabled);
      },
      undefined,
      { timeout: 180_000 }
    );

    const camInfo = await page.evaluate(() => {
      const vid = document.querySelector("video");
      const stream = vid?.srcObject;
      const track = stream?.getVideoTracks?.()[0];
      return {
        label: track?.label || "Real Webcam",
        readyState: track?.readyState,
        width: vid?.videoWidth,
        height: vid?.videoHeight,
      };
    });

    await page.screenshot({ path: path.join(SS_DIR, "real_webcam_precheck_pass.png") });
    cameraRecords.push({
      category: "CAMERA_REAL",
      feature: "Real Webcam Permission & Precheck",
      testCase: "User grants real Chrome webcam permission, positions self, passes precheck",
      status: "PASS",
      expected: "Real webcam stream active with valid dimensions and precheck passes",
      actual: `Real camera "${camInfo.label}" active (${camInfo.width}x${camInfo.height}, track=${camInfo.readyState})`,
      rootCause: "—",
      evidence: "test-results/screenshots/real_webcam_precheck_pass.png",
      fixApplied: "—",
      retest: "—",
    });

    writeAllReports(cameraRecords);
    console.log("REAL_WEBCAM_TEST_PASSED");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    cameraRecords.push({
      category: "CAMERA_REAL",
      feature: "Real Webcam Permission & Precheck",
      testCase: "User grants real Chrome webcam permission, positions self, passes precheck",
      status: "BLOCKED",
      expected: "Real webcam stream active and precheck passes",
      actual: `Timed out or blocked waiting for physical webcam interaction: ${msg}`,
      rootCause: "Physical webcam permission/interaction not completed within 180s",
      evidence: "—",
      fixApplied: "—",
      retest: "—",
    });
    writeAllReports(cameraRecords);
    console.log("REAL_WEBCAM_TEST_BLOCKED:", msg);
  } finally {
    await browser.close().catch(() => {});
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
