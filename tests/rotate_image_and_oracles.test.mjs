import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shared = require("../packages/shared/dist/index.js");

const REQUESTED_PROBLEMS = [
  // ARRAYS
  "rotate-image",
  "product-of-array-except-self",
  "two-sum-ii-input-array-is-sorted",
  "remove-duplicates-from-sorted-array",
  "container-with-most-water",
  "3sum",
  "merge-intervals",
  "sort-colors",
  // STRINGS
  "longest-common-prefix",
  "group-anagrams",
  "longest-palindromic-substring",
  "string-compression",
  "find-the-index-of-the-first-occurrence-in-a-string",
  "reverse-words-in-a-string",
  // LINKED LISTS
  "reverse-linked-list",
  "merge-two-sorted-lists",
  "linked-list-cycle",
  "remove-nth-node-from-end-of-list",
  // STACKS AND QUEUES
  "min-stack",
  "daily-temperatures",
  "evaluate-reverse-polish-notation",
  "valid-parentheses",
  // BINARY SEARCH
  "search-in-rotated-sorted-array",
  "find-first-and-last-position-of-element-in-sorted-array",
  "search-insert-position",
  // DYNAMIC PROGRAMMING
  "house-robber",
  "coin-change",
  "longest-increasing-subsequence",
  "unique-paths",
  "word-break",
  // TREES
  "maximum-depth-of-binary-tree",
  "invert-binary-tree",
  "same-tree",
  "binary-tree-level-order-traversal",
  // GRAPHS
  "number-of-islands",
  "flood-fill",
  "clone-graph",
];

test("Rotate Image oracle generates 10 validated cases including 1x1, 3x3, negatives, and 20x20", () => {
  const res = shared.generateProblemHiddenTests("https://leetcode.com/problems/rotate-image/ Rotate Image");
  assert.equal(res.oracleValidated, true);
  assert.equal(res.oracleName, "Rotate Image");
  assert.equal(res.validationStatus, "Oracle Verified");
  assert.ok(res.cases.length >= 10, `Expected >=10 cases, got ${res.cases.length}`);

  const case3x3 = res.cases.find((c) => c.input.includes("[[1,2,3],[4,5,6],[7,8,9]]"));
  assert.ok(case3x3, "Expected 3x3 sample matrix test case");
  assert.equal(case3x3.expectedOutput, "[[7,4,1],[8,5,2],[9,6,3]]");

  const case1x1 = res.cases.find((c) => c.input === "matrix = [[1]]");
  assert.ok(case1x1, "Expected 1x1 boundary matrix test case");
  assert.equal(case1x1.expectedOutput, "[[1]]");

  const case20x20 = res.cases.find((c) => c.category === "boundary_max_20x20");
  assert.ok(case20x20, "Expected 20x20 max boundary matrix test case");
});

test("Two Sum II does not get shadowed by Two Sum", () => {
  const r1 = shared.generateProblemHiddenTests("two-sum");
  const r2 = shared.generateProblemHiddenTests("two-sum-ii-input-array-is-sorted");
  assert.equal(r1.oracleName, "Two Sum");
  assert.notEqual(r2.oracleName, "Two Sum");
  assert.equal(r2.oracleValidated, true);
});

test("All 37 requested DSA problems across 8 categories match an oracle and generate >=10 cases", () => {
  for (const slug of REQUESTED_PROBLEMS) {
    const res = shared.generateProblemHiddenTests(`https://leetcode.com/problems/${slug}/`);
    assert.equal(res.oracleValidated, true, `Expected oracleValidated=true for ${slug}`);
    assert.equal(res.validationStatus, "Oracle Verified", `Expected Oracle Verified for ${slug}`);
    assert.ok(res.oracleName, `Expected non-empty oracleName for ${slug}`);
    assert.ok(res.cases.length >= 10, `Expected >=10 cases for ${slug}, got ${res.cases.length}`);
  }
});

test("Live LeetCode Rotate Image import extracts 2 samples and 10 validated hidden cases", async () => {
  const res = await shared.fetchSinglePlatformUrl("https://leetcode.com/problems/rotate-image/");
  assert.equal(res.platform, "leetcode");
  assert.equal(res.oracleValidated, true);
  assert.equal(res.oracleName, "Rotate Image");
  assert.equal(res.validationStatus, "Oracle Verified");
  assert.equal(res.status, "Ready for Approval");
  assert.ok(res.question, "Expected question payload");
  const samples = res.question.testCases.filter((t) => t.isSample);
  const hidden = res.question.testCases.filter((t) => t.isHidden);
  assert.ok(samples.length >= 2, `Expected >=2 samples, got ${samples.length}`);
  assert.ok(hidden.length >= 10, `Expected >=10 hidden cases, got ${hidden.length}`);
});
