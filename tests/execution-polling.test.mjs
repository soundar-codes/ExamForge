import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const page = await readFile(new URL("../apps/web/src/app/student/exam/[id]/take/page.tsx", import.meta.url), "utf8");
const start = page.indexOf("  async function pollJob(");
const end = page.indexOf("  async function handleRun(", start);
assert.ok(start >= 0 && end > start);
const js = stripTypeScriptTypes(page.slice(start, end), { mode: "transform" });

function setup(responses) {
  const active = { current: {} }, socket = { current: { connected: true } };
  let state = {}, output = {}, submissions = [], calls = 0;
  const delays = [], stages = [];
  const fetch = async () => {
    const response = responses[calls++];
    assert.ok(response, "Unexpected extra poll");
    if (response instanceof Error) throw response;
    return new Response(JSON.stringify(response.body || response), { status: response.http || 200 });
  };
  const timeout = (fn, ms) => { delays.push(ms); fn(); };
  const pollJob = new Function("activeJobByQRef", "socketRef", "setExecStateByQ", "setJobOutputByQ", "setSubmissions", "fetch", "setTimeout", js + "\nreturn pollJob;")(
    active, socket, fn => { state = fn(state); stages.push(state.q?.stage); },
    fn => { output = fn(output); }, fn => { submissions = fn(submissions); }, fetch, timeout,
  );
  return { pollJob, active, get result() { return { state, output, submissions, calls, delays, stages }; } };
}

test("queued jobs survive multiple network errors and eventually display the same submission", async () => {
  const s = setup([
    { status: "waiting" }, { status: "waiting" }, new Error("offline"), new Error("offline"),
    { http: 503 }, new Error("offline"), { status: "active" },
    { status: "completed", result: { type: "SUBMIT", submissionId: "id-1" } },
  ]);
  await s.pollJob("job-1", "submit", "q");
  assert.equal(s.result.calls, 8);
  assert.equal(s.result.state.q.stage, "Submission Completed");
  assert.equal(s.result.submissions.length, 1);
  assert.ok(s.result.stages.some(x => x?.startsWith("Reconnecting")));
  assert.ok(s.result.delays.some(x => x > 10000));
  assert.equal(s.active.current.q, null);
});

test("definitive job failure stops polling and displays the server error", async () => {
  const s = setup([{ status: "failed", failedReason: "Provider quota reached" }]);
  await s.pollJob("job-2", "submit", "q");
  assert.equal(s.result.state.q.stage, "Failed");
  assert.equal(s.result.output.q.error, "Provider quota reached");
  assert.equal(s.result.calls, 1);
});

test("socket completion or unmount invalidates pending polling without a failure", async () => {
  const s = setup([]);
  const pending = s.pollJob("job-3", "run", "q");
  s.active.current.q = null;
  await pending;
  assert.equal(s.result.calls, 0);
  assert.equal(s.result.output.q, undefined);
});
