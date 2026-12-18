import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");
const { LocalBwrapDriver } = require("../apps/worker/dist/execution/local-bwrap.js");

const BASE_URL = "http://localhost:3000";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

test("Phase 4: Question Bank Filters, Edit, Archive, Bulk Import/Export & Reference Validation", async () => {
  const prisma = new PrismaClient();
  const teacher1 = await login("teacher1@exam.local", "Teacher@123");
  const teacher2 = await login("teacher2@exam.local", "Teacher@123");

  // 1. Bulk Import
  const impRes = await fetch(`${BASE_URL}/api/teacher/questions/bulk`, {
    method: "POST",
    headers: { Cookie: teacher1, "Content-Type": "application/json" },
    body: JSON.stringify({
      questions: [
        {
          type: "CODING",
          title: "P4 Case Insensitive Echo",
          statement: "Print HELLO",
          subject: "Compilers",
          topic: "Strings",
          difficulty: "Easy",
          tags: ["p4-tag"],
          marks: 10,
          partialScoring: false,
          customCheckerConfig: { caseSensitive: false, ignoreExtraNewlines: true },
          testCases: [
            { input: "", expectedOutput: "hello", isSample: true, isHidden: false, groupName: "basic", weight: 1 },
            { input: "x", expectedOutput: "hello", isSample: false, isHidden: true, groupName: "edge", weight: 2 },
            { input: "y", expectedOutput: "hello", isSample: false, isHidden: true, groupName: "edge", weight: 2 },
            { input: "z", expectedOutput: "hello", isSample: false, isHidden: true, groupName: "edge", weight: 2 },
            { input: "a", expectedOutput: "hello", isSample: false, isHidden: true, groupName: "edge", weight: 2 },
            { input: "b", expectedOutput: "hello", isSample: false, isHidden: true, groupName: "edge", weight: 2 },
          ],
        },
      ],
    }),
  });
  assert.equal(impRes.status, 201);
  const { ids } = await impRes.json();
  const qId = ids[0];

  try {
    // 2. Filter by subject, tag, difficulty, language
    const fRes = await fetch(`${BASE_URL}/api/teacher/questions?subject=Compilers&tag=p4-tag&difficulty=Easy&language=python`, {
      headers: { Cookie: teacher1 },
    });
    assert.equal(fRes.status, 200);
    const { questions } = await fRes.json();
    assert.ok(questions.some((q) => q.id === qId));

    // 3. Cross-teacher edit RBAC -> 403
    const t2Patch = await fetch(`${BASE_URL}/api/teacher/questions/${qId}`, {
      method: "PATCH",
      headers: { Cookie: teacher2, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Hijacked" }),
    });
    assert.equal(t2Patch.status, 403);

    // 4. Edit & Archive
    const patchRes = await fetch(`${BASE_URL}/api/teacher/questions/${qId}`, {
      method: "PATCH",
      headers: { Cookie: teacher1, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "P4 Case Insensitive Updated", archived: true }),
    });
    assert.equal(patchRes.status, 200);

    // Archived excluded by default, included with includeArchived=true
    const defRes = await fetch(`${BASE_URL}/api/teacher/questions?tag=p4-tag`, { headers: { Cookie: teacher1 } });
    assert.equal((await defRes.json()).questions.some((q) => q.id === qId), false);
    const arcRes = await fetch(`${BASE_URL}/api/teacher/questions?tag=p4-tag&includeArchived=true`, { headers: { Cookie: teacher1 } });
    assert.equal((await arcRes.json()).questions.some((q) => q.id === qId), true);

    // 5. Bulk Export
    const expRes = await fetch(`${BASE_URL}/api/teacher/questions/bulk`, { headers: { Cookie: teacher1 } });
    assert.equal(expRes.status, 200);
    const expData = await expRes.json();
    assert.ok(expData.count >= 1);

    // 6. Validate Reference Solution via BullMQ
    const valRes = await fetch(`${BASE_URL}/api/teacher/questions/${qId}/validate`, {
      method: "POST",
      headers: { Cookie: teacher1, "Content-Type": "application/json" },
      body: JSON.stringify({ language: "python", code: "def solve():\n    print('HELLO')" }),
    });
    assert.equal(valRes.status, 200);
    const { jobId } = await valRes.json();
    assert.ok(jobId);

    // 7. Custom checker caseSensitive=false in LocalBwrapDriver
    const driver = new LocalBwrapDriver();
    const chk = await driver.execute({
      language: "python",
      code: "print('HELLO')",
      cases: [{ id: "1", input: "", expectedOutput: "hello" }],
      timeLimitMs: 2000,
      memoryLimitMb: 128,
      checkerMode: "exact",
      customCheckerConfig: { caseSensitive: false, ignoreExtraNewlines: true },
    });
    assert.equal(chk.results[0].verdict, "Accepted");
  } finally {
    await prisma.question.delete({ where: { id: qId } }).catch(() => {});
    await prisma.$disconnect();
  }
});

