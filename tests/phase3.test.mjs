import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");

const BASE_URL = "http://localhost:3000";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  const cookies = res.headers.getSetCookie();
  return cookies.map((c) => c.split(";")[0]).join("; ");
}

test("Phase 3: Results, Item Analysis, Plagiarism, Mark Override, Reports & Analytics Views", async () => {
  const adminCookie = await login("admin@exam.local", "Admin@123");
  const prisma = new PrismaClient();
  const exam = await prisma.exam.findFirst({ where: { isPractice: false } });
  assert.ok(exam, "Live exam must exist");

  // 1. Results & Item Analysis
  const res = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/results`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.attempts));
  assert.ok(Array.isArray(data.itemAnalysis));

  // 2. Plagiarism check endpoint
  const plagRes = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/plagiarism`, {
    method: "POST",
    headers: { Cookie: adminCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ threshold: 0.75 }),
  });
  assert.equal(plagRes.status, 200);

  // 3. CSV and HTML/PDF report exports
  const csvRes = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/reports?format=csv`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(csvRes.status, 200);
  assert.ok((await csvRes.text()).includes("Rank,Name,Email"));

  const pdfRes = await fetch(`${BASE_URL}/api/admin/exams/${exam.id}/reports?format=pdf`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(pdfRes.status, 200);
  assert.ok((await pdfRes.text()).includes("ExamForge"));

  // 4. Verify Postgres analytics views are queryable
  const views = [
    "students",
    "questions",
    "exams",
    "exam_questions",
    "attempts",
    "question_responses",
    "code_submissions",
    "proctor_events",
  ];
  for (const v of views) {
    const rows = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS c FROM analytics.${v}`);
    assert.ok(rows[0].c >= 0);
  }
  await prisma.$disconnect();
});
