import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { BENCHMARK_QUESTIONS } from "../apps/web/src/lib/coding-engine/benchmark-questions.ts";
import { generateHarnessForLanguage } from "../apps/web/src/lib/coding-engine/harness-generator.ts";
import { generateAllStarterCodes } from "../apps/web/src/lib/coding-engine/starter-generator.ts";
import { compareStructuredOutput } from "../apps/web/src/lib/coding-engine/output-comparator.ts";
import { generateDiagramFromSample } from "../apps/web/src/lib/coding-engine/diagram-generator.ts";
import type { CodingLanguage } from "../apps/web/src/lib/coding-engine/types.ts";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ef-12x4-"));
const langs: CodingLanguage[] = ["c", "cpp", "python", "java"];

function compileOnce(lang: CodingLanguage, fullCode: string, workDir: string): { ok: boolean; cmd: string; args: string[]; stderr: string } {
  fs.mkdirSync(workDir, { recursive: true });
  if (lang === "python") {
    const file = path.join(workDir, "sol.py");
    fs.writeFileSync(file, fullCode, "utf8");
    return { ok: true, cmd: "python3", args: [file], stderr: "" };
  }
  if (lang === "c") {
    const src = path.join(workDir, "sol.c");
    const bin = path.join(workDir, "sol_c");
    fs.writeFileSync(src, fullCode, "utf8");
    const comp = spawnSync("gcc", ["-O2", "-std=c11", src, "-o", bin], { encoding: "utf8", timeout: 15000 });
    return { ok: comp.status === 0, cmd: bin, args: [], stderr: comp.stderr || "gcc error" };
  }
  if (lang === "cpp") {
    const src = path.join(workDir, "sol.cpp");
    const bin = path.join(workDir, "sol_cpp");
    fs.writeFileSync(src, fullCode, "utf8");
    const comp = spawnSync("g++", ["-O2", "-std=c++17", src, "-o", bin], { encoding: "utf8", timeout: 15000 });
    return { ok: comp.status === 0, cmd: bin, args: [], stderr: comp.stderr || "g++ error" };
  }
  const src = path.join(workDir, "Main.java");
  fs.writeFileSync(src, fullCode, "utf8");
  const comp = spawnSync("javac", [src], { encoding: "utf8", timeout: 15000 });
  return { ok: comp.status === 0, cmd: "java", args: ["-cp", workDir, "Main"], stderr: comp.stderr || "javac error" };
}

function execPrepared(cmd: string, args: string[], stdinInput: string, timeoutMs = 4000) {
  const r = spawnSync(cmd, args, { input: stdinInput, encoding: "utf8", timeout: timeoutMs });
  return {
    ok: r.status === 0 && !r.error,
    stdout: (r.stdout || "").trim(),
    stderr: (r.stderr || "").trim(),
    timedOut: (r.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT",
  };
}

try {
  const matrix: Record<string, Record<CodingLanguage, string>> = {};

  for (const b of BENCHMARK_QUESTIONS) {
    assert.equal(b.samples.length, 2, `${b.spec.id} must have exactly 2 public samples`);
    assert.equal(b.hidden.length, 6, `${b.spec.id} must have 6 hidden cases`);
    const starters = generateAllStarterCodes(b.spec);
    for (const l of langs) {
      assert.ok(starters[l].length > 10, `${b.spec.id} starter missing for ${l}`);
    }

    if (b.spec.diagramConfig.type !== "none") {
      const diag = generateDiagramFromSample(b.spec.diagramConfig, b.samples[0].input);
      assert.ok(diag && diag.svg.includes("<svg"), `${b.spec.id} should generate SVG diagram`);
    }

    matrix[b.spec.title] = { c: "FAIL", cpp: "FAIL", python: "FAIL", java: "FAIL" };

    for (const lang of langs) {
      const full = generateHarnessForLanguage(b.spec, b.solutions[lang], lang);
      const workDir = path.join(tmpRoot, `${b.spec.id}-${lang}`);
      const prep = compileOnce(lang, full, workDir);
      assert.ok(prep.ok, `${b.spec.id} [${lang}] compile failed: ${prep.stderr}`);

      const allCases = [...b.samples, ...b.hidden];
      for (let i = 0; i < allCases.length; i++) {
        const tc = allCases[i];
        const res = execPrepared(prep.cmd, prep.args, tc.input);
        assert.ok(res.ok, `${b.spec.id} [${lang}] case ${i + 1} failed: ${res.stderr}`);
        const cmp = compareStructuredOutput({
          actualRaw: res.stdout,
          expectedRaw: tc.expectedOutput,
          mode: b.spec.comparisonMode,
          floatTolerance: b.spec.floatTolerance,
        });
        assert.ok(cmp.passed, `${b.spec.id} [${lang}] case ${i + 1} mismatch: ${cmp.reason}`);
      }
      matrix[b.spec.title][lang] = "PASS (2+6)";
    }
    console.log(`VERIFIED: ${b.spec.title} [C, C++17, Python 3, Java]`);
  }

  // Negative tests on Two Sum: incorrect solution, runtime error, infinite loop
  const twoSum = BENCHMARK_QUESTIONS[0];
  const wrongPy = compileOnce("python", generateHarnessForLanguage(
    twoSum.spec,
    `class Solution:\n    def twoSum(self, nums: List[int], target: int) -> List[int]:\n        return [99, 99]`,
    "python"
  ), path.join(tmpRoot, "neg-wrong"));
  const wrongRes = execPrepared(wrongPy.cmd, wrongPy.args, twoSum.samples[0].input);
  assert.equal(compareStructuredOutput({ actualRaw: wrongRes.stdout, expectedRaw: twoSum.samples[0].expectedOutput, mode: twoSum.spec.comparisonMode }).passed, false);

  const errPy = compileOnce("python", generateHarnessForLanguage(
    twoSum.spec,
    `class Solution:\n    def twoSum(self, nums: List[int], target: int) -> List[int]:\n        return [1 // 0]`,
    "python"
  ), path.join(tmpRoot, "neg-err"));
  const errRes = execPrepared(errPy.cmd, errPy.args, twoSum.samples[0].input);
  assert.equal(errRes.ok, false);

  const loopPy = compileOnce("python", generateHarnessForLanguage(
    twoSum.spec,
    `class Solution:\n    def twoSum(self, nums: List[int], target: int) -> List[int]:\n        while True: pass`,
    "python"
  ), path.join(tmpRoot, "neg-loop"));
  const loopRes = execPrepared(loopPy.cmd, loopPy.args, twoSum.samples[0].input, 500);
  assert.equal(loopRes.timedOut, true);

  console.log("COMPATIBILITY_MATRIX:");
  console.table(matrix);
  console.log("PASS: All 12 benchmark questions x 4 languages (48 harnesses x 8 cases = 384 runs) + negative/timeout/diagram tests passed.");
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
