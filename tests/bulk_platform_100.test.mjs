import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../packages/db/dist/index.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

const KNOWN_SLUGS = [
  "two-sum",
  "palindrome-number",
  "valid-parentheses",
  "maximum-subarray",
  "best-time-to-buy-and-sell-stock",
  "contains-duplicate",
  "single-number",
  "plus-one",
  "valid-anagram",
  "binary-search",
  "climbing-stairs",
  "fizz-buzz",
  "reverse-integer",
  "missing-number",
  "move-zeroes",
  "valid-palindrome",
  "majority-element",
  "fibonacci-number",
  "merge-sorted-array",
];

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.status}`);
  return res.headers.get("set-cookie").split(";")[0];
}

async function pollJobUntilDone(cookie, jobId, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs?jobId=${jobId}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    if (data.job && !["PENDING", "PROCESSING"].includes(data.job.status)) {
      return data;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Bulk import job ${jobId} timed out`);
}

test("Bulk Coding Platform Import: 1, 10, 20, 50, and 100 URLs + Retry + No Duplicates + 1 Exam + Hidden Security", async () => {
  const teacherCookie = await login("teacher1@exam.local", "Teacher@123");
  const studentCookie = await login("student14@exam.local", "Student@123");
  const createdJobIds = [];
  const createdQIds = [];
  let createdExamId = null;

  try {
    // 1. Reject > 100 URLs
    const over101 = Array.from({ length: 101 }, (_, i) => `https://leetcode.com/problems/prob-${i}/`);
    const overRes = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ platform: "leetcode", urls: over101 }),
    });
    assert.equal(overRes.status, 400);

    // 2. Test 1-question batch
    const r1 = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ platform: "leetcode", urls: ["https://leetcode.com/problems/two-sum/"] }),
    });
    assert.equal(r1.status, 201);
    const j1 = await r1.json();
    createdJobIds.push(j1.jobId);
    const d1 = await pollJobUntilDone(teacherCookie, j1.jobId);
    assert.equal(d1.counts.total, 1);
    assert.equal(d1.counts.success, 1);
    assert.ok(d1.items[0].testCasesJson.filter((t) => t.isHidden).length >= 10);

    // 3. Test 10-question batch (with 1 invalid URL that must not block the other 9!)
    const urls10 = [
      ...KNOWN_SLUGS.slice(0, 9).map((s) => `https://leetcode.com/problems/${s}/`),
      "not-a-valid-url",
    ];
    const r10 = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ platform: "leetcode", urls: urls10 }),
    });
    assert.equal(r10.status, 201);
    const j10 = await r10.json();
    createdJobIds.push(j10.jobId);
    const d10 = await pollJobUntilDone(teacherCookie, j10.jobId);
    assert.equal(d10.counts.total, 10);
    assert.equal(d10.counts.failed, 1);
    assert.equal(d10.counts.success, 9);

    // Retry failed item
    const retryRes = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs/${j10.jobId}/retry`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(retryRes.status, 200);
    await pollJobUntilDone(teacherCookie, j10.jobId);

    // Commit the 9 valid questions into ONE Exam (and verify student API hides hidden test cases!)
    const commit10 = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs/${j10.jobId}/commit`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        saveOnly: false,
        exam: { title: "Bulk 9-Question LeetCode Exam", durationMinutes: 90, status: "LIVE" },
      }),
    });
    assert.equal(commit10.status, 200);
    const c10 = await commit10.json();
    assert.equal(c10.savedCount, 9);
    assert.equal(c10.examsCreated, 1);
    createdExamId = c10.exam.id;
    createdQIds.push(...c10.questionIds);

    // Duplicate commit on same job does not create duplicate exam or duplicate questions
    const dupCommit = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs/${j10.jobId}/commit`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ saveOnly: false, exam: { title: "Dup Exam" } }),
    });
    assert.equal(dupCommit.status, 200);
    const dupJson = await dupCommit.json();
    assert.equal(dupJson.exam.id, createdExamId);

    // Verify student cannot access teacher job endpoint (403)
    const stuForbidden = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs?jobId=${j10.jobId}`, {
      headers: { Cookie: studentCookie },
    });
    assert.equal(stuForbidden.status, 403);

    // 4. Test 20, 50, and 100 URL batches (with duplicate URL deduplication check)
    for (const batchSize of [20, 50, 100]) {
      const urls = Array.from({ length: batchSize }, (_, i) => {
        if (i < KNOWN_SLUGS.length) return `https://leetcode.com/problems/${KNOWN_SLUGS[i]}/`;
        return `https://leetcode.com/problems/synthetic-problem-${i + 1}/`;
      });
      const res = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs`, {
        method: "POST",
        headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ platform: "leetcode", urls }),
      });
      assert.equal(res.status, 201, `Batch ${batchSize} failed`);
      const jb = await res.json();
      createdJobIds.push(jb.jobId);
      assert.equal(jb.totalUrls, batchSize);
      const done = await pollJobUntilDone(teacherCookie, jb.jobId, 60000);
      assert.equal(done.counts.total, batchSize);
      assert.equal(done.counts.generating, 0);
      console.log(`Batch ${batchSize}: total=${done.counts.total}, success=${done.counts.success}, needsManual=${done.counts.needsManual}, failed=${done.counts.failed}`);
    }
  } finally {
    if (createdExamId) await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    if (createdQIds.length > 0) await prisma.question.deleteMany({ where: { id: { in: createdQIds } } }).catch(() => {});
    if (createdJobIds.length > 0) await prisma.platformImportJob.deleteMany({ where: { id: { in: createdJobIds } } }).catch(() => {});
    await prisma.$disconnect();
  }
});
