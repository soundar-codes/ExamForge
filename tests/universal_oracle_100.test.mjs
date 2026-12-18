import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../packages/db/dist/index.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

const DIVERSE_52_KNOWN_SLUGS = [
  "two-sum", "two-sum-ii", "3sum", "product-of-array-except-self", "subarray-sum-equals-k",
  "longest-consecutive-sequence", "container-with-most-water", "trapping-rain-water", "merge-intervals",
  "sort-colors", "rotate-array", "find-the-duplicate-number", "remove-duplicates-from-sorted-array",
  "intersection-of-two-arrays", "group-anagrams", "top-k-frequent-elements", "best-time-to-buy-and-sell-stock",
  "contains-duplicate", "single-number", "plus-one", "valid-anagram", "maximum-subarray",
  "longest-substring-without-repeating-characters", "longest-palindromic-substring", "longest-common-prefix",
  "reverse-string", "first-unique-character-in-a-string", "is-subsequence", "roman-to-integer",
  "length-of-last-word", "ransom-note", "find-the-index-of-the-first-occurrence-in-a-string",
  "search-insert-position", "find-minimum-in-rotated-sorted-array", "search-in-rotated-sorted-array",
  "kth-largest-element-in-an-array", "squares-of-a-sorted-array", "sqrtx", "binary-search",
  "reverse-linked-list", "merge-two-sorted-lists", "middle-of-the-linked-list", "palindrome-linked-list",
  "remove-duplicates-from-sorted-list", "daily-temperatures", "evaluate-reverse-polish-notation",
  "backspace-string-compare", "valid-parentheses", "maximum-depth-of-binary-tree", "invert-binary-tree",
  "same-tree", "find-the-town-judge",
];

const EXTRA_14_KNOWN_SLUGS = [
  "number-of-islands", "find-if-path-exists-in-graph", "house-robber", "coin-change",
  "longest-increasing-subsequence", "unique-paths", "min-cost-climbing-stairs", "jump-game",
  "assign-cookies", "power-of-two", "power-of-three", "happy-number", "count-primes",
  "add-digits", "number-of-1-bits", "counting-bits", "hamming-distance", "pascals-triangle",
  "factorial-trailing-zeroes", "palindrome-number", "climbing-stairs", "fizz-buzz",
  "reverse-integer", "missing-number", "move-zeroes", "valid-palindrome", "majority-element",
  "fibonacci-number", "merge-sorted-array",
];

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  return res.headers.get("set-cookie").split(";")[0];
}

async function pollJob(cookie, jobId) {
  const start = Date.now();
  while (Date.now() - start < 90000) {
    const r = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs?jobId=${jobId}`, {
      headers: { Cookie: cookie },
    });
    const d = await r.json();
    if (d.job && !["PENDING", "PROCESSING"].includes(d.job.status)) return d;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Timed out waiting for 100-problem job");
}

test("Universal Oracle Upgrade: 100 diverse coding problems + Reference Solution Validation", async () => {
  const teacherCookie = await login("teacher1@exam.local", "Teacher@123");
  let jobId = null;

  try {
    // 1. 100 diverse URLs: 81 oracle-covered DSA slugs across all 12 topics + 19 unsupported/custom problems
    const allKnown = [...DIVERSE_52_KNOWN_SLUGS, ...EXTRA_14_KNOWN_SLUGS]; // 81 unique slugs
    const unsupported = Array.from({ length: 100 - allKnown.length }, (_, i) => `custom-unlisted-problem-${i + 1}`);
    const urls100 = [...allKnown, ...unsupported].map((s) => `https://leetcode.com/problems/${s}/`);
    assert.equal(urls100.length, 100);

    const createRes = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/jobs`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ platform: "leetcode", urls: urls100 }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    jobId = created.jobId;

    const done = await pollJob(teacherCookie, jobId);
    assert.equal(done.counts.total, 100);

    const oracleVerified = done.items.filter((i) => i.validationStatus === "Oracle Verified");
    const needsManual = done.items.filter((i) => i.validationStatus === "Needs Manual Validation");
    console.log(`100 Diverse Problems Report: Oracle Verified=${oracleVerified.length}, Needs Manual Validation=${needsManual.length}, Failed=${done.counts.failed}`);
    assert.ok(oracleVerified.length >= 60, `Expected >= 60 Oracle Verified, got ${oracleVerified.length}`);
    assert.equal(needsManual.length, 100 - oracleVerified.length);

    // 2. Test Reference Solution Validation (bad solution rejected, good solution produces Reference Solution Verified)
    const targetItem = needsManual[0];
    const badRef = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/validate-reference`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        itemId: targetItem.id,
        language: "python",
        referenceCode: "print('WRONG')",
        sampleCases: [{ input: "2 3", expectedOutput: "5" }],
        candidateInputs: ["1 1", "2 2", "3 3", "4 4", "5 5"],
      }),
    });
    assert.equal(badRef.status, 200);
    const badJson = await badRef.json();
    assert.equal(badJson.verified, false);
    assert.equal(badJson.validationStatus, "Needs Manual Validation");

    const goodRef = await fetch(`${BASE_URL}/api/teacher/exams/import-platform/validate-reference`, {
      method: "POST",
      headers: { Cookie: teacherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        itemId: targetItem.id,
        language: "python",
        referenceCode: "a, b = map(int, input().split())\nprint(a + b)",
        sampleCases: [{ input: "2 3", expectedOutput: "5" }],
        candidateInputs: ["1 2", "10 20", "-5 5", "0 0", "100 200", "7 8", "9 10", "11 12", "13 14", "15 16"],
      }),
    });
    assert.equal(goodRef.status, 200);
    const goodJson = await goodRef.json();
    assert.equal(goodJson.verified, true);
    assert.equal(goodJson.validationStatus, "Reference Solution Verified");
    assert.equal(goodJson.generatedCases.length, 10);
  } finally {
    if (jobId) await prisma.platformImportJob.delete({ where: { id: jobId } }).catch(() => {});
    await prisma.$disconnect();
  }
});
