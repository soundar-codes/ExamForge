import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import ts from "typescript";

// Compile and load testcase-generator.ts directly via TypeScript transpile for independent verification
const src = await fs.readFile(new URL("../apps/web/src/lib/testcase-generator.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

test("ExamForge Built-in Oracles: verify all 5 problem families + unsupported fallback + HTML extractor", () => {
  // 1. Two Sum
  const tsRes = mod.generateProblemHiddenTests("two-sum Two Sum");
  assert.equal(tsRes.oracleValidated, true);
  assert.ok(tsRes.cases.length >= 10);
  for (const c of tsRes.cases) {
    assert.equal(c.isHidden, true);
    assert.equal(c.isSample, false);
    assert.equal(c.source, "examforge_generated");
    const m = c.input.match(/nums = (\[.*\]), target = (-?\d+)/);
    assert.ok(m);
    const nums = JSON.parse(m[1]);
    const target = Number(m[2]);
    const [i, j] = JSON.parse(c.expectedOutput);
    assert.notEqual(i, j);
    assert.equal(nums[i] + nums[j], target);
  }

  // 2. Palindrome Number
  const palRes = mod.generateProblemHiddenTests("palindrome-number");
  assert.equal(palRes.oracleValidated, true);
  assert.ok(palRes.cases.length >= 10);
  for (const c of palRes.cases) {
    const x = Number(c.input.replace("x = ", ""));
    const expected = x >= 0 && String(x) === String(x).split("").reverse().join("") ? "true" : "false";
    assert.equal(c.expectedOutput, expected);
  }

  // 3. Valid Parentheses
  const vpRes = mod.generateProblemHiddenTests("valid-parentheses");
  assert.equal(vpRes.oracleValidated, true);
  assert.ok(vpRes.cases.length >= 10);

  // 4. Maximum Subarray
  const msRes = mod.generateProblemHiddenTests("maximum-subarray");
  assert.equal(msRes.oracleValidated, true);
  assert.ok(msRes.cases.length >= 10);

  // 5. Sum of Two Numbers
  const sumRes = mod.generateProblemHiddenTests("sum-of-two-numbers");
  assert.equal(sumRes.oracleValidated, true);
  assert.ok(sumRes.cases.length >= 10);
  for (const c of sumRes.cases) {
    const [a, b] = c.input.split(" ").map(Number);
    assert.equal(Number(c.expectedOutput), a + b);
  }

  // 6. Unsupported problem returns oracleValidated: false (never fabricates outputs!)
  const unkRes = mod.generateProblemHiddenTests("alien-dictionary-hard");
  assert.equal(unkRes.oracleValidated, false);
  assert.equal(unkRes.cases.length, 0);

  // 7. HTML extractor
  const ext = mod.extractProblemDetailsFromHtml(
    `<p>Given nums and target.</p><pre><strong>Input:</strong> nums = [2,7], target = 9\n<strong>Output:</strong> [0,1]\n<strong>Explanation:</strong> 2+7=9</pre><p><strong>Constraints:</strong></p><ul><li>2 &lt;= nums.length &lt;= 100</li></ul>`,
    "https://leetcode.com/problems/two-sum/"
  );
  assert.equal(ext.samples.length, 1);
  assert.equal(ext.samples[0].expectedOutput, "[0,1]");
  assert.ok(ext.constraints.includes("2 <= nums.length <= 100"));
});