test("Phase 4: Multi-Section Exam, Server-Side Section Navigation Lock, Bulk Exam Ops & Bulk Results", async () => {
  const prisma = new PrismaClient();
  const teacher1 = await login("teacher1@exam.local", "Teacher@123");
  const teacher2 = await login("teacher2@exam.local", "Teacher@123");

  const qs = await prisma.question.findMany({ take: 2, where: { deletedAt: null } });
  assert.ok(qs.length >= 2);

  const now = new Date();
  const exRes = await fetch(`${BASE_URL}/api/teacher/exams`, {
    method: "POST",
    headers: { Cookie: teacher1, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "P4 Multi-Section Exam",
      examType: "Mid-term",
      startTime: now.toISOString(),
      endTime: new Date(now.getTime() + 3600_000).toISOString(),
      durationMinutes: 45,
      sections: [
        { title: "Section A (No Revisit)", instructions: "Locked after answer", durationMinutes: 15, marks: 10, allowRevisit: false, position: 0 },
        { title: "Section B (Open)", instructions: "Normal", durationMinutes: 30, marks: 10, allowRevisit: true, position: 1 },
      ],
      questions: [
        { questionId: qs[0].id, sectionIndex: 0, position: 0, marks: 10 },
        { questionId: qs[1].id, sectionIndex: 1, position: 1, marks: 10 },
      ],
    }),
  });
  assert.equal(exRes.status, 201);
  const { exam } = await exRes.json();
  assert.equal(exam.sections.length, 2);

  let dupId = null;
  try {
    // Enroll student16 & verify Section allowRevisit=false server-side lock
    await fetch(`${BASE_URL}/api/teacher/exams/${exam.id}/students`, {
      method: "POST",
      headers: { Cookie: teacher1, "Content-Type": "application/json" },
      body: JSON.stringify({ students: [{ email: "student16@exam.local" }] }),
    });
    const student16 = await login("student16@exam.local", "Student@123");
    const startRes = await fetch(`${BASE_URL}/api/student/exams/${exam.id}/start`, {
      method: "POST",
      headers: { Cookie: student16, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(startRes.status, 200);
    const startData = await startRes.json();
    assert.equal(startData.exam.sections.length, 2);

    // First save (answered: true) succeeds
    const s1 = await fetch(`${BASE_URL}/api/student/attempts/${startData.attempt.id}/autosave`, {
      method: "POST",
      headers: { Cookie: student16, "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: qs[0].id, code: "first", answered: true }),
    });
    assert.equal(s1.status, 200);

    // Revisit edit on allowRevisit=false section -> 403
    const s2 = await fetch(`${BASE_URL}/api/student/attempts/${startData.attempt.id}/autosave`, {
      method: "POST",
      headers: { Cookie: student16, "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: qs[0].id, code: "second" }),
    });
    assert.equal(s2.status, 403);

    // Bulk Exam Duplicate & Schedule
    const dupRes = await fetch(`${BASE_URL}/api/teacher/exams/bulk`, {
      method: "POST",
      headers: { Cookie: teacher1, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "DUPLICATE", examIds: [exam.id] }),
    });
    assert.equal(dupRes.status, 201);
    dupId = (await dupRes.json()).ids[0];

    const schedRes = await fetch(`${BASE_URL}/api/teacher/exams/bulk`, {
      method: "POST",
      headers: { Cookie: teacher1, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "SCHEDULE",
        examIds: [dupId],
        startTime: now.toISOString(),
        endTime: new Date(now.getTime() + 7200_000).toISOString(),
        status: "SCHEDULED",
      }),
    });
    assert.equal(schedRes.status, 200);

    // Bulk results CSV + cross-teacher RBAC
    const bulkCsv = await fetch(`${BASE_URL}/api/admin/exams/bulk-results?examIds=${exam.id}`, {
      headers: { Cookie: teacher1 },
    });
    assert.equal(bulkCsv.status, 200);
    assert.ok((await bulkCsv.text()).includes("ExamTitle,StudentName"));

    const t2Bulk = await fetch(`${BASE_URL}/api/admin/exams/bulk-results?examIds=${exam.id}`, {
      headers: { Cookie: teacher2 },
    });
    assert.equal(t2Bulk.status, 403);
  } finally {
    if (dupId) await prisma.exam.delete({ where: { id: dupId } }).catch(() => {});
    await prisma.exam.delete({ where: { id: exam.id } }).catch(() => {});
    await prisma.$disconnect();
  }
});
