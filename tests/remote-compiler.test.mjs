import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";

// Isolated tests use only mock fetch and the actual driver/checker/diagnostics.
// No API keys, external traffic, database, or real compiler quota.
const temp = await mkdtemp(join(tmpdir(), "examforge-remote-test-"));
const source = new URL("../apps/worker/src/execution/", import.meta.url);
for (const file of ["onlinecompiler", "checker", "diagnostics"]) {
  let ts = await readFile(new URL(file + ".ts", source), "utf8");
  if (file === "checker") {
    // Same normalizeLineEndings implementation as @exam/shared; avoids loading unrelated dependencies.
    ts = ts.replace('import { CheckerMode, normalizeLineEndings } from "@exam/shared";',
      'const normalizeLineEndings = (s: string) => s.replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n").replace(/[ \\t]+$/gm, "").trimEnd();');
  }
  const js = stripTypeScriptTypes(ts, { mode: "transform" })
    .replace(/from "(\.\/[^"]+)";/g, 'from "$1.mjs";');
  await writeFile(join(temp, file + ".mjs"), js);
}
const { OnlineCompilerDriver } = await import(pathToFileURL(join(temp, "onlinecompiler.mjs")));
const originalFetch = globalThis.fetch;
const request = {
  language: "cpp", code: "#include <bits/stdc++.h>\nint main(){std::vector<long long> v(2,21);std::cout<<42;}",
  cases: [{ id: "sample", input: "2\n21 21\n", expectedOutput: "42\n" }],
  timeLimitMs: 2000, memoryLimitMb: 256, checkerMode: "ignore_whitespace",
};
const normal = { output: "42\n", error: "", exit_code: 0, truncated: false, time: "0.02", memory: "8000" };
function mock(data = normal, status = 200) {
  let calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify(data), { status });
  };
  return calls;
}
function driver() { return new OnlineCompilerDriver("unit-test-not-real-key"); }

test("remote adapter preserves multiline stdin, compiler choice and requested limits", async () => {
  const calls = mock();
  const result = await driver().execute(request);
  assert.equal(result.results[0].verdict, "Accepted");
  assert.equal(result.results[0].runtimeMs, 20);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.compiler, "g++-15");
  assert.equal(calls[0].body.input, request.cases[0].input);
  assert.equal(calls[0].body.time_limit, 2);
  assert.equal(calls[0].body.memory_limit, 256);
  assert.equal(calls[0].body.expected_output, undefined);
});
test("real compiler IDs are selected for five languages", async () => {
  for (const [language, id] of Object.entries({ c: "gcc-15", cpp: "g++-15", java: "openjdk-25", python: "python-3.14", javascript: "nodejs-24" })) {
    const calls = mock();
    await driver().execute({ ...request, language });
    assert.equal(calls[0].body.compiler, id);
  }
});
test("wrong answer, timeout, memory and syntax failures are not accepted", async () => {
  const rows = [
    [{ output: "41" }, "Wrong Answer"],
    [{ exit_code: 124 }, "Time Limit Exceeded"],
    [{ exit_code: 137 }, "Memory Limit Exceeded"],
    [{ memory: "262145" }, "Memory Limit Exceeded"],
    [{ exit_code: 1, error: "main.cpp:1:2: error: expected expression" }, "Compilation Error"],
    [{ exit_code: 1, error: "runtime error" }, "Runtime Error"],
  ];
  for (const [patch, verdict] of rows) {
    mock({ ...normal, ...patch });
    assert.equal((await driver().execute(request)).results[0].verdict, verdict);
  }
});
test("429 without a retry hint is not retried or labelled wrong answer", async () => {
  const calls = mock({}, 429);
  await assert.rejects(driver().execute(request), /quota or capacity/);
  assert.equal(calls.length, 1);
});
test("network uncertainty does not trigger a duplicate submission", async () => {
  let count = 0;
  globalThis.fetch = async () => { count++; throw new Error("simulated disconnect"); };
  await assert.rejects(driver().execute(request), /uncertain/);
  assert.equal(count, 1);
});
test("truncated/incomplete provider results do not get graded", async () => {
  mock({ ...normal, truncated: true });
  await assert.rejects(driver().execute(request), /truncated/);
  mock({ ...normal, memory: null });
  await assert.rejects(driver().execute(request), /resource usage/);
});
test("hidden tests require explicit approval before any request", async () => {
  const prev = process.env.ONLINECOMPILER_ALLOW_HIDDEN_TESTS;
  delete process.env.ONLINECOMPILER_ALLOW_HIDDEN_TESTS;
  const calls = mock();
  try {
    await assert.rejects(driver().execute({ ...request, cases: [{ ...request.cases[0], isHidden: true }] }), /not approved/);
    assert.equal(calls.length, 0);
  } finally {
    if (prev !== undefined) process.env.ONLINECOMPILER_ALLOW_HIDDEN_TESTS = prev;
  }
});
test("cleanup", async () => { globalThis.fetch = originalFetch; await rm(temp, { recursive: true, force: true }); });
