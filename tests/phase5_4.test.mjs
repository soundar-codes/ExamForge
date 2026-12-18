import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const JSZip = require("../apps/web/node_modules/jszip");
import { prisma } from "../packages/db/dist/index.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${res.status}`);
  return res.headers.get("set-cookie").split(";")[0];
}

async function build20QuestionZipBuffer() {
  const zip = new JSZip();
  const qManifest = [];
  for (let i = 1; i <= 20; i++) {
    const qId = `Q${String(i).padStart(3, "0")}`;
    qManifest.push({ id: qId, file: `questions/${qId}.json`, order: i });
    if (i <= 15) {
      zip.file(
        `questions/${qId}.json`,
        JSON.stringify({
          title: `P54 ZIP Coding ${i}`,
          type: "CODING",
          subject: "CS",
          topic: "Basics",
          difficulty: "Easy",
          marks: 10,
          statement: `Read A and B and print A + B (variant ${i}).`,
          testCases: [
            { input: "2 3", expectedOutput: "5", isSample: true, isHidden: false },
            { input: "10 20", expectedOutput: "30", isSample: false, isHidden: true },
            { input: "-1 1", expectedOutput: "0", isSample: false, isHidden: true },
            { input: "5 5", expectedOutput: "10", isSample: false, isHidden: true },
            { input: "100 200", expectedOutput: "300", isSample: false, isHidden: true },
            { input: "7 8", expectedOutput: "15", isSample: false, isHidden: true },
          ],
        })
      );
    } else if (i <= 18) {
      zip.file(
        `questions/${qId}.json`,
        JSON.stringify({
          title: `P54 ZIP SQL ${i}`,
          type: "SQL",
          subject: "DBMS",
          topic: "SELECT",
          difficulty: "Easy",
          marks: 10,
          sqlDialect: "PostgreSQL",
          sqlSchema: "CREATE TABLE t(id INT, v INT);",
          sqlSeedData: "INSERT INTO t VALUES (1, 10), (2, 20);",
          statement: "Select v where v > 10.",
          testCases: [{ input: "", expectedOutput: "20", isSample: true, isHidden: false }],
        })
      );
    } else {
      zip.file(
        `questions/${qId}.json`,
        JSON.stringify({
          title: `P54 ZIP MCQ ${i}`,
          type: "MCQ_SINGLE",
          subject: "CS",
          topic: "Basics",
          difficulty: "Easy",
          marks: 5,
          statement: "2 + 2 = ?",
          mcqOptions: [
            { label: "3", isCorrect: false },
            { label: "4", isCorrect: true },
          ],
        })
      );
    }
  }
  zip.file(
    "manifest.json",
    JSON.stringify({
      exam: {
        title: "P54 20-Question ZIP Exam",
        subject: "CS",
        durationMinutes: 90,
      },
      questions: qManifest,
    })
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

test("Phase 5.4: Theme Prefs, 20-Q ZIP->1 Exam, Platform Import, AI Assistant RBAC, Scheduling & Reassignment", async () => {
  const teacher1Cookie = await login("teacher1@exam.local", "Teacher@123");
  const teacher2Cookie = await login("teacher2@exam.local", "Teacher@123");
  const studentCookie = await login("student18@exam.local", "Student@123");
  const adminCookie = await login("admin@exam.local", "Admin@123");

  let zipExamId = null;
  let extraExamId = null;
  const createdQIds = [];

  try {
    // 1. Theme preference persistence
    const pBad = await fetch(`${BASE_URL}/api/auth/preferences`, {
      method: "PATCH",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ preferredTheme: "neon" }),
    });
    assert.equal(pBad.status, 400);

    const pSet = await fetch(`${BASE_URL}/api/auth/preferences`, {
      method: "PATCH",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ preferredTheme: "dark" }),
    });
    assert.equal(pSet.status, 200);
    const pGet = await fetch(`${BASE_URL}/api/auth/preferences`, { headers: { Cookie: studentCookie } });
    assert.equal((await pGet.json()).preferredTheme, "dark");

    // 2. ZIP Security: zip-slip & executable rejected
    const evilZip = new JSZip();
    evilZip.file("../escape.txt", "bad");
    const evilBuf = await evilZip.generateAsync({ type: "nodebuffer" });
    const evilFd = new FormData();
    evilFd.append("file", new Blob([evilBuf], { type: "application/zip" }), "evil.zip");
    const evilRes = await fetch(`${BASE_URL}/api/teacher/exams/import-zip/parse`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie },
      body: evilFd,
    });
    assert.equal(evilRes.status, 400);

    const shZip = new JSZip();
    shZip.file("run.sh", "rm -rf /");
    const shBuf = await shZip.generateAsync({ type: "nodebuffer" });
    const shFd = new FormData();
    shFd.append("file", new Blob([shBuf], { type: "application/zip" }), "sh.zip");
    const shRes = await fetch(`${BASE_URL}/api/teacher/exams/import-zip/parse`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie },
      body: shFd,
    });
    assert.equal(shRes.status, 400);

    // 3. 20-question ZIP -> 1 Exam
    const zipBuf = await build20QuestionZipBuffer();
    const zipFd = new FormData();
    zipFd.append("file", new Blob([zipBuf], { type: "application/zip" }), "exam-20.zip");
    const parseRes = await fetch(`${BASE_URL}/api/teacher/exams/import-zip/parse`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie },
      body: zipFd,
    });
    assert.equal(parseRes.status, 200);
    const parsed = await parseRes.json();
    assert.equal(parsed.totalFound, 20);

    const commitRes = await fetch(`${BASE_URL}/api/teacher/exams/import-zip/commit`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        batchId: parsed.batchId,
        exam: {
          title: "P54 20-Question ZIP Exam",
          durationMinutes: 90,
          status: "LIVE",
          startTime: new Date(Date.now() - 60_000).toISOString(),
          endTime: new Date(Date.now() + 3600_000).toISOString(),
        },
        questions: parsed.questions,
      }),
    });
    assert.equal(commitRes.status, 200);
    const committed = await commitRes.json();
    assert.equal(committed.questionsFound, 20);
    assert.equal(committed.questionsAdded, 20);
    assert.equal(committed.examsCreated, 1);
    assert.equal(committed.exam._count.examQuestions, 20);
    zipExamId = committed.exam.id;

    // Duplicate commit blocked with 409
    const dupCommit = await fetch(`${BASE_URL}/api/teacher/exams/import-zip/commit`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ batchId: parsed.batchId, exam: {}, questions: parsed.questions }),
    });
    assert.equal(dupCommit.status, 409);

    // Track created questions for cleanup
    const eqs = await prisma.examQuestion.findMany({ where: { examId: zipExamId }, select: { questionId: true } });
    createdQIds.push(...eqs.map((e) => e.questionId));

    // 4. Coding Platform Import validation
    const platRes = await fetch(`${BASE_URL}/api/teacher/exams/import-platform`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        platform: "leetcode",
        urls: ["not-a-url", "https://leetcode.com/problems/two-sum/"],
      }),
    });
    assert.equal(platRes.status, 200);
    const platData = await platRes.json();
    assert.equal(platData.items[0].status, "Invalid URL");
    assert.ok(["Successfully Imported", "Partially Imported", "Manual Details Required"].includes(platData.items[1].status));

    // 5. AI Assistant RBAC (Student 403, Teacher/Admin 200)
    const stuAst = await fetch(`${BASE_URL}/api/assistant/chat`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ message: "How do I upload a ZIP?" }),
    });
    assert.equal(stuAst.status, 403);

    const teaAst = await fetch(`${BASE_URL}/api/assistant/chat`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ message: "How do I upload a ZIP file?", currentPath: "/teacher/exams" }),
    });
    assert.equal(teaAst.status, 200);
    const teaAstJson = await teaAst.json();
    assert.ok(teaAstJson.reply.includes("Upload Test ZIP"));

    const admAst = await fetch(`${BASE_URL}/api/assistant/chat`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ message: "How do I manage students?", currentPath: "/admin/users" }),
    });
    assert.equal(admAst.status, 200);

    // 6. Schedule validation & Reassignment (preserving previous attempt)
    const badSched = await fetch(`${BASE_URL}/api/teacher/exams/${zipExamId}/schedule`, {
      method: "PATCH",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        startTime: new Date(Date.now() + 3600_000).toISOString(),
        endTime: new Date(Date.now() + 60_000).toISOString(),
        durationMinutes: 30,
      }),
    });
    assert.equal(badSched.status, 400);

    // Enroll student18 in zipExamId, start & lock attempt #1, then reassign -> attempt #2 works while #1 stays intact!
    await fetch(`${BASE_URL}/api/teacher/exams/${zipExamId}/students`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ students: [{ email: "student18@exam.local" }] }),
    });

    const start1 = await fetch(`${BASE_URL}/api/student/exams/${zipExamId}/start`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(start1.status, 200);
    const a1 = (await start1.json()).attempt;
    assert.equal(a1.attemptNumber, 1);

    await fetch(`${BASE_URL}/api/student/attempts/${a1.id}/final-submit`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "MANUAL" }),
    });

    // Unauthorized teacher2 cannot reassign teacher1's exam
    const unauthReassign = await fetch(`${BASE_URL}/api/teacher/exams/${zipExamId}/reassign`, {
      method: "POST",
      headers: { Cookie: teacher2Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ targetType: "ALL" }),
    });
    assert.equal(unauthReassign.status, 403);

    // Teacher1 reassigns exam
    const reassignRes = await fetch(`${BASE_URL}/api/teacher/exams/${zipExamId}/reassign`, {
      method: "POST",
      headers: { Cookie: teacher1Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ targetType: "ALL", reason: "Retake granted" }),
    });
    assert.equal(reassignRes.status, 200);
    assert.equal((await reassignRes.json()).reassignedCount, 1);

    // Student starts attempt #2; attempt #1 remains in DB!
    const start2 = await fetch(`${BASE_URL}/api/student/exams/${zipExamId}/start`, {
      method: "POST",
      headers: { Cookie: studentCookie, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(start2.status, 200);
    const a2 = (await start2.json()).attempt;
    assert.equal(a2.attemptNumber, 2);
    assert.notEqual(a2.id, a1.id);

    const dbAttempts = await prisma.attempt.findMany({ where: { examId: zipExamId } });
    assert.equal(dbAttempts.length, 2);

    // Student portal API returns summary + hides unpublished scores
    const portalRes = await fetch(`${BASE_URL}/api/student/exams`, { headers: { Cookie: studentCookie } });
    assert.equal(portalRes.status, 200);
    const portalData = await portalRes.json();
    assert.ok(portalData.summary);
    const zipItem = portalData.enrollments.find((e) => e.exam.id === zipExamId && e.isReassigned);
    assert.ok(zipItem);
    assert.equal(zipItem.isReassigned, true);
    assert.equal(zipItem.exam.attempts[0].totalScore, null);
  } finally {
    if (zipExamId) await prisma.exam.delete({ where: { id: zipExamId } }).catch(() => {});
    if (extraExamId) await prisma.exam.delete({ where: { id: extraExamId } }).catch(() => {});
    if (createdQIds.length > 0) {
      await prisma.question.deleteMany({ where: { id: { in: createdQIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
});
